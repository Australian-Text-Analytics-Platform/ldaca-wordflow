"""The AI explanation: a short note the model writes with a label (issues 430, 585).

Asked for with the labels another coder could have chosen differently, or with
every label. The note is asked for before the label, kept only where there is
one, and always belongs to the label beside it: every label a run writes takes
its note with it, and a label changed by hand loses its note.
"""

from __future__ import annotations

import uuid
from contextlib import asynccontextmanager
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast

import anyio
import polars as pl
import pytest

from ldaca_wordflow.domain import AnnotationClass
from ldaca_wordflow.domain.annotation import (
    AnnotationNotesMode,
    annotation_note_column,
    clean_model_note,
)
from ldaca_wordflow.domain.workspace import (
    AnalysisExecutionScope,
    AnalysisRecord,
    AnnotationAnalysisRequest,
    AnnotationRunAllAnalysisRequest,
    Node,
    Workspace,
)
from ldaca_wordflow.infrastructure.providers.annotation_adapter import (
    ANSWER_TOKEN_HEADROOM,
    NOTE_TOKENS_PER_TEXT,
    AnnotationResponseError,
    InferenceConfig,
    max_completion_tokens,
)
from ldaca_wordflow.infrastructure.providers.annotation_ai import (
    AnnotationAllResult,
    _annotate_batch,
    align_answers,
    build_annotation_system_prompt,
    build_labels_schema,
)
from ldaca_wordflow.infrastructure.providers.annotation_batching import TokenBudget
from ldaca_wordflow.models.analysis_results import AnnotationQueriedResult
from ldaca_wordflow.models.node_resources import SetCellNodeEditRequest
from ldaca_wordflow.services import analysis_results
from ldaca_wordflow.services.annotation_progress import (
    apply_annotation_progress,
    save_annotation_progress,
)
from ldaca_wordflow.services.nodes import NodeService
from ldaca_wordflow.shared.annotation_labels import (
    annotation_progress_node_id,
    append_labels,
    read_labels,
    read_labels_and_notes,
)
from ldaca_wordflow.workers.annotation import run_annotation_analysis

CLASSES = [
    AnnotationClass(name="For", description="Supports the proposal"),
    AnnotationClass(name="Against", description="Opposes the proposal"),
]
NOTE = "Fits For and Against; the last sentence decided."


def _source(
    node_id: uuid.UUID | None = None, *, notes: AnnotationNotesMode | None
) -> AnnotationAnalysisRequest:
    return AnnotationAnalysisRequest(
        node_id=node_id or uuid.uuid4(),
        text_column="text",
        annotation_column="stance",
        class_node_id=uuid.uuid4(),
        class_column="class",
        description_column="description",
        classes=CLASSES,
        provider_configuration_id=uuid.uuid4(),
        provider="openai",
        model="some-model",
        instruction="Classify the text",
        notes=notes,
    )


# The request -------------------------------------------------------------------------


def test_a_request_without_notes_is_stored_as_before() -> None:
    assert "notes" not in _source(notes=None).model_dump(mode="json")
    assert _source(notes="unclear").model_dump(mode="json")["notes"] == "unclear"
    assert _source(notes="all").model_dump(mode="json")["notes"] == "all"


@pytest.mark.parametrize(
    ("stored", "read"),
    [(True, "unclear"), (False, None), (None, None), ("unclear", "unclear"), ("all", "all")],
)
def test_a_request_stored_when_notes_were_a_switch_is_still_read(
    stored: object, read: str | None
) -> None:
    # Before the three choices (issue 585) the request held true or nothing.
    record = _source(notes=None).model_dump(mode="json") | {"notes": stored}
    assert AnnotationAnalysisRequest.model_validate(record).notes == read


def test_an_unknown_notes_choice_is_refused() -> None:
    record = _source(notes=None).model_dump(mode="json") | {"notes": "some"}
    with pytest.raises(ValueError, match="notes"):
        AnnotationAnalysisRequest.model_validate(record)


def test_the_notes_column_is_named_after_the_annotation_column() -> None:
    # Three underscores, so a dataset's own "stance_explanation" is not taken
    # for it (Chao, 17 Dec 2026).
    assert annotation_note_column("stance") == "stance___explanation"


# The prompt and the answer -----------------------------------------------------------


def test_the_prompt_asks_for_a_note_before_the_label_only_when_ticked() -> None:
    plain = build_annotation_system_prompt("Classify", CLASSES)
    assert '{"results": [{"id": 1, "label": "..."}, {"id": 2, "label": "..."}, ...]}' in plain
    assert "note" not in plain

    noted = build_annotation_system_prompt("Classify", CLASSES, notes="unclear")
    assert "another careful coder could reasonably choose a different class" in noted
    assert "If you are unsure whether a note is needed, write it." in noted
    # Both forms of an entry are shown, so the model does not copy the null one.
    assert (
        '{"id": 1, "note": null, "label": "..."}, {"id": 2, "note": "...", "label": "..."}'
        in noted
    )
    assert "at most 20 words" in noted
    assert "The label must be the class the note settles on." in noted
    assert 'each with the text\'s "id" first, then "note", then "label"' in noted
    # The rules come after the classes, like the other answer rules.
    assert noted.index("- For: Supports") < noted.index("another careful coder")


def test_the_prompt_asks_for_a_note_with_every_label_when_all_are_wanted() -> None:
    noted = build_annotation_system_prompt("Classify", CLASSES, notes="all")
    assert "Write a note for every text, before you choose its class" in noted
    assert "at most 20 words" in noted
    # The doubt test stays, so an unclear text gets the note it would get anyway.
    assert "another careful coder could reasonably choose a different class" in noted
    assert 'may be as short as "Self-explanatory."' in noted
    assert "A note is never null or empty." in noted
    assert "The label must be the class the note settles on." in noted
    # No entry is shown with a null note.
    assert '"note": null' not in noted
    assert (
        '{"id": 1, "note": "...", "label": "..."}, {"id": 2, "note": "...", "label": "..."}'
        in noted
    )
    assert 'each with the text\'s "id" first, then "note", then "label"' in noted

    scaled = build_annotation_system_prompt("Rate", CLASSES, scale=True, notes="all")
    assert "before you choose its level" in scaled
    assert "The label must be the level the note settles on." in scaled


def test_the_schema_wants_a_note_with_every_label_when_all_are_wanted() -> None:
    entry = cast(Any, build_labels_schema(["For", "Against"], 2, notes="all"))["properties"][
        "results"
    ]["items"]
    assert list(entry["properties"]) == ["id", "note", "label"]
    assert entry["properties"]["note"] == {"type": "string"}
    assert entry["required"] == ["id", "note", "label"]


def test_a_missing_note_fails_no_row_when_all_are_wanted() -> None:
    # A model that leaves a note out anyway still has its label taken.
    labels, notes = align_answers(
        '{"results": [{"id": 1, "note": "Self-explanatory.", "label": "For"}, '
        '{"id": 2, "note": null, "label": "Against"}, {"id": 3, "label": "For"}]}',
        3,
        ["For", "Against"],
    )
    assert labels == ["For", "Against", "For"]
    assert notes == ["Self-explanatory.", None, None]


def test_a_scale_prompt_speaks_of_levels() -> None:
    noted = build_annotation_system_prompt("Rate", CLASSES, scale=True, notes="unclear")
    assert "fits two or more levels" in noted
    assert "choose a different level" in noted
    assert "The label must be the level the note settles on." in noted


def test_the_schema_puts_the_note_before_the_label() -> None:
    schema = build_labels_schema(["For", "Against"], 3, notes="unclear")
    results = cast(Any, schema)["properties"]["results"]
    assert (results["minItems"], results["maxItems"]) == (3, 3)
    entry = results["items"]
    assert list(entry["properties"]) == ["id", "note", "label"]
    assert entry["properties"]["note"] == {"type": ["string", "null"]}
    assert entry["properties"]["label"] == {"type": "string", "enum": ["For", "Against"]}
    assert entry["required"] == ["id", "note", "label"]
    # Without notes an entry is the text's number and its label.
    plain = cast(Any, build_labels_schema(["For"], 1))["properties"]["results"]["items"]
    assert list(plain["properties"]) == ["id", "label"]


def test_an_answer_gives_each_label_its_note() -> None:
    content = (
        '{"results": ['
        '{"id": 1, "note": null, "label": "for"},'
        f'{{"id": 2, "note": "  {NOTE}  ", "label": "Against"}},'
        '{"id": 3, "note": "", "label": "For"},'
        '{"id": 4, "note": 7, "label": "For"},'
        '{"id": 5, "label": "Against"}'
        "]}"
    )
    labels, notes = align_answers(content, 5, ["For", "Against"])
    assert labels == ["For", "Against", "For", "For", "Against"]
    # A missing, blank or non-text note is no note; it never fails the label.
    assert notes == [None, NOTE, None, None, None]


def test_a_plain_labels_answer_to_one_text_is_still_read_and_has_no_notes() -> None:
    assert align_answers('{"labels": ["For"]}', 1, ["For", "Against"]) == (["For"], [None])
    assert align_answers('{"results": ["For"]}', 1, ["For", "Against"]) == (["For"], [None])


def test_a_wrong_label_still_fails_whatever_its_note() -> None:
    with pytest.raises(AnnotationResponseError, match="unknown class name"):
        align_answers('{"results": [{"note": "Unsure.", "label": "Maybe"}]}', 1, ["For"])
    with pytest.raises(AnnotationResponseError, match="exactly one label"):
        align_answers('{"results": [{"note": null, "label": "For"}]}', 2, ["For"])


def test_a_note_is_one_line_and_an_essay_is_cut() -> None:
    assert clean_model_note("  two\n lines ") == "two lines"
    assert clean_model_note("null") is None
    assert clean_model_note(None) is None
    essay = " ".join(f"word{index}" for index in range(60))
    cut = clean_model_note(essay)
    assert cut is not None and cut.endswith("…")
    assert len(cut.split()) == 40


def test_an_answer_with_notes_gets_room_for_each_texts_note() -> None:
    plain = InferenceConfig(temperature=0, reasoning_enabled=False, reasoning_effort="low")
    noted = replace(plain, notes="unclear")
    assert max_completion_tokens(plain) == ANSWER_TOKEN_HEADROOM
    assert max_completion_tokens(replace(plain, text_count=100)) == ANSWER_TOKEN_HEADROOM
    # A count not known, or a large batch: twice the usual room.
    assert max_completion_tokens(noted) == 2 * ANSWER_TOKEN_HEADROOM
    assert max_completion_tokens(replace(noted, text_count=100)) == 2 * ANSWER_TOKEN_HEADROOM
    # A few texts reserve a few notes' worth.
    assert (
        max_completion_tokens(replace(noted, text_count=20))
        == ANSWER_TOKEN_HEADROOM + 20 * NOTE_TOKENS_PER_TEXT
    )
    assert (
        max_completion_tokens(replace(noted, text_count=1))
        == ANSWER_TOKEN_HEADROOM + NOTE_TOKENS_PER_TEXT
    )


def test_notes_leave_a_small_window_its_room_for_texts() -> None:
    # A model with an 8,192-token window (issue 430): twice the usual room
    # would be the whole window, and every text would count as too long.
    noted = InferenceConfig(
        temperature=0, reasoning_enabled=False, reasoning_effort="low", notes="unclear"
    )
    budget = TokenBudget(
        window=8192,
        reserve=max_completion_tokens(replace(noted, text_count=20)),
        overhead=600,
        single_reserve=max_completion_tokens(replace(noted, text_count=1)),
    )
    text_budget = budget.text_budget()
    assert text_budget is not None and text_budget > 1000
    assert not budget.cannot_fit(2000)
    # Judged by the request that holds the one text, not by a full batch.
    assert budget.cannot_fit(2 * (8192 - ANSWER_TOKEN_HEADROOM - NOTE_TOKENS_PER_TEXT) + 2)
    assert not budget.cannot_fit(2 * (8192 - ANSWER_TOKEN_HEADROOM - NOTE_TOKENS_PER_TEXT))


class _Adapter:
    """Answers every batch with one noted label and one clear one."""

    def __init__(self) -> None:
        self.systems: list[str] = []
        self.schemas: list[Any] = []
        self.rooms: list[int] = []

    async def complete(self, model, api_key, system, user, config) -> str:
        self.systems.append(system)
        self.schemas.append(config.labels_schema)
        self.rooms.append(max_completion_tokens(config))
        return (
            f'{{"results": [{{"id": 1, "note": "{NOTE}", "label": "Against"}}, '
            '{"id": 2, "note": null, "label": "For"}]}'
        )

    async def list_models(self, api_key) -> list[str]:
        return []


@pytest.mark.anyio
@pytest.mark.parametrize("mode", [None, "unclear", "all"])
async def test_a_batch_keeps_notes_only_when_the_request_asked(
    mode: AnnotationNotesMode | None,
) -> None:
    asked = mode is not None
    adapter = _Adapter()
    labels, notes = await _annotate_batch(
        adapter,
        "model",
        None,
        "Classify",
        CLASSES,
        ["one", "two"],
        InferenceConfig(
            temperature=0, reasoning_enabled=False, reasoning_effort="low", notes=mode
        ),
        0,
    )
    assert labels == ["Against", "For"]
    assert notes == ([NOTE, None] if asked else [None, None])
    assert ("write a note" in adapter.systems[0].lower()) is asked
    entry = adapter.schemas[0]["properties"]["results"]["items"]["properties"]
    assert ("note" in entry) is asked
    # The answer's room follows the two texts of this request.
    assert adapter.rooms == [ANSWER_TOKEN_HEADROOM + (2 * NOTE_TOKENS_PER_TEXT if asked else 0)]


# A Run -------------------------------------------------------------------------------


def _unlabelled(rows: int) -> Any:
    """An empty text annotation column (a bare list of None has no type)."""

    return pl.Series([None] * rows, dtype=pl.String)


def _run(
    tmp_path: Path,
    worker_snapshot,
    monkeypatch,
    *,
    columns: dict[str, list[object]],
    notes: AnnotationNotesMode | None,
    outcome: AnnotationAllResult,
    processing_mode: str = "reprocess_all",
    roles: dict[str, str] | None = None,
) -> tuple[dict[str, Any], pl.DataFrame | None]:
    node_id = uuid.uuid4()
    snapshot = worker_snapshot(node_id=str(node_id), columns=columns)
    output = tmp_path / "output"
    output.mkdir()

    async def fake_annotate_all(*_args, **_kwargs):
        return outcome

    monkeypatch.setattr("ldaca_wordflow.workers.annotation.annotate_all", fake_annotate_all)
    result = run_annotation_analysis(
        input_snapshot_dir=str(snapshot),
        output_dir=str(output),
        request_payload=AnnotationRunAllAnalysisRequest(
            source=_source(node_id, notes=notes).model_copy(update=roles or {}),
            processing_mode=cast(Any, processing_mode),
        ).model_dump(mode="json"),
        api_key="key",
    )
    path = output / "annotation-run-all.parquet"
    return result, pl.read_parquet(path) if path.exists() else None


def test_a_run_with_notes_adds_the_column_beside_the_annotation_column(
    tmp_path, worker_snapshot, monkeypatch
) -> None:
    result, frame = _run(
        tmp_path,
        worker_snapshot,
        monkeypatch,
        columns={
            "text": ["one", "two", "three"],
            "stance": _unlabelled(3),
            "year": [2020, 2021, 2022],
        },
        notes="unclear",
        outcome=AnnotationAllResult(
            labels=["For", "Against", "For"],
            failed_rows=[False, False, False],
            failed_batch_count=0,
            failed_row_count=0,
            notes=[None, NOTE, None],
        ),
    )
    assert frame is not None
    assert frame.columns == ["text", "stance", "stance___explanation", "year"]
    assert frame.schema["stance___explanation"] == pl.String
    assert frame["stance___explanation"].to_list() == [None, NOTE, None]
    counts = result["result"]
    assert (counts["note_column"], counts["note_count"]) == ("stance___explanation", 1)
    assert "cleared_note_count" not in counts
    assert counts["output_columns"] == frame.columns


def test_every_label_a_run_writes_takes_its_note_with_it(
    tmp_path, worker_snapshot, monkeypatch
) -> None:
    # Row 0: relabelled without a note, so its old note goes. Row 1: failed,
    # so its label and its note both stay. Row 2: a new note.
    result, frame = _run(
        tmp_path,
        worker_snapshot,
        monkeypatch,
        columns={
            "text": ["one", "two", "three"],
            "stance": ["Against", "Against", "For"],
            "stance___explanation": ["Old note one.", "Old note two.", None],
        },
        notes="unclear",
        outcome=AnnotationAllResult(
            labels=["For", None, "Against"],
            failed_rows=[False, True, False],
            failed_batch_count=1,
            failed_row_count=1,
            notes=[None, None, NOTE],
        ),
    )
    assert frame is not None
    assert frame["stance"].to_list() == ["For", "Against", "Against"]
    assert frame["stance___explanation"].to_list() == [None, "Old note two.", NOTE]
    assert result["result"]["note_count"] == 1


def test_a_run_without_notes_empties_the_notes_of_the_rows_it_labels(
    tmp_path, worker_snapshot, monkeypatch
) -> None:
    result, frame = _run(
        tmp_path,
        worker_snapshot,
        monkeypatch,
        columns={
            "text": ["one", "two", "three"],
            "stance": ["Against", "For", "For"],
            "stance___explanation": ["Old note one.", None, "Old note three."],
        },
        notes=None,
        outcome=AnnotationAllResult(
            labels=["For", "For", "Against"],
            failed_rows=[False, False, False],
            failed_batch_count=0,
            failed_row_count=0,
        ),
    )
    assert frame is not None
    # The column stays, empty: it can be deleted in the Data Editor.
    assert frame.columns == ["text", "stance", "stance___explanation"]
    assert frame["stance___explanation"].to_list() == [None, None, None]
    counts = result["result"]
    assert (counts["note_column"], counts["cleared_note_count"]) == ("stance___explanation", 2)
    assert "note_count" not in counts


def test_only_rows_without_an_annotation_keeps_the_other_rows_notes(
    tmp_path, worker_snapshot, monkeypatch
) -> None:
    result, frame = _run(
        tmp_path,
        worker_snapshot,
        monkeypatch,
        columns={
            "text": ["one", "two"],
            "stance": ["Against", None],
            "stance___explanation": ["Old note one.", None],
        },
        notes=None,
        processing_mode="fill_missing",
        outcome=AnnotationAllResult(
            labels=["For"],
            failed_rows=[False],
            failed_batch_count=0,
            failed_row_count=0,
        ),
    )
    assert frame is not None
    assert frame["stance"].to_list() == ["Against", "For"]
    assert frame["stance___explanation"].to_list() == ["Old note one.", None]
    assert "note_column" not in result["result"]


def test_a_run_that_never_met_notes_adds_no_column(
    tmp_path, worker_snapshot, monkeypatch
) -> None:
    result, frame = _run(
        tmp_path,
        worker_snapshot,
        monkeypatch,
        columns={"text": ["one"], "stance": _unlabelled(1)},
        notes=None,
        outcome=AnnotationAllResult(
            labels=["For"], failed_rows=[False], failed_batch_count=0, failed_row_count=0
        ),
    )
    assert frame is not None
    assert frame.columns == ["text", "stance"]
    assert "note_column" not in result["result"]


def test_a_column_of_that_name_that_is_not_text_is_never_touched(
    tmp_path, worker_snapshot, monkeypatch
) -> None:
    outcome = AnnotationAllResult(
        labels=["For"], failed_rows=[False], failed_batch_count=0, failed_row_count=0
    )
    columns: dict[str, list[object]] = {
        "text": ["one"],
        "stance": _unlabelled(1),
        "stance___explanation": [3],
    }
    # Without notes it is someone's own column: left as it is.
    _result, frame = _run(
        tmp_path, worker_snapshot, monkeypatch, columns=columns, notes=None, outcome=outcome
    )
    assert frame is not None
    assert frame["stance___explanation"].to_list() == [3]


def test_a_run_with_notes_refuses_a_notes_column_that_is_not_text(
    tmp_path, worker_snapshot, monkeypatch
) -> None:
    with pytest.raises(ValueError, match="is not a text column"):
        _run(
            tmp_path,
            worker_snapshot,
            monkeypatch,
            columns={"text": ["one"], "stance": _unlabelled(1), "stance___explanation": [3]},
            notes="unclear",
            outcome=AnnotationAllResult(
                labels=["For"],
                failed_rows=[False],
                failed_batch_count=0,
                failed_row_count=0,
            ),
        )


@pytest.mark.parametrize("role", ["text_column", "correction_column"])
def test_a_column_the_run_reads_is_never_its_notes_column(
    tmp_path, worker_snapshot, monkeypatch, role: str
) -> None:
    # The texts, or the corrections, sit in a column that happens to carry the
    # name the notes of "stance" would have.
    columns: dict[str, list[object]] = {
        "text": ["one", "two"],
        "stance": _unlabelled(2),
        "stance___explanation": ["first kept value", "second kept value"],
    }
    outcome = AnnotationAllResult(
        labels=["For", "Against"],
        failed_rows=[False, False],
        failed_batch_count=0,
        failed_row_count=0,
        notes=[NOTE, None],
    )
    roles = {role: "stance___explanation"}
    for folder in ("off", "on"):
        (tmp_path / folder).mkdir()

    # Without notes the Run labels the rows and leaves that column alone.
    result, frame = _run(
        tmp_path / "off",
        worker_snapshot,
        monkeypatch,
        columns=columns,
        notes=None,
        outcome=outcome,
        roles=roles,
    )
    assert frame is not None
    assert frame["stance"].to_list() == ["For", "Against"]
    assert frame["stance___explanation"].to_list() == ["first kept value", "second kept value"]
    assert "cleared_note_count" not in result["result"]

    # With notes there is nowhere to put them: the Run says so and writes nothing.
    with pytest.raises(ValueError, match="Rename that column"):
        _run(
            tmp_path / "on",
            worker_snapshot,
            monkeypatch,
            columns=columns,
            notes="unclear",
            outcome=outcome,
            roles=roles,
        )


def test_a_hand_edit_can_name_the_notes_column_of_the_longest_column_name() -> None:
    column = "c" * 200
    request = SetCellNodeEditRequest(
        column=column,
        row_index=0,
        value="For",
        clear_column=annotation_note_column(column),
    )
    assert request.clear_column == f"{column}___explanation"


# Labels kept from a run that stopped ------------------------------------------------


def _stopped_run(*, notes: AnnotationNotesMode | None) -> tuple[Workspace, AnalysisRecord, uuid.UUID]:
    source_id = uuid.uuid4()
    workspace = Workspace(name="Annotation")
    workspace.add_node(
        Node(
            id=source_id,
            name="letters",
            data=pl.DataFrame(
                {
                    "text": ["one", "two", "one", "three"],
                    "stance": ["Against", None, "Against", "For"],
                    "stance___explanation": ["Old one.", None, "Old one.", "Old three."],
                },
                schema={
                    "text": pl.String,
                    "stance": pl.String,
                    "stance___explanation": pl.String,
                },
            ).lazy(),
            document="text",
        )
    )
    record = AnalysisRecord.create(
        AnnotationRunAllAnalysisRequest(source=_source(source_id, notes=notes)),
        tab_id=uuid.uuid4(),
        execution_scope=AnalysisExecutionScope.RUN_ALL,
        timestamp=datetime.now(UTC),
    )
    return workspace, record, source_id


def test_the_labels_file_keeps_a_note_with_its_label(tmp_path: Path) -> None:
    path = tmp_path / "labels.jsonl"
    append_labels(path, ["a", "b"], ["For", "Against"], [NOTE, None])
    # A later label for the same text replaces the note too.
    append_labels(path, ["a"], ["Against"])
    append_labels(path, ["c"], ["For"], ["Unsure."])
    labels, notes = read_labels_and_notes(path)
    assert labels == {"a": "Against", "b": "Against", "c": "For"}
    assert notes == {"c": "Unsure."}
    assert read_labels(path) == labels


def test_saved_labels_carry_their_notes_and_write_them_back(tmp_path: Path) -> None:
    workspace, record, source_id = _stopped_run(notes="unclear")
    save_annotation_progress(
        workspace, tmp_path, record, {"one": "For", "two": "Against"}, {"two": NOTE}
    )
    block = workspace.nodes[annotation_progress_node_id(record.id)].data.collect()
    assert block.to_dicts() == [
        {"text": "one", "stance": "For", "stance___explanation": None},
        {"text": "two", "stance": "Against", "stance___explanation": NOTE},
    ]

    _source_node, column, written, _path = apply_annotation_progress(
        workspace, tmp_path, annotation_progress_node_id(record.id)
    )
    assert (column, written) == ("stance", 3)
    frame = workspace.nodes[source_id].data.collect()
    assert frame["stance"].to_list() == ["For", "Against", "For", "For"]
    # Written rows take the saved note or none; the untouched row keeps its own.
    assert frame["stance___explanation"].to_list() == [None, NOTE, None, "Old three."]


def test_saved_labels_without_notes_empty_the_notes_of_the_rows_they_write(
    tmp_path: Path,
) -> None:
    workspace, record, source_id = _stopped_run(notes=None)
    save_annotation_progress(workspace, tmp_path, record, {"one": "For"})
    block = workspace.nodes[annotation_progress_node_id(record.id)].data.collect()
    assert block.columns == ["text", "stance"]

    apply_annotation_progress(workspace, tmp_path, annotation_progress_node_id(record.id))
    frame = workspace.nodes[source_id].data.collect()
    assert frame["stance"].to_list() == ["For", None, "For", "For"]
    assert frame["stance___explanation"].to_list() == [None, None, None, "Old three."]


def test_writing_saved_notes_adds_the_column_when_the_source_has_none(
    tmp_path: Path,
) -> None:
    workspace, record, source_id = _stopped_run(notes="unclear")
    source = workspace.nodes[source_id]
    source.data = source.data.drop("stance___explanation")
    save_annotation_progress(workspace, tmp_path, record, {"two": "Against"}, {"two": NOTE})
    apply_annotation_progress(workspace, tmp_path, annotation_progress_node_id(record.id))
    frame = workspace.nodes[source_id].data.collect()
    assert frame.columns == ["text", "stance", "stance___explanation"]
    assert frame["stance___explanation"].to_list() == [None, NOTE, None, None]


# A label changed by hand ------------------------------------------------------------


class _WorkspaceGate:
    def __init__(self, workspace: Workspace) -> None:
        self.workspace = workspace
        self.revision = 1

    @asynccontextmanager
    async def mutation_context(self, _user_id: str, _workspace_id: str):
        lease = SimpleNamespace(
            workspace=self.workspace, revision=self.revision, commit_requested=True
        )
        yield lease
        if lease.commit_requested:
            self.revision += 1
            lease.revision = self.revision


@pytest.mark.anyio
async def test_a_label_changed_by_hand_loses_its_note_in_the_same_edit() -> None:
    workspace = Workspace(name="cells")
    node = workspace.add_node(
        Node(
            data=pl.DataFrame(
                {
                    "text": ["one", "two"],
                    "stance": ["For", "Against"],
                    "stance___explanation": ["Note one.", "Note two."],
                    "year": [2020, 2021],
                }
            ).lazy(),
            name="source",
        )
    )
    service = NodeService(
        cast(Any, _WorkspaceGate(workspace)),
        cast(Any, None),
        storage_admission=cast(Any, None),
        io_limiter=anyio.CapacityLimiter(2),
        max_storage_bytes=1,
    )

    async def set_cell(value: str, clear_column: str | None) -> int:
        _node, revision, _report = await service.edit_with_report(
            "user",
            workspace.id,
            node.id,
            SetCellNodeEditRequest(
                column="stance", row_index=1, value=value, clear_column=clear_column
            ),
        )
        return revision

    # The same label again is no edit: the note stays.
    unchanged = await set_cell("Against", "stance___explanation")
    assert node.data.collect()["stance___explanation"].to_list() == ["Note one.", "Note two."]

    changed = await set_cell("For", "stance___explanation")
    assert changed == unchanged + 1
    frame = node.data.collect()
    assert frame["stance"].to_list() == ["For", "For"]
    assert frame["stance___explanation"].to_list() == ["Note one.", None]

    # One Undo brings back the label and its note together.
    await service.undo("user", workspace.id, node.id)
    frame = node.data.collect()
    assert frame["stance"].to_list() == ["For", "Against"]
    assert frame["stance___explanation"].to_list() == ["Note one.", "Note two."]

    # A column that is missing or not text is ignored.
    await set_cell("For", "no_such_column")
    await set_cell("Against", "year")
    assert node.data.collect()["year"].to_list() == [2020, 2021]


# A Preview --------------------------------------------------------------------------


@pytest.mark.anyio
async def test_a_preview_page_shows_new_and_kept_notes(monkeypatch, tmp_path) -> None:
    calls: list[list[str]] = []

    async def fake_annotate_preview(_request, _key, texts, _examples):
        calls.append(list(texts))
        return ["For" for _ in texts], [NOTE if text == "c" else None for text in texts]

    class _Node:
        def __init__(self, frame) -> None:
            self.data = pl.LazyFrame(frame)

    monkeypatch.setattr(analysis_results, "annotate_preview", fake_annotate_preview)
    monkeypatch.setattr(
        analysis_results,
        "load_snapshot_node",
        lambda _dir, _node_id: _Node({"text": ["a", "b", "c"], "stance": [None] * 3}),
    )

    async def key() -> str:
        return "key"

    query = analysis_results.AnnotationResultQuery(kind="annotation", page=1, page_size=3)
    payload, new_labels, new_notes = await analysis_results._query_annotation_snapshot(
        tmp_path,
        _source(notes="unclear"),
        query,
        key,
        {0: "Against"},
        {0: "Kept note."},
    )
    assert calls == [["b", "c"]]
    assert new_labels == {1: "For", 2: "For"}
    assert new_notes == {2: NOTE}
    result = AnnotationQueriedResult.model_validate(payload["result"])
    assert [(item.label, item.note) for item in result.labels] == [
        ("Against", "Kept note."),
        ("For", None),
        ("For", NOTE),
    ]
    # A label without a note is sent as before.
    assert "note" not in cast(Any, payload)["result"]["labels"][1]


def test_saved_labels_never_take_the_text_column_for_the_notes_column(tmp_path: Path) -> None:
    # The texts are in a column named as the notes of "stance" would be.
    source_id = uuid.uuid4()
    workspace = Workspace(name="Annotation")
    workspace.add_node(
        Node(
            id=source_id,
            name="letters",
            data=pl.DataFrame(
                {"stance___explanation": ["one", "two"], "stance": [None, None]},
                schema={"stance___explanation": pl.String, "stance": pl.String},
            ).lazy(),
            document="stance___explanation",
        )
    )
    record = AnalysisRecord.create(
        AnnotationRunAllAnalysisRequest(
            source=_source(source_id, notes=None).model_copy(
                update={"text_column": "stance___explanation"}
            )
        ),
        tab_id=uuid.uuid4(),
        execution_scope=AnalysisExecutionScope.RUN_ALL,
        timestamp=datetime.now(UTC),
    )
    save_annotation_progress(workspace, tmp_path, record, {"one": "For"})

    _source_node, _column, written, _path = apply_annotation_progress(
        workspace, tmp_path, annotation_progress_node_id(record.id)
    )

    frame = workspace.nodes[source_id].data.collect()
    assert written == 1
    assert frame["stance"].to_list() == ["For", None]
    assert frame["stance___explanation"].to_list() == ["one", "two"]


def test_saved_labels_leave_columns_named_like_the_working_columns_alone(tmp_path: Path) -> None:
    source_id = uuid.uuid4()
    names = ["__text__", "__saved_label__", "__saved_note__"]
    workspace = Workspace(name="Annotation")
    workspace.add_node(
        Node(
            id=source_id,
            name="letters",
            data=pl.DataFrame(
                {"text": ["one", "two"], "stance": [None, None]}
                | {name: [f"{name} 1", f"{name} 2"] for name in names},
                schema={"text": pl.String, "stance": pl.String} | dict.fromkeys(names, pl.String),
            ).lazy(),
            document="text",
        )
    )
    record = AnalysisRecord.create(
        AnnotationRunAllAnalysisRequest(source=_source(source_id, notes="unclear")),
        tab_id=uuid.uuid4(),
        execution_scope=AnalysisExecutionScope.RUN_ALL,
        timestamp=datetime.now(UTC),
    )
    save_annotation_progress(workspace, tmp_path, record, {"one": "For"}, {"one": NOTE})

    apply_annotation_progress(workspace, tmp_path, annotation_progress_node_id(record.id))

    frame = workspace.nodes[source_id].data.collect()
    assert frame["stance"].to_list() == ["For", None]
    assert frame["stance___explanation"].to_list() == [NOTE, None]
    for name in names:
        assert frame[name].to_list() == [f"{name} 1", f"{name} 2"]


@pytest.mark.parametrize(
    ("processing_mode", "labels", "notes"),
    [
        # The row that had a label was never sent: it keeps label and note.
        ("fill_missing", ["Against", "For", None], ["kept note", NOTE, None]),
        ("reprocess_all", ["For", "For", None], [NOTE, NOTE, None]),
    ],
)
def test_saved_labels_of_a_fill_missing_run_leave_labelled_rows_alone(
    tmp_path: Path, processing_mode: str, labels: list[object], notes: list[object]
) -> None:
    # Two rows hold the same text; one already has a label (issue 583).
    source_id = uuid.uuid4()
    workspace = Workspace(name="Annotation")
    workspace.add_node(
        Node(
            id=source_id,
            name="letters",
            data=pl.DataFrame(
                {
                    "text": ["same", "same", "other"],
                    "stance": ["Against", None, None],
                    "stance___explanation": ["kept note", None, None],
                },
                schema={
                    "text": pl.String,
                    "stance": pl.String,
                    "stance___explanation": pl.String,
                },
            ).lazy(),
            document="text",
        )
    )
    record = AnalysisRecord.create(
        AnnotationRunAllAnalysisRequest(
            source=_source(source_id, notes="unclear"),
            processing_mode=cast(Any, processing_mode),
        ),
        tab_id=uuid.uuid4(),
        execution_scope=AnalysisExecutionScope.RUN_ALL,
        timestamp=datetime.now(UTC),
    )
    workspace.analyses[record.id] = record
    save_annotation_progress(workspace, tmp_path, record, {"same": "For"}, {"same": NOTE})

    _source_node, _column, written, _path = apply_annotation_progress(
        workspace, tmp_path, annotation_progress_node_id(record.id)
    )

    frame = workspace.nodes[source_id].data.collect()
    assert frame["stance"].to_list() == labels
    assert frame["stance___explanation"].to_list() == notes
    assert written == (1 if processing_mode == "fill_missing" else 2)
