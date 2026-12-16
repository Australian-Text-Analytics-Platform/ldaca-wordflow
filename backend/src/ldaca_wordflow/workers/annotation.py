"""Process-isolated full-column Annotation Analysis implementation."""

from __future__ import annotations

import asyncio
import logging
from functools import partial
from pathlib import Path
from typing import Any

import polars as pl

from ..analysis.annotation_examples import (
    AnnotationExample,
    prepare_annotation_examples,
)
from ..domain.workspace import (
    AnnotationAnalysisRequest,
    AnnotationRunAllAnalysisRequest,
)
from ..infrastructure.providers.annotation_ai import (
    AnnotationAiError,
    annotate_all,
)
from ..infrastructure.storage.durable_fs import atomic_output_path
from ..infrastructure.storage.input_snapshots import load_snapshot_node
from ..domain.annotation import (
    annotation_category_order,
    annotation_note_column,
    provider_failure_message,
    text_too_long_message,
)
from ..shared.errors import format_exception_diagnostic
from ..shared.annotation_labels import append_labels
from .progress import ProgressCallback, Step, StepReporter, keep_alive
from .utils import process_entrypoint

logger = logging.getLogger(__name__)


# The share of the run spent classifying rows; reading and publishing take the rest.
CLASSIFY_PROGRESS_BAND = (0.1, 0.8)


def _classifying_label(rows: int, texts: int) -> str:
    """The step's label: how many rows, and how few texts are sent for them."""

    if texts == rows:
        return "Classifying rows"
    return f"Classifying {rows:,} rows as {texts:,} distinct texts"


def _keep_labels(
    path: Path,
    texts: list[str],
    labels: list[str | None],
    notes: list[str | None],
) -> None:
    """Save a batch's labels; failing to save must never fail the run itself."""

    try:
        append_labels(path, texts, labels, notes)
    except OSError:
        logger.exception("Could not keep annotation labels path=%s", path)


def _no_progress(_fraction: float, _message: str, _detail: dict[str, Any] | None = None, /) -> None:
    """Progress sink when the caller wants none."""


@process_entrypoint
def run_annotation_analysis(
    *,
    input_snapshot_dir: str,
    output_dir: str,
    request_payload: dict[str, Any],
    api_key: str | None,
    progress_callback: ProgressCallback | None = None,
    labels_path: str | None = None,
) -> dict[str, Any]:
    """Classify one immutable Data Block snapshot and publish one private output.

    Each distinct text is sent once and its label goes to every row with that
    text (issue 371). Labels are appended to ``labels_path`` as batches return.

    The AI explanations (issue 430) live in the column ``annotation_note_column``
    names. Every row this run writes a label to gets its note cell written
    too: the new note, or empty. A run that asks for no notes therefore
    empties the notes of the rows it labels, so a note never stays beside a
    label it was not written for.
    """

    try:
        request = AnnotationRunAllAnalysisRequest.model_validate(request_payload)
        source_request = request.source
        source = load_snapshot_node(input_snapshot_dir, source_request.node_id)
        schema = source.data.collect_schema()
        if source_request.text_column not in schema:
            raise ValueError("Annotation text column does not exist")
        if source_request.annotation_column not in schema:
            raise ValueError("Annotation column does not exist")
        note_column = annotation_note_column(source_request.annotation_column)
        # A column this Run reads from is not its notes column, whatever its
        # name: writing or emptying notes there would destroy the texts or the
        # corrections.
        note_column_role = (
            "text"
            if note_column == source_request.text_column
            else "correction"
            if note_column == source_request.correction_column
            else None
        )
        if source_request.notes and note_column_role is not None:
            raise ValueError(
                f'The AI explanations for "{source_request.annotation_column}" go in a '
                f'column named "{note_column}", which is the {note_column_role} column '
                "of this Run. Rename that column, or choose another annotation column."
            )
        # Only a text column of that name holds notes; another type is left alone.
        has_note_column = schema.get(note_column) == pl.String and note_column_role is None
        if source_request.notes and note_column in schema and not has_note_column:
            raise ValueError(
                f'The column "{note_column}" is where the AI explanations go, and it '
                "is not a text column. Rename it or change its type to text."
            )
        if progress_callback:
            progress_callback(0.05, "Reading annotation input")
        frame = source.data.collect(engine="streaming")
        text_values = frame.get_column(source_request.text_column).to_list()
        existing_labels = frame.get_column(source_request.annotation_column).to_list()
        target_indices = (
            [
                index
                for index, value in enumerate(existing_labels)
                if value is None or (isinstance(value, str) and not value.strip())
            ]
            if request.processing_mode == "fill_missing"
            else list(range(frame.height))
        )
        row_texts = [
            str(text_values[index]) if text_values[index] is not None else ""
            for index in target_indices
        ]
        # Repeated texts ("not really", retweets) are sent once (issue 371).
        texts = list(dict.fromkeys(row_texts))
        text_position = {text: position for position, text in enumerate(texts)}

        # Rows classified, the time left and liveness, as Topic Modelling
        # shows them (issue 350); the run waits on the AI provider (issue 370).
        reporter = StepReporter(
            progress_callback or _no_progress,
            band=CLASSIFY_PROGRESS_BAND,
            steps=(Step("classifying", _classifying_label(len(row_texts), len(texts))),),
            waiting_for="ai_provider",
        )
        # Counted in texts only when repeats make them fewer than rows.
        unit = "rows" if len(texts) == len(row_texts) else "texts"
        reporter.update("classifying", done=0, total=len(texts), unit=unit)

        def report_batch_progress(
            completed_rows: int,
            total_rows: int,
            failed_batches: int,
        ) -> None:
            reporter.update(
                "classifying",
                done=completed_rows,
                total=total_rows,
                unit=unit,
                note=(
                    f"{failed_batches} failed batch{'es' if failed_batches != 1 else ''}"
                    if failed_batches
                    else None
                ),
            )

        try:
            # Batches can take minutes (a slow provider, rate-limit retries):
            # heartbeats show the run is alive meanwhile.
            with keep_alive(reporter):
                outcome = asyncio.run(
                    annotate_all(
                        request,
                        api_key,
                        texts,
                        examples=_load_examples(source_request, input_snapshot_dir),
                        progress_callback=report_batch_progress,
                        labels_callback=(
                            None
                            if labels_path is None
                            else partial(_keep_labels, Path(labels_path))
                        ),
                    )
                )
        except AnnotationAiError as error:
            logger.warning(
                "Annotation provider failed configuration_id=%s provider=%s model=%s code=%s",
                source_request.provider_configuration_id,
                source_request.provider,
                source_request.model,
                error.code,
                exc_info=error,
            )
            return {
                "state": "failed",
                "failure": {
                    "code": error.code,
                    # Plain words for users; the provider's text is kept for
                    # Details (issue 205).
                    "message": provider_failure_message(
                        error.code, source_request.provider
                    ),
                    "diagnostic": format_exception_diagnostic(error),
                },
            }
        if len(outcome.labels) != len(texts) or len(outcome.failed_rows) != len(texts):
            raise ValueError("Annotation provider returned a misaligned result")
        labels = list(existing_labels)
        row_notes: list[str | None] = (
            frame.get_column(note_column).to_list()
            if has_note_column
            else [None] * frame.height
        )
        failed_row_count = 0
        too_long_row_count = 0
        note_count = 0
        cleared_note_count = 0
        for index, text in zip(target_indices, row_texts, strict=True):
            position = text_position[text]
            if outcome.failed_rows[position]:
                failed_row_count += 1
                if outcome.too_long_rows and outcome.too_long_rows[position]:
                    too_long_row_count += 1
            else:
                labels[index] = outcome.labels[position]
                # The note goes with the label: this run's, or none.
                note = (
                    outcome.notes[position]
                    if source_request.notes and outcome.notes
                    else None
                )
                if note is not None:
                    note_count += 1
                elif not source_request.notes and (row_notes[index] or "").strip():
                    cleared_note_count += 1
                row_notes[index] = note
        annotation_dtype = frame.schema[source_request.annotation_column]
        if annotation_dtype != pl.String:
            # A blank label can't be a category: the row stays empty.
            labels = [
                label if isinstance(label, str) and label.strip() else None
                for label in labels
            ]
        if isinstance(annotation_dtype, pl.Enum):
            # A category column gains the codes that are new to it, in the
            # Codebook's order (issue 574).
            annotation_dtype = pl.Enum(
                annotation_category_order(
                    annotation_dtype.categories.to_list(),
                    [item.name for item in source_request.classes],
                    [label for label in labels if label is not None],
                )
            )
        annotation_values = pl.Series(
            name=source_request.annotation_column,
            values=labels,
            dtype=pl.String,
        ).cast(annotation_dtype)
        result = frame.with_columns(annotation_values)
        if source_request.notes or has_note_column:
            result = result.with_columns(
                pl.Series(name=note_column, values=row_notes, dtype=pl.String)
            )
            if not has_note_column:
                # A new notes column sits right after its annotation column.
                names = [name for name in result.columns if name != note_column]
                names.insert(
                    names.index(source_request.annotation_column) + 1, note_column
                )
                result = result.select(names)

        if progress_callback:
            progress_callback(0.85, "Serializing annotated Data Block")
        relative_path = "annotation-run-all.parquet"
        with atomic_output_path(Path(output_dir) / relative_path) as temporary:
            result.write_parquet(temporary)
        if progress_callback:
            progress_callback(0.95, "Publishing annotated Data Block")
        counts: dict[str, Any] = {
            "record_count": result.height,
            "attempted_count": len(target_indices),
            "failed_batch_count": outcome.failed_batch_count,
            # Rows, not distinct texts: a failed text leaves all its rows.
            "failed_row_count": failed_row_count,
        }
        message = (
            "Annotation completed successfully"
            if outcome.failed_batch_count == 0
            else (
                "Annotation completed with "
                f"{outcome.failed_batch_count} failed batches and "
                f"{failed_row_count} unannotated rows"
            )
        )
        if source_request.notes:
            counts["note_column"] = note_column
            counts["note_count"] = note_count
        elif cleared_note_count:
            # The notes belonged to labels this run replaced (issue 430).
            counts["note_column"] = note_column
            counts["cleared_note_count"] = cleared_note_count
        if too_long_row_count:
            # Which failed rows could never fit, and why (issue 493).
            counts["too_long_row_count"] = too_long_row_count
            if outcome.context_window is not None:
                counts["context_window_tokens"] = outcome.context_window
            message += (
                f". {too_long_row_count} of them: "
                + text_too_long_message(source_request.model, outcome.context_window)
            )
        return {
            "state": "successful",
            "result": {
                "parquet_path": relative_path,
                "output_columns": list(result.columns),
                **counts,
            },
            "message": message,
        }
    except Exception:
        logger.exception("Annotation Analysis failed")
        raise


def _load_examples(
    request: AnnotationAnalysisRequest,
    input_snapshot_dir: str,
) -> list[AnnotationExample]:
    """Load and select the Run All examples once before provider batching.

    Called by ``run_annotation_analysis`` so every initial batch, retry, and
    recursive split receives the same normalized subset from the input snapshot.
    """

    if request.example_node_id is None:
        return []
    assert request.example_text_column is not None
    assert request.example_annotation_column is not None
    example = load_snapshot_node(input_snapshot_dir, request.example_node_id)
    frame = example.data.select(
        request.example_text_column,
        request.example_annotation_column,
    ).collect(engine="streaming")
    return prepare_annotation_examples(
        frame.iter_rows(),
        max_examples_per_class=request.max_examples_per_class,
        sampling_method=request.example_sampling_method,
        random_seed=request.example_random_seed,
    )


__all__ = ["run_annotation_analysis"]
