"""The temporary label Data Block of an AI annotation run (issue 371).

While a run goes, the labels returned so far are kept in the Project as a
Data Block with the source's text column and the annotation column, one row
per distinct text, so a manual Join on the text column puts them back. A
successful run removes it; a run that stops, fails or is interrupted leaves
it, and the Annotation tab can write its labels into the column.

When the annotation column is a category, so is the block's: its order is the
Codebook's, which the column then takes for the codes that are new to it
(issue 574).

A run that asks for the AI explanations (issue 430) keeps them in a third
column, named as the source's notes column is. Writing the labels back writes
each row's note with its label: the saved note, or empty when the run asked
for none.
"""

from __future__ import annotations

import uuid
from pathlib import Path

import polars as pl

from ..domain.annotation import annotation_category_order, annotation_note_column
from ..domain.workspace import AnalysisRecord, Node, Workspace
from ..domain.workspace.analysis import AnnotationRunAllAnalysisRequest
from ..domain.workspace.provenance import (
    AnnotationDerivation,
    DerivationInput,
    DerivationProvenance,
    node_reference,
)
from ..infrastructure.storage.durable_fs import fsync_directory, mkdir_durable
from ..shared.annotation_labels import annotation_progress_node_id
from ..shared.errors import InvalidInputError
from .category_order import is_category_dtype

PROGRESS_NAME_SUFFIX = " · annotation in progress"


def save_annotation_progress(
    workspace: Workspace,
    workspace_path: Path,
    record: AnalysisRecord,
    labels: dict[str, str | None],
    notes: dict[str, str] | None = None,
) -> Path | None:
    """Create or refresh the run's label Data Block; returns the file written.

    Does nothing without labels, for another kind of run, or when the source
    Data Block is gone. The caller commits, and rolls the file back on failure.
    """

    request = record.request
    if not isinstance(request, AnnotationRunAllAnalysisRequest) or not labels:
        return None
    source = request.source
    source_node = workspace.nodes.get(source.node_id)
    if source_node is None:
        return None
    node_id = annotation_progress_node_id(record.id)
    values = list(labels.values())
    label_dtype: pl.DataType = pl.String()
    column_dtype = source_node.data.collect_schema().get(source.annotation_column)
    if column_dtype is not None and is_category_dtype(column_dtype):
        # A blank label can't be a category.
        values = [value if value and value.strip() else None for value in values]
        label_dtype = pl.Enum(
            annotation_category_order(
                [],
                [item.name for item in source.classes],
                [value for value in values if value is not None],
            )
        )
    frame = pl.DataFrame(
        {
            source.text_column: list(labels),
            source.annotation_column: pl.Series(values, dtype=pl.String).cast(label_dtype),
        },
        schema={source.text_column: pl.String, source.annotation_column: label_dtype},
    )
    if source.notes:
        frame = frame.with_columns(
            pl.Series(
                name=annotation_note_column(source.annotation_column),
                values=[(notes or {}).get(text) for text in labels],
                dtype=pl.String,
            )
        )
    data_dir = workspace_path / "data"
    mkdir_durable(data_dir)
    # A new file per refresh: the previous one is collected once unreferenced.
    path = data_dir / f"{node_id}-{uuid.uuid4().hex[:12]}.parquet"
    temporary = path.with_name(f".{path.name}.tmp")
    frame.write_parquet(temporary)
    temporary.replace(path)
    fsync_directory(data_dir)
    lazyframe = pl.scan_parquet(path.resolve(strict=True))
    existing = workspace.nodes.get(node_id)
    if existing is not None:
        existing.data = lazyframe
        return path
    node = Node(
        id=node_id,
        data=lazyframe,
        name=f"{source_node.name}{PROGRESS_NAME_SUFFIX}",
        provenance=DerivationProvenance(
            operation=AnnotationDerivation(
                annotation_column=source.annotation_column,
                provider=source.provider,
                model=source.model,
            ),
            inputs=[DerivationInput(role="source", value=node_reference(source_node.id))],
        ),
        document=source.text_column,
        parents=[source_node],
    )
    workspace.add_node(node)
    workspace.place_node_after_parent(node)
    return path


def discard_annotation_progress(workspace: Workspace, analysis_id: uuid.UUID) -> bool:
    """Remove a finished run's label Data Block, unless something was built on it."""

    node = workspace.nodes.get(annotation_progress_node_id(analysis_id))
    if node is None or node.children:
        return False
    workspace.remove_node(node.id)
    return True


def is_annotation_progress_node(node: Node) -> bool:
    provenance = node.provenance
    return isinstance(provenance, DerivationProvenance) and isinstance(
        provenance.operation, AnnotationDerivation
    )


def _free_name(name: str, taken: set[str]) -> str:
    """A working column name that no column of the data carries."""

    while name in taken:
        name = f"_{name}"
    return name


def _filled_missing_only(workspace: Workspace, progress_node_id: uuid.UUID) -> bool:
    """Whether the run that saved these labels sent only rows without a label.

    The run's request says so. With the run cleared from the Project it is no
    longer known, and the labels are written as those of a run of every row.
    """

    for record in workspace.analyses.values():
        request = record.request
        if (
            isinstance(request, AnnotationRunAllAnalysisRequest)
            and annotation_progress_node_id(record.id) == progress_node_id
        ):
            return request.processing_mode == "fill_missing"
    return False


def apply_annotation_progress(
    workspace: Workspace,
    workspace_path: Path,
    progress_node_id: uuid.UUID,
) -> tuple[Node, str, int, Path]:
    """Write a label Data Block's labels into its source's annotation column.

    Rows whose text has a saved label get it; other rows keep their value. A
    run of rows without a label only (Fill missing only) never sent a row that
    had one, so such a row keeps its label even when another row with the same
    text got one (issue 583). The
    source becomes a new materialised table (one Undo step), so it never
    depends on the label Data Block, which can then be removed.
    Returns the source, the column, the rows written and the new file.
    """

    progress = workspace.nodes.get(progress_node_id)
    if progress is None or not is_annotation_progress_node(progress):
        raise InvalidInputError("This Data Block holds no saved annotation labels.")
    provenance = progress.provenance
    assert isinstance(provenance, DerivationProvenance)
    operation = provenance.operation
    assert isinstance(operation, AnnotationDerivation)
    source_reference = provenance.inputs[0].value
    source = workspace.nodes.get(getattr(source_reference, "node_id", None))
    if source is None:
        raise InvalidInputError("The annotated Data Block is no longer in the Project.")
    column = operation.annotation_column
    labels = progress.data.collect()
    note_column = annotation_note_column(column)
    # The saved labels hold the text column first, then the annotation column,
    # then the notes when the run asked for them. The text column is found by
    # its place: it can carry any name, even the one notes would have.
    text_column = next(
        (name for name in labels.columns if name != column),
        None,
    )
    if text_column is None:
        raise InvalidInputError("This Data Block holds no saved annotation labels.")
    # A run that asked for notes saved them; one that did not empties the
    # notes of the rows it labels (issue 430).
    saved_notes = note_column in labels.columns and note_column != text_column
    schema = source.data.collect_schema()
    if text_column not in schema or column not in schema:
        raise InvalidInputError(
            f'"{source.name}" no longer has the columns "{text_column}" and "{column}".'
        )
    target = schema[column]
    # Working columns of the join, named so that no column of the Data Block
    # or of the saved labels is taken for one of them.
    taken = set(schema.names()) | set(labels.columns)
    text_key = _free_name("__text__", taken)
    label_key = _free_name("__saved_label__", taken)
    note_key = _free_name("__saved_note__", taken)
    saved_label = pl.col(column).cast(pl.String)
    if target != pl.String:
        # A blank label can't be a category: that row keeps its value.
        saved_label = (
            pl.when(saved_label.str.strip_chars() == "").then(None).otherwise(saved_label)
        )
    saved = labels.select(
        pl.col(text_column).cast(pl.String),
        saved_label.alias(label_key),
        (
            pl.col(note_column).cast(pl.String)
            if saved_notes
            else pl.lit(None, dtype=pl.String)
        ).alias(note_key),
    ).unique(subset=text_column, keep="last")
    if isinstance(target, pl.Enum):
        saved_dtype = labels.schema[column]
        target = pl.Enum(
            annotation_category_order(
                target.categories.to_list(),
                saved_dtype.categories.to_list() if isinstance(saved_dtype, pl.Enum) else [],
                saved[label_key].drop_nulls().to_list(),
            )
        )
    frame = source.data.collect()
    joined = frame.with_columns(pl.col(text_column).cast(pl.String).alias(text_key)).join(
        saved.rename({text_column: text_key}),
        on=text_key,
        how="left",
        maintain_order="left",
    )
    if joined.height != frame.height:
        raise InvalidInputError("The saved labels could not be matched to single rows.")
    takes_label = pl.col(label_key).is_not_null()
    if _filled_missing_only(workspace, progress_node_id):
        current = pl.col(column).cast(pl.String)
        takes_label = takes_label & (current.is_null() | (current.str.strip_chars() == ""))
    written = int(joined.select(takes_label.sum()).item())
    columns = list(frame.columns)
    edited = [
        pl.when(takes_label)
        .then(pl.col(label_key).cast(target))
        .otherwise(pl.col(column).cast(target))
        .alias(column)
    ]
    # The text column is never treated as the notes column, whatever its name.
    has_note_column = schema.get(note_column) == pl.String and note_column != text_column
    if has_note_column or (saved_notes and note_column not in schema):
        edited.append(
            pl.when(takes_label)
            .then(pl.col(note_key))
            .otherwise(
                pl.col(note_column) if has_note_column else pl.lit(None, dtype=pl.String)
            )
            .alias(note_column)
        )
        if not has_note_column:
            columns.insert(columns.index(column) + 1, note_column)
    result = joined.with_columns(edited).select(columns)
    data_dir = workspace_path / "data"
    mkdir_durable(data_dir)
    path = data_dir / f"annotation-saved-{uuid.uuid4().hex}.parquet"
    temporary = path.with_name(f".{path.name}.tmp")
    result.write_parquet(temporary)
    temporary.replace(path)
    fsync_directory(data_dir)
    source.data = pl.scan_parquet(path.resolve(strict=True))
    return source, column, written, path


__all__ = [
    "PROGRESS_NAME_SUFFIX",
    "apply_annotation_progress",
    "discard_annotation_progress",
    "is_annotation_progress_node",
    "save_annotation_progress",
]
