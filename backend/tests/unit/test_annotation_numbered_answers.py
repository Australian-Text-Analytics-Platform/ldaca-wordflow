"""Texts go out numbered and each answer entry repeats its number (issue 579).

With a plain list answered by a plain list, a model now and then lost its
place in a batch and gave a text the label, and the AI explanation, of the text
beside it. Nothing in the answer showed it.
"""

from __future__ import annotations

import json
from typing import Any, cast

import pytest

from ldaca_wordflow.domain import AnnotationClass
from ldaca_wordflow.domain.annotation import AnnotationNotesMode
from ldaca_wordflow.infrastructure.providers.annotation_adapter import (
    AnnotationResponseError,
    InferenceConfig,
)
from ldaca_wordflow.infrastructure.providers.annotation_ai import (
    _annotate_batch,
    align_answers,
    build_annotation_system_prompt,
    build_annotation_user_prompt,
    build_labels_schema,
)

CLASSES = ["Pay", "Image", "Other"]
CONFIG = InferenceConfig(temperature=0.0, reasoning_enabled=False, reasoning_effort="low")


def _answer(*entries: dict[str, object]) -> str:
    return json.dumps({"results": list(entries)})


def test_each_text_is_sent_with_its_number() -> None:
    user = build_annotation_user_prompt(["The pay is poor", "It is seen as women's work"])

    heading, batch = user.split("\n", 1)
    assert heading == 'Classify these 2 texts (JSON array, each with its "id"; preserve order):'
    assert json.loads(batch) == [
        {"id": 1, "text": "The pay is poor"},
        {"id": 2, "text": "It is seen as women's work"},
    ]


@pytest.mark.parametrize("notes", [None, "unclear", "all"])
def test_the_answer_is_asked_for_with_the_number_first(notes: AnnotationNotesMode | None) -> None:
    system = build_annotation_system_prompt(
        "Classify", [AnnotationClass(name=name) for name in CLASSES], notes=notes
    )
    assert '{"results": [{"id": 1, ' in system
    assert 'each with the text\'s "id" first' in system

    schema = cast(Any, build_labels_schema(CLASSES, 2, notes))
    entry = schema["properties"]["results"]["items"]
    assert next(iter(entry["properties"])) == "id"
    assert entry["properties"]["id"] == {"type": "integer"}
    assert entry["required"][0] == "id"


def test_entries_are_matched_to_texts_by_number() -> None:
    in_order = _answer(
        {"id": 1, "label": "Pay"}, {"id": 2, "label": "Image"}, {"id": 3, "label": "Other"}
    )
    assert align_answers(in_order, 3, CLASSES)[0] == ["Pay", "Image", "Other"]

    # An answer that gives every number, in another order, is put back in order.
    shuffled = _answer(
        {"id": 3, "note": "Says nothing of pay or image.", "label": "Other"},
        {"id": 1, "note": None, "label": "Pay"},
        {"id": "2", "note": None, "label": "Image"},
    )
    labels, notes = align_answers(shuffled, 3, CLASSES)
    assert labels == ["Pay", "Image", "Other"]
    assert notes == [None, None, "Says nothing of pay or image."]


@pytest.mark.parametrize(
    "entries",
    [
        # A number twice: the model answered one text twice and skipped another.
        [{"id": 1, "label": "Pay"}, {"id": 1, "label": "Pay"}, {"id": 3, "label": "Other"}],
        # Numbers of texts that were not sent.
        [{"id": 2, "label": "Pay"}, {"id": 3, "label": "Image"}, {"id": 4, "label": "Other"}],
        [{"id": 0, "label": "Pay"}, {"id": 1, "label": "Image"}, {"id": 2, "label": "Other"}],
        # Some entries numbered and some not.
        [{"id": 1, "label": "Pay"}, {"label": "Image"}, {"id": 3, "label": "Other"}],
        [{"id": 1, "label": "Pay"}, {"id": True, "label": "Image"}, {"id": 3, "label": "Other"}],
        [{"id": 1, "label": "Pay"}, {"id": 2.5, "label": "Image"}, {"id": 3, "label": "Other"}],
        # No entry has a usable number. Read as "no numbers" these would be taken
        # in the order they came, which is the fault numbering is there to stop.
        [{"id": None, "label": "Pay"}, {"id": None, "label": "Image"}, {"id": None, "label": "Other"}],
        [{"id": True, "label": "Pay"}, {"id": False, "label": "Image"}, {"id": True, "label": "Other"}],
        [{"id": "three", "label": "Pay"}, {"id": "two", "label": "Image"}, {"id": "one", "label": "Other"}],
        [{"id": 3.5, "label": "Pay"}, {"id": 2.5, "label": "Image"}, {"id": 1.5, "label": "Other"}],
        [{"id": "x", "label": "Pay"}, {"label": "Image"}, {"label": "Other"}],
        # A number too long to be one (Python itself refuses to read it).
        [{"id": "9" * 4301, "label": "Pay"}, {"id": 2, "label": "Image"}, {"id": 3, "label": "Other"}],
    ],
)
def test_an_answer_that_lost_its_place_is_refused(entries: list[dict[str, object]]) -> None:
    with pytest.raises(AnnotationResponseError, match="did not number its entries") as refused:
        align_answers(_answer(*entries), 3, CLASSES)
    # Refused like any other wrong answer: the batch is asked for again.
    assert refused.value.retryable


def test_a_whole_number_counts_however_it_is_written() -> None:
    # 2.0 is an integer to a JSON schema, and some models write "2".
    answer = _answer(
        {"id": 3.0, "label": "Other"}, {"id": " 2 ", "label": "Image"}, {"id": 1, "label": "Pay"}
    )
    assert align_answers(answer, 3, CLASSES)[0] == ["Pay", "Image", "Other"]


def test_an_entry_with_no_label_is_refused_but_a_null_label_is_not_coded() -> None:
    # Left out, the label would read as empty and the row would count as done,
    # emptying a label it already had.
    with pytest.raises(AnnotationResponseError, match="has no label") as refused:
        align_answers(_answer({"id": 1}, {"id": 2, "label": "Pay"}), 2, CLASSES)
    assert refused.value.retryable

    labels, notes = align_answers(
        _answer({"id": 1, "note": "Fits none.", "label": None}, {"id": 2, "label": "Pay"}),
        2,
        CLASSES,
    )
    # An explicit null is "not coded", and a note without a label is dropped.
    assert labels == [None, "Pay"]
    assert notes == [None, None]


def test_an_answer_with_no_numbers_is_refused_for_several_texts() -> None:
    # Read by position it could give a text the label of the one beside it,
    # and nothing would show (issue 579).
    for content in (
        '{"labels": ["Pay", "Image"]}',
        _answer({"label": "Image"}, {"label": "Pay"}),
        '{"results": ["Image", "Pay"]}',
    ):
        with pytest.raises(AnnotationResponseError, match="did not number its entries"):
            align_answers(content, 2, CLASSES)


def test_the_answer_to_a_single_text_needs_no_number() -> None:
    # One text and one answer: there is nothing to mix it up with.
    assert align_answers('{"labels": ["Pay"]}', 1, CLASSES)[0] == ["Pay"]
    assert align_answers(_answer({"label": "Image"}), 1, CLASSES)[0] == ["Image"]
    assert align_answers(_answer({"id": 1, "label": "Image"}), 1, CLASSES)[0] == ["Image"]


@pytest.mark.anyio
async def test_a_batch_whose_numbers_are_wrong_is_asked_for_again() -> None:
    answers = [
        _answer({"id": 1, "label": "Pay"}, {"id": 1, "label": "Pay"}),
        _answer({"id": 1, "label": "Pay"}, {"id": 2, "label": "Image"}),
    ]
    users: list[str] = []

    class _Adapter:
        async def complete(self, model, api_key, system, user, config) -> str:
            users.append(user)
            return answers[len(users) - 1]

        async def list_models(self, api_key) -> list[str]:
            return []

    labels, _notes = await _annotate_batch(
        _Adapter(),
        "model",
        None,
        "Classify",
        [AnnotationClass(name=name) for name in CLASSES],
        ["The pay is poor", "It is seen as women's work"],
        CONFIG,
        1,
    )

    assert labels == ["Pay", "Image"]
    assert len(users) == 2
