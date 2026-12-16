"""Canonical Data Block creation, edit, metadata, and row-query resources."""

from __future__ import annotations

import uuid
from enum import StrEnum
from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from ..domain.annotation import MODEL_NOTE_COLUMN_SUFFIX, RESERVED_CODEBOOK_CODES
from ..domain.workspace.analysis import TopicEmbeddingModel, TopicSegmentationMethod
from ..domain.workspace.provenance import (
    CastDerivation,
    CloneDerivation,
    ConcatDerivation,
    DeduplicateDerivation,
    ExpressionDerivation,
    FilterDerivation,
    GroupSummaryDerivation,
    JoinDerivation,
    ReplaceDerivation,
    SegmentDerivation,
    SliceDerivation,
)
from ..domain.workspace.analysis import (
    ConcordanceDocumentDataBlockCreationAnalysisRequest,
    ConcordanceMatchDataBlockCreationAnalysisRequest,
    QuotationResultDataBlockCreationAnalysisRequest,
    SequentialDataBlockCreationAnalysisRequest,
)
from .names import NodeName


class _StrictRequest(BaseModel):
    """Reject misspelled or obsolete fields at the public API boundary."""

    model_config = ConfigDict(extra="forbid")


class DataBlockExportFormat(StrEnum):
    """Portable file formats supported by Data Block export."""

    CSV = "csv"
    XLSX = "xlsx"
    JSON = "json"
    PARQUET = "parquet"


class DataBlockExportRequest(_StrictRequest):
    """Export one or more ordered Data Blocks in one shared format."""

    node_ids: list[uuid.UUID] = Field(min_length=1)
    format: DataBlockExportFormat = DataBlockExportFormat.CSV

    @model_validator(mode="after")
    def validate_node_ids(self) -> DataBlockExportRequest:
        if len(self.node_ids) != len(set(self.node_ids)):
            raise ValueError("Data Block export IDs must be unique")
        return self


class FileNodeCreateRequest(_StrictRequest):
    """Create one source node from a safe user-file path."""

    kind: Literal["file"] = "file"
    file_path: str = Field(min_length=1)
    sheet_name: str | None = None
    name: NodeName | None = None
    # A table file inside the ZIP at ``file_path``, loaded as its own Data Block.
    zip_member: str | None = Field(default=None, min_length=1, max_length=4_000)
    # Where a JSON or JSON Lines file's rows are; None takes the place holding
    # the most text.
    record_path: str | None = Field(default=None, max_length=4_000)

    @field_validator("record_path")
    @classmethod
    def _record_path_is_pointer(cls, value: str | None) -> str | None:
        return _validate_record_path(value)


def _validate_record_path(value: str | None) -> str | None:
    """A record path is a JSON Pointer of object keys ("" is the top level)."""

    if value is not None and value != "" and not value.startswith("/"):
        raise ValueError("record_path must be a JSON Pointer such as /pages/items")
    return value


class FilesNodeCreateRequest(_StrictRequest):
    """Create one document Data Block from chosen files and folders (issue 309).

    Every text document among the paths, and inside any chosen folder, becomes
    one row, as when a folder is added; rows are named relative to the folder
    that contains the whole selection.
    """

    kind: Literal["files"] = "files"
    file_paths: list[str] = Field(min_length=1, max_length=100_000)
    name: NodeName | None = None


class JsonFilesNodeCreateRequest(_StrictRequest):
    """Create one Data Block from the records of several JSON files.

    Every file is read at the same ``record_path``, so a batch is read one
    way; each row starts with the file it came from. With ``zip_path``,
    ``file_paths`` are members of that ZIP; otherwise they are user files.
    """

    kind: Literal["json_files"] = "json_files"
    file_paths: list[str] = Field(min_length=1, max_length=100_000)
    zip_path: str | None = Field(default=None, min_length=1)
    record_path: str | None = Field(default=None, max_length=4_000)
    name: NodeName | None = None

    @field_validator("record_path")
    @classmethod
    def _record_path_is_pointer(cls, value: str | None) -> str | None:
        return _validate_record_path(value)

    @field_validator("file_paths")
    @classmethod
    def _json_files_only(cls, value: list[str]) -> list[str]:
        if len(value) != len(set(value)):
            raise ValueError("file_paths must be unique")
        if any(
            not path.lower().endswith((".json", ".jsonl", ".ndjson")) for path in value
        ):
            raise ValueError("file_paths must be .json, .jsonl or .ndjson files")
        return value


class CloneNodeCreateRequest(CloneDerivation):
    """Create an independent lazy-plan child from one source node."""

    source_node_id: uuid.UUID
    name: NodeName | None = None


class SliceNodeCreateRequest(SliceDerivation):
    """Create a slice, random sample, or shuffled child node."""

    source_node_id: uuid.UUID
    name: NodeName | None = None


class FilterNodeCreateRequest(FilterDerivation):
    """Create a child node whose rows satisfy typed filter predicates."""

    source_node_id: uuid.UUID
    name: NodeName | None = None


class ReplaceNodeCreateRequest(ReplaceDerivation):
    """Create a child with one regex-replaced or extracted text column."""

    source_node_id: uuid.UUID
    name: NodeName | None = None


class ConcatNodeCreateRequest(ConcatDerivation):
    """Create a vertically concatenated child from schema-compatible nodes."""

    source_node_ids: list[uuid.UUID] = Field(min_length=2)
    name: NodeName | None = None


class JoinNodeCreateRequest(JoinDerivation):
    """Create a relational join child from two source nodes."""

    left_node_id: uuid.UUID
    right_node_id: uuid.UUID
    name: NodeName | None = None


class SegmentNodeCreateRequest(SegmentDerivation):
    """Create a child with one row per segment of a text column."""

    source_node_id: uuid.UUID
    name: NodeName | None = None


class GroupSummaryNodeCreateRequest(GroupSummaryDerivation):
    """Create a child with one summary row per group."""

    source_node_id: uuid.UUID
    name: NodeName | None = None


class DeduplicateNodeCreateRequest(DeduplicateDerivation):
    """Create a child without duplicate rows, or holding the duplicate groups."""

    source_node_id: uuid.UUID
    name: NodeName | None = None


NodeCreateRequest = Annotated[
    FileNodeCreateRequest
    | FilesNodeCreateRequest
    | JsonFilesNodeCreateRequest
    | CloneNodeCreateRequest
    | SliceNodeCreateRequest
    | FilterNodeCreateRequest
    | ReplaceNodeCreateRequest
    | ConcatNodeCreateRequest
    | JoinNodeCreateRequest
    | SegmentNodeCreateRequest
    | GroupSummaryNodeCreateRequest
    | DeduplicateNodeCreateRequest,
    Field(discriminator="kind"),
]

NodeDerivationRequest = Annotated[
    CloneNodeCreateRequest
    | SliceNodeCreateRequest
    | FilterNodeCreateRequest
    | ReplaceNodeCreateRequest
    | ConcatNodeCreateRequest
    | JoinNodeCreateRequest
    | SegmentNodeCreateRequest
    | GroupSummaryNodeCreateRequest
    | DeduplicateNodeCreateRequest,
    Field(discriminator="kind"),
]


class CastNodeEditRequest(CastDerivation):
    """Cast one column on the target Data Block.

    With ``output_column`` the converted values go into a new column right of
    the source, which stays as it is, so values that do not convert can still
    be read and fixed (Chao, 25 Nov 2026). Like every Data Block Edit it adds
    a column and never changes rows (ADR 0031).
    """

    output_column: str | None = Field(default=None, min_length=1, max_length=200)


class RenameColumnNodeEditRequest(_StrictRequest):
    """Rename one column on the target Data Block."""

    kind: Literal["rename_column"] = "rename_column"
    column: str = Field(min_length=1, max_length=200)
    new_name: str = Field(min_length=1, max_length=200)


class DeleteColumnNodeEditRequest(_StrictRequest):
    """Delete one column from the target Data Block."""

    kind: Literal["delete_column"] = "delete_column"
    column: str = Field(min_length=1, max_length=200)


class DeleteColumnsNodeEditRequest(_StrictRequest):
    """Delete several columns in one edit, so one Undo restores them (issue 141)."""

    kind: Literal["delete_columns"] = "delete_columns"
    columns: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(
        min_length=1, max_length=10_000
    )

    @model_validator(mode="after")
    def validate_unique(self) -> DeleteColumnsNodeEditRequest:
        if len(set(self.columns)) != len(self.columns):
            raise ValueError("Columns to delete must be unique")
        return self


class DuplicateColumnNodeEditRequest(_StrictRequest):
    """Copy one column; the copy sits right of it (issue 143).

    It is named ``output_column`` when given, otherwise like a copied file:
    ``<name> copy``, then ``<name> copy 2`` (issue 566 follow-up).
    """

    kind: Literal["duplicate_column"] = "duplicate_column"
    column: str = Field(min_length=1, max_length=200)
    output_column: str | None = Field(default=None, min_length=1, max_length=200)


CleanTextOperation = Literal[
    "trim",
    "collapse_whitespace",
    "lowercase",
    "uppercase",
    "title_case",
    "remove_punctuation",
    "remove_digits",
    "remove_urls",
    "remove_html_tags",
    "remove_xml_tags",
]


class CleanTextNodeEditRequest(_StrictRequest):
    """Clean one text column in place, or into a new column right of it."""

    kind: Literal["clean_text"] = "clean_text"
    column: str = Field(min_length=1, max_length=200)
    operation: CleanTextOperation
    output_column: str | None = Field(default=None, min_length=1, max_length=200)


class SplitColumnNodeEditRequest(_StrictRequest):
    """Split one text column on any of several delimiters into ``parts`` columns.

    The new columns (``<name>_1`` ... ``<name>_n``) sit right of the source.
    Splitting from the ``left`` leaves any remainder in the last column; from
    the ``right``, in the first (like Python ``split`` and ``rsplit``). The
    remainder keeps its original delimiters, and missing parts are empty
    (null). Delimiters are plain text (issue 146).
    """

    kind: Literal["split_column"] = "split_column"
    column: str = Field(min_length=1, max_length=200)
    delimiters: list[Annotated[str, Field(min_length=1, max_length=100)]] = Field(
        min_length=1, max_length=20
    )
    direction: Literal["left", "right"] = "left"
    parts: int = Field(ge=2, le=50)

    @model_validator(mode="after")
    def validate_delimiters(self) -> SplitColumnNodeEditRequest:
        if len(set(self.delimiters)) != len(self.delimiters):
            raise ValueError("Delimiters must be unique")
        return self


CountMeasure = Literal["words", "characters", "characters_no_spaces", "matches"]


class CountNodeEditRequest(_StrictRequest):
    """Count words, characters, or matches in a text column (issue 147).

    The count goes into a new column right of the source. Words are runs of
    non-whitespace, as word processors count them. ``matches`` counts
    ``pattern`` as plain text unless ``regex`` is set.
    """

    kind: Literal["count"] = "count"
    column: str = Field(min_length=1, max_length=200)
    measure: CountMeasure
    pattern: str | None = Field(default=None, min_length=1, max_length=1_000)
    regex: bool = False
    output_column: str = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def validate_pattern(self) -> CountNodeEditRequest:
        if self.measure == "matches" and not self.pattern:
            raise ValueError("Counting matches needs a pattern")
        return self


# Map values lists at most this many values: the most common (issue 368).
MAP_VALUES_LIMIT = 500


class MapValueEntry(_StrictRequest):
    """One listed value and its new value; an empty ``to`` gives an empty cell."""

    value: str = Field(max_length=10_000)
    to: str = Field(max_length=1_000)


class MapValuesNodeEditRequest(_StrictRequest):
    """Map each value of a column to a typed value in a new column (issue 368).

    ``value`` is the value as the category tools show it (numbers and dates as
    text). Every listed value is sent, so a blank input means an empty cell.
    ``empty_to`` is the new value for empty cells of the source. Values not
    listed become empty, or keep their value with ``unlisted="keep"``.
    """

    kind: Literal["map_values"] = "map_values"
    column: str = Field(min_length=1, max_length=200)
    output_column: str = Field(min_length=1, max_length=200)
    mapping: list[MapValueEntry] = Field(max_length=MAP_VALUES_LIMIT)
    empty_to: str = Field(default="", max_length=1_000)
    unlisted: Literal["empty", "keep"] = "empty"

    @model_validator(mode="after")
    def validate_unique_values(self) -> MapValuesNodeEditRequest:
        values = [entry.value for entry in self.mapping]
        if len(values) != len(set(values)):
            raise ValueError("Each value can be mapped only once")
        return self


class CombineTextPart(_StrictRequest):
    """Literal text inside a Combine columns template."""

    kind: Literal["text"] = "text"
    text: str = Field(min_length=1, max_length=1_000)


class CombineColumnPart(_StrictRequest):
    """A column reference inside a Combine columns template."""

    kind: Literal["column"] = "column"
    column: str = Field(min_length=1, max_length=200)


CombinePart = Annotated[
    CombineTextPart | CombineColumnPart, Field(discriminator="kind")
]


class CombineColumnsNodeEditRequest(_StrictRequest):
    """Build a new text column from a template of columns and text (issue 143).

    Columns of any type are converted to text. ``empty_values`` decides what a
    missing value does: ``blank`` treats it as empty text, ``empty_result``
    leaves the whole combined value empty (null). A template of text only
    gives every row the same fixed value (issue 273).
    """

    kind: Literal["combine_columns"] = "combine_columns"
    parts: list[CombinePart] = Field(min_length=1, max_length=200)
    output_column: str = Field(min_length=1, max_length=200)
    empty_values: Literal["blank", "empty_result"] = "blank"


class ReplaceNodeEditRequest(ReplaceDerivation):
    """Replace or extract text on the target Data Block."""


class ExpressionNodeEditRequest(ExpressionDerivation):
    """Add or change columns on the target Data Block with a typed expression.

    Data Block Edits never change the number or order of rows, so in-place
    expressions are limited to ``with_columns``. Filtering, sorting, selecting
    and grouping create a derived Data Block instead.
    """

    context: Literal["with_columns"]


# Exact column names: whitespace around a name is part of it (issue 108).
NonEmptyColumnName = Annotated[
    str,
    StringConstraints(min_length=1, max_length=200),
]
# A notes column is named after its annotation column, so it can be longer.
NoteColumnName = Annotated[
    str,
    StringConstraints(min_length=1, max_length=200 + len(MODEL_NOTE_COLUMN_SUFFIX)),
]


class SetCellNodeEditRequest(_StrictRequest):
    """Replace one text or category cell at an absolute Data Block row index.

    ``category_order`` matters only when the value is new to a category
    column: it is the Annotation Codebook's codes in their order, and the
    column's values take their places from it (``annotation_category_order``).

    ``clear_column`` names a text column whose cell in the same row is emptied
    when the value changes: the AI explanation of a label changed by hand, which
    no longer belongs to it (issue 430). Ignored when the Data Block has no
    text column of that name.
    """

    kind: Literal["set_cell"] = "set_cell"
    column: NonEmptyColumnName
    row_index: int = Field(ge=0)
    value: str | None = None
    # Not capped at a Codebook's 200 codes: Manual Annotation accepts any
    # Data Block as its Codebook.
    category_order: list[str] | None = Field(default=None, max_length=10_000)
    clear_column: NoteColumnName | None = None


class AddCategoryColumnNodeEditRequest(_StrictRequest):
    """Add one empty category column: a new annotation or correction column.

    The column starts with no values in its order; ``set_cell`` and Annotation
    Run All add them as labels are written.
    """

    kind: Literal["add_category_column"] = "add_category_column"
    column: NonEmptyColumnName


class AnnotationClassRow(_StrictRequest):
    """One validated manual Annotation class-description row."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    class_name: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
    ] = Field(alias="class")
    description: str = Field(default="", max_length=2_000)


class AnnotationClassesNodeEditRequest(_StrictRequest):
    """Replace class-description rows while preserving other columns."""

    kind: Literal["annotation_classes"] = "annotation_classes"
    class_column: NonEmptyColumnName
    description_column: NonEmptyColumnName
    # Up to 200 codes, plus the optional Task context (issue 408) and scale rows.
    rows: list[AnnotationClassRow] = Field(
        default_factory=list, max_length=200 + len(RESERVED_CODEBOOK_CODES)
    )

    @model_validator(mode="after")
    def validate_columns_and_rows(self) -> AnnotationClassesNodeEditRequest:
        if self.class_column == self.description_column:
            raise ValueError("Class and description columns must be different")
        normalized = [row.class_name.casefold() for row in self.rows]
        if len(normalized) != len(set(normalized)):
            raise ValueError("Annotation class names must be unique")
        if sum(name not in RESERVED_CODEBOOK_CODES for name in normalized) > 200:
            raise ValueError("A codebook can have at most 200 codes")
        return self


NodeEditRequest = Annotated[
    CastNodeEditRequest
    | RenameColumnNodeEditRequest
    | DeleteColumnNodeEditRequest
    | DeleteColumnsNodeEditRequest
    | DuplicateColumnNodeEditRequest
    | CleanTextNodeEditRequest
    | SplitColumnNodeEditRequest
    | CountNodeEditRequest
    | MapValuesNodeEditRequest
    | CombineColumnsNodeEditRequest
    | ReplaceNodeEditRequest
    | ExpressionNodeEditRequest
    | SetCellNodeEditRequest
    | AddCategoryColumnNodeEditRequest
    | AnnotationClassesNodeEditRequest,
    Field(discriminator="kind"),
]


class NodeUpdateRequest(_StrictRequest):
    """Partial public metadata update for one existing node."""

    name: NodeName | None = None
    document: str | None = None
    color: str | None = None
    tokenizer_model: str | None = Field(default=None, max_length=500)

    @field_validator("tokenizer_model", mode="before")
    @classmethod
    def normalize_tokenizer_model(cls, value: object) -> object:
        if not isinstance(value, str):
            return value
        return value.strip() or None

    @model_validator(mode="after")
    def validate_patch(self) -> NodeUpdateRequest:
        if not self.model_fields_set:
            raise ValueError("Node patch must contain at least one field")
        if "name" in self.model_fields_set and self.name is None:
            raise ValueError("A Data Block name is required")
        return self


class ResultDownloadRequest(_StrictRequest):
    """Download a Result selection as a file instead of adding it (issue 352).

    ``request`` is the exact Add to Project request, so the file holds the
    same table the Data Block would.
    """

    request: Annotated[
        ConcordanceMatchDataBlockCreationAnalysisRequest
        | ConcordanceDocumentDataBlockCreationAnalysisRequest
        | QuotationResultDataBlockCreationAnalysisRequest
        | SequentialDataBlockCreationAnalysisRequest,
        Field(discriminator="kind"),
    ]
    format: DataBlockExportFormat = DataBlockExportFormat.CSV


class CategoryValuesResource(BaseModel):
    """A column's values as category labels, for the conversion window (issue 318).

    ``labels`` is the default order: an ordered category's own order, text A to
    Z (numbers inside labels compare as numbers), or numbers, dates and
    true/false by value. Empty values are counted but never listed.
    """

    model_config = ConfigDict(extra="forbid")

    column: str
    kind: Literal["text", "value"]
    labels: list[str]
    counts: list[int]
    empty_count: int
    is_ordered: bool
    # Above warn_values the window asks before listing; max_values is the ceiling.
    warn_values: int
    max_values: int
    # False when only the first sample_rows rows were read (they held
    # sample_distinct values, or this is the document column): no labels yet,
    # and the window asks before reading every value with read_all.
    complete: bool
    sample_rows: int
    sample_distinct: int
    is_document: bool


class AnnotationLabelsAppliedResource(BaseModel):
    """Saved annotation labels written into their Data Block's column (issue 371)."""

    model_config = ConfigDict(extra="forbid")

    node_id: uuid.UUID
    annotation_column: str
    written_rows: int


class ColumnValueCountsResource(BaseModel):
    """A column's most common values with their row counts, for Map values (issue 368).

    ``labels`` are the values as the category tools show them, most common
    first (ties A to Z). Empty cells are counted in ``empty_count``, never
    listed. ``unlisted_values`` and ``unlisted_rows`` are what falls beyond
    ``limit``.
    """

    model_config = ConfigDict(extra="forbid")

    column: str
    labels: list[str]
    counts: list[int]
    empty_count: int
    distinct_count: int
    unlisted_values: int
    unlisted_rows: int
    limit: int


class DistinctValueColumn(BaseModel):
    """A column and how many different values it holds, not counting missing ones."""

    model_config = ConfigDict(extra="forbid")

    name: str
    distinct_values: int


class DistinctValueColumnsResource(BaseModel):
    """A Data Block's columns with at most ``max_distinct`` different values.

    The columns a tool can group by, in the Data Block's column order: numbers,
    text, true/false, categories, dates and times with 1 to ``max_distinct``
    values. An empty list means no column qualifies.
    """

    model_config = ConfigDict(extra="forbid")

    max_distinct: int
    columns: list[DistinctValueColumn]


class ColumnExamplesResource(BaseModel):
    """Each column's first non-empty value as short text (issue 354).

    ``None`` marks a column with no values: all missing, NaN or blank text.
    Keys follow the Data Block's column order.
    """

    model_config = ConfigDict(extra="forbid")

    examples: dict[str, str | None]


class TopicSegmentLengthsResource(BaseModel):
    """Token counts of the units a segmentation mode keeps whole (issue 414).

    Measured on the first non-empty documents of a text column with the
    embedding model's tokenizer, special tokens included, as Max tokens per
    segment counts them. ``unit`` is what was measured: sentences, lines, whole
    documents, or (Automatic, when nearly every document is longer than the
    model reads) paragraphs. Percentiles are nearest-rank, so at least that
    share of the units have at most that many tokens; null with no units. No
    text is returned.
    """

    model_config = ConfigDict(extra="forbid")

    column: str
    segmentation_method: TopicSegmentationMethod
    embedding_model: TopicEmbeddingModel
    token_limit: int
    sampled_documents: int
    unit: Literal["document", "paragraph", "line", "sentence"]
    units: int
    long_document_share: float | None
    p50: int | None
    p85: int | None
    p90: int | None
    p95: int | None


class CorpusOverviewResource(BaseModel):
    """Cheap statistics for one text column of a Data Block (issue 327).

    Lengths count ``unit`` (words, or characters for a corpus with few
    spaces) over the non-empty documents; they are null when every document
    is empty.
    """

    model_config = ConfigDict(extra="forbid")

    column: str
    documents: int
    empty_documents: int
    duplicate_documents: int
    unit: Literal["words", "characters"]
    total: int
    minimum: int | None
    median: float | None
    mean: float | None
    maximum: int | None


class DatetimeFormatExample(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: str
    result: str


class DatetimeFormatCandidate(BaseModel):
    """One way the column's values could be written (issue 322)."""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["format", "unix", "excel"]
    format: str | None
    epoch_unit: Literal["s", "ms", "us", "ns"] | None
    parsed: int
    sample_size: int
    examples: list[DatetimeFormatExample]
    # The format uses a two-digit year (%y): the user picks the century.
    two_digit_year: bool
    # Day first and month first both read every value: offer this swap.
    swap_format: str | None
    # Found inside longer text (a file name, say); the rest is ignored.
    in_text: bool = False


class DatetimeFormatsResource(BaseModel):
    """Formats that read a column's first values, best first (issue 322)."""

    model_config = ConfigDict(extra="forbid")

    column: str
    sample_size: int
    sample_value: str | None
    # The sample value split into parts for the format builder.
    sample_parts: list[str]
    candidates: list[DatetimeFormatCandidate]


class ConversionSample(BaseModel):
    model_config = ConfigDict(extra="forbid")

    row: int
    value: str | None
    result: str | None


class ConversionFailedValue(BaseModel):
    """One distinct value that does not convert, and how many rows hold it."""

    model_config = ConfigDict(extra="forbid")

    value: str
    count: int
    # The 1-based row of its first occurrence.
    first_row: int
    # The value is longer than shown, so it cannot be matched exactly.
    shortened: bool = False


class ConversionCheckResource(BaseModel):
    """A conversion tried on the whole column without changing it (issue 322)."""

    model_config = ConfigDict(extra="forbid")

    total_rows: int
    non_empty: int
    converted: int
    failed: int
    samples: list[ConversionSample]
    # The distinct values that do not convert, most frequent first, up to a
    # limit; ``failed_distinct`` counts all of them.
    failed_values: list[ConversionFailedValue]
    failed_distinct: int
