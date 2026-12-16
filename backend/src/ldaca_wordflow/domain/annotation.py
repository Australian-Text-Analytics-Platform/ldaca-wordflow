"""Shared annotation values used by durable and stateless requests."""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Sequence
from typing import Annotated, Literal
from urllib.parse import urlsplit, urlunsplit

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

AnnotationProvider = Literal[
    "openai",
    "openrouter",
    "anthropic",
    "google",
    "custom",
]

AnnotationProviderFailureCode = Literal[
    "annotation_provider_authentication_failed",
    "annotation_provider_access_denied",
    "annotation_provider_rate_limited",
    "annotation_provider_request_rejected",
    "annotation_provider_unavailable",
    "annotation_provider_context_limit",
    "annotation_provider_invalid_response",
    "annotation_provider_failed",
]

_PROVIDER_NAMES: dict[str, str] = {
    "openai": "OpenAI",
    "openrouter": "OpenRouter",
    "anthropic": "Anthropic",
    "google": "Google",
}


def text_too_long_message(model: str, context_window: int | None) -> str:
    """A plain sentence for a text that cannot fit the model (issue 493).

    It names the model and its context window where the provider gave it.
    """

    advice = (
        "Choose a model that takes longer texts, use fewer examples, or "
        "annotate shorter texts."
    )
    if context_window is None:
        return f"A text is too long for {model}. {advice}"
    return (
        f"A text is too long for {model}, whose context window is "
        f"{context_window:,} tokens. {advice}"
    )


def provider_failure_message(code: str, provider: str | None) -> str:
    """A plain sentence, with what to do, for one provider failure (issue 205).

    The provider's own text stays in the diagnostic, shown under Details.
    """

    name = _PROVIDER_NAMES.get(provider or "", "The AI provider")
    messages = {
        "annotation_provider_authentication_failed": (
            f"{name} rejected the API key. Check it in Settings."
        ),
        "annotation_provider_access_denied": (
            f"{name} refused access to this model. Check that your account can "
            "use it, or choose another model."
        ),
        "annotation_provider_rate_limited": (
            f"{name} is receiving too many requests. Wait a minute and try "
            "again, or send fewer rows at a time."
        ),
        "annotation_provider_request_rejected": (
            f"{name} rejected the request. Check the model and settings, then "
            "try again."
        ),
        "annotation_provider_unavailable": (
            f"{name} is not responding. Check your internet connection or the "
            "provider's status, then try again."
        ),
        "annotation_provider_context_limit": (
            "The text is too long for this model. Choose a model that takes "
            "longer texts, use fewer examples, or annotate shorter texts."
        ),
        "annotation_provider_invalid_response": (
            f"{name} returned an answer Wordflow couldn't read. Try again, or "
            "choose another model. Not every model has been checked with "
            'Wordflow: see "Models we have checked" in the Annotation help.'
        ),
    }
    fallback_target = _PROVIDER_NAMES.get(provider or "", "the AI provider")
    return messages.get(code, f"The request to {fallback_target} failed. Try again.")


AnnotationExampleSamplingMethod = Literal["random", "first_n", "last_n"]

# The codebook row that holds the optional Task context (issue 408): code
# `__task_context__`, text in the description column. Never a code.
TASK_CONTEXT_CODE = "__task_context__"
TASK_CONTEXT_MAX_CHARS = 2_000
# The codebook row that marks an ordered scale: its codes are levels from the
# lowest (first row) to the highest (last row). The row's presence is the
# setting; its description only explains it to people reading the Data Block.
# Kept in the codebook, not in Data Block metadata, so the setting travels
# with the codes through edits, export and import (Chao, 16 Nov 2026).
SCALE_CODE = "__scale__"
RESERVED_CODEBOOK_CODES = frozenset({TASK_CONTEXT_CODE, SCALE_CODE})

# The AI explanation (issues 430, 585; in code a "note"): a short note the
# model writes with a label, kept in a text column named after the annotation
# column. The length is asked of the model; a note far beyond it is cut, so
# one essay cannot fill the column.
# Three underscores: a loaded dataset is unlikely to bring a column of this
# name by chance, where "<column>_explanation" is a common header (Chao,
# 17 Dec 2026). Any text column of this name counts as the explanations.
MODEL_NOTE_COLUMN_SUFFIX = "___explanation"
# Which labels get a note: those another careful coder could have chosen
# differently ("unclear"), or every label ("all"). None: no notes are asked for.
AnnotationNotesMode = Literal["unclear", "all"]
MODEL_NOTE_MAX_WORDS = 20
_MODEL_NOTE_CUT_WORDS = 2 * MODEL_NOTE_MAX_WORDS


def annotation_note_column(annotation_column: str) -> str:
    """The column that holds the AI explanations for an annotation column."""

    return f"{annotation_column}{MODEL_NOTE_COLUMN_SUFFIX}"


def clean_model_note(note: object) -> str | None:
    """A model's note as stored: one line, or None when there is none.

    Anything but text counts as no note, so a note never fails its label.
    """

    if not isinstance(note, str):
        return None
    words = note.split()
    if not words or " ".join(words).casefold() in {"null", "none", "n/a"}:
        return None
    if len(words) > _MODEL_NOTE_CUT_WORDS:
        return " ".join(words[:_MODEL_NOTE_CUT_WORDS]) + "…"
    return " ".join(words)


def annotation_category_order(
    current: Sequence[str],
    codebook: Sequence[str],
    written: Iterable[str],
) -> list[str]:
    """A category annotation column's order after labels are written to it.

    The column keeps its order: nothing changes while every written label is
    already listed. When one is not, every Codebook code the column lacks
    joins it after the nearest code above it in the Codebook (the first codes
    go before the Codebook code that follows them, or before values that are
    not codes), and a written label that is not a code goes last. A column
    with no values yet takes the Codebook's order this way.

    Used by: the ``set_cell`` Data Block Edit and the Run All worker.
    """

    order = list(current)
    listed = set(order)
    new = [label for label in dict.fromkeys(written) if label not in listed]
    if not new:
        return order
    codes = [
        code
        for code in dict.fromkeys(codebook)
        if code.strip() and code not in RESERVED_CODEBOOK_CODES
    ]
    position: int | None = None
    for index, code in enumerate(codes):
        if code in listed:
            position = order.index(code) + 1
            continue
        if position is None:
            following = next((later for later in codes[index + 1 :] if later in listed), None)
            position = order.index(following) if following is not None else 0
        order.insert(position, code)
        listed.add(code)
        position += 1
    order.extend(label for label in new if label not in listed)
    return order


AnnotationClassName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1),
]


class AnnotationClass(BaseModel):
    """One exact label and optional model-facing description."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    name: AnnotationClassName = Field(max_length=200)
    description: str = Field(default="", max_length=2_000)


def normalize_annotation_provider_base_url(value: str) -> str:
    """Validate and normalize one trusted OpenAI-compatible API root."""

    candidate = value.strip()
    parsed = urlsplit(candidate)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("Custom base URL must be an absolute HTTP(S) URL")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("Custom base URL cannot contain user information")
    if parsed.query or parsed.fragment:
        raise ValueError("Custom base URL cannot contain a query or fragment")
    return urlunsplit(
        (parsed.scheme.lower(), parsed.netloc, parsed.path.rstrip("/"), "", "")
    )


class AnnotationProviderSnapshot(BaseModel):
    """Safe immutable provider locator captured by an Annotation request."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    provider_configuration_id: uuid.UUID
    provider: AnnotationProvider
    provider_base_url: str | None = Field(default=None, max_length=2_000)

    @field_validator("provider_base_url", mode="before")
    @classmethod
    def normalize_base_url(cls, value: object) -> object:
        if value is None or not isinstance(value, str):
            return value
        return normalize_annotation_provider_base_url(value)

    @model_validator(mode="after")
    def validate_locator(self) -> AnnotationProviderSnapshot:
        if self.provider == "custom" and self.provider_base_url is None:
            raise ValueError("Custom providers require a base URL")
        if self.provider != "custom" and self.provider_base_url is not None:
            raise ValueError("Built-in providers cannot define a base URL")
        return self


__all__ = [
    "MODEL_NOTE_COLUMN_SUFFIX",
    "AnnotationNotesMode",
    "MODEL_NOTE_MAX_WORDS",
    "RESERVED_CODEBOOK_CODES",
    "annotation_category_order",
    "annotation_note_column",
    "clean_model_note",
    "SCALE_CODE",
    "TASK_CONTEXT_CODE",
    "TASK_CONTEXT_MAX_CHARS",
    "AnnotationClass",
    "AnnotationExampleSamplingMethod",
    "AnnotationProvider",
    "AnnotationProviderFailureCode",
    "provider_failure_message",
    "AnnotationProviderSnapshot",
    "normalize_annotation_provider_base_url",
]
