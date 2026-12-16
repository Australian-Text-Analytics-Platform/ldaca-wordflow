"""Strict Workspace-owned Analysis requests and lifecycle records."""

from __future__ import annotations

import math
import uuid
from datetime import datetime
from enum import StrEnum
from typing import Annotated, Literal

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    SecretStr,
    StringConstraints,
    field_validator,
    model_validator,
)

from ...shared.json_data import JsonData
from ..annotation import (
    RESERVED_CODEBOOK_CODES,
    TASK_CONTEXT_CODE,
    TASK_CONTEXT_MAX_CHARS,
    AnnotationClass,
    AnnotationExampleSamplingMethod,
    AnnotationNotesMode,
    AnnotationProviderSnapshot,
)
from ..background import BackgroundState, Failure, Progress
from .tab import AnalysisKind


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


NonEmptyText = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1),
]

# Column names are exact identifiers: a CSV header such as "ID, text" names a
# column " text", so column fields must not strip whitespace (issue 108).
ColumnName = Annotated[str, StringConstraints(min_length=1)]


AnalysisState = BackgroundState


class AnalysisExecutionScope(StrEnum):
    PREVIEW = "preview"
    RUN_ALL = "run_all"
    SUPPORTING = "supporting"


class ValidAnalysisIntegrity(_StrictModel):
    status: Literal["valid"] = "valid"


class InvalidAnalysisIntegrity(_StrictModel):
    status: Literal["invalid"] = "invalid"
    code: Literal["analysis_input_missing"] = "analysis_input_missing"
    missing_input_ids: list[uuid.UUID]

    @model_validator(mode="after")
    def require_distinct_missing_inputs(self) -> InvalidAnalysisIntegrity:
        if not self.missing_input_ids or len(self.missing_input_ids) != len(
            set(self.missing_input_ids)
        ):
            raise ValueError("Missing Analysis inputs must be distinct")
        return self


AnalysisIntegrity = Annotated[
    ValidAnalysisIntegrity | InvalidAnalysisIntegrity,
    Field(discriminator="status"),
]


class QuotationEngineType(StrEnum):
    LOCAL = "local"
    REMOTE = "remote"


class LocalQuotationEngineSelection(_StrictModel):
    type: Literal[QuotationEngineType.LOCAL]


class RemoteQuotationEngineSelection(_StrictModel):
    type: Literal[QuotationEngineType.REMOTE]
    engine_id: NonEmptyText = Field(max_length=64)


type QuotationEngineSelection = Annotated[
    LocalQuotationEngineSelection | RemoteQuotationEngineSelection,
    Field(discriminator="type"),
]


def _validate_node_columns(
    node_ids: list[uuid.UUID],
    node_columns: dict[uuid.UUID, str],
) -> None:
    if len(node_ids) != len(set(node_ids)):
        raise ValueError("Data Block IDs must be distinct")
    if set(node_columns) != set(node_ids):
        raise ValueError("Data Block columns must exactly match the requested IDs")
    if any(not column.strip() for column in node_columns.values()):
        raise ValueError("Every Data Block requires a non-empty source column")


class TokenFrequencyAnalysisRequest(_StrictModel):
    kind: Literal["token_frequency"] = "token_frequency"
    node_ids: list[uuid.UUID] = Field(min_length=1, max_length=2)
    node_columns: dict[uuid.UUID, ColumnName]
    token_limit: int = Field(default=40, ge=1, le=5000)
    node_tokenizer_models: dict[uuid.UUID, NonEmptyText]

    @model_validator(mode="after")
    def validate_nodes(self) -> TokenFrequencyAnalysisRequest:
        _validate_node_columns(self.node_ids, self.node_columns)
        if set(self.node_tokenizer_models) != set(self.node_ids):
            raise ValueError("Tokenizer models must exactly match requested inputs")
        return self


class TopicSegmentationMethod(StrEnum):
    AUTOMATIC = "automatic"
    LINE = "line"
    SENTENCE = "sentence"


class TopicUngroupedPassages(StrEnum):
    """What happens to passages the grouping leaves out (2026-11).

    Grouping by density leaves a passage Ungrouped when it sits in a sparse
    area as a Topic separates from its neighbours: often more than half of
    the passages, most of them between or beside Topics. KEEP leaves them.
    FIT gives each one the Topic whose centre it is most similar to, when it
    is at least as similar as that Topic's own least similar passage, so no
    Topic becomes looser than it was. NEAREST gives every one its most
    similar Topic. Topics are found before any passage joins, so neither adds
    a Topic nor allows a smaller one.
    """

    KEEP = "keep"
    FIT = "fit"
    NEAREST = "nearest"


class TopicEmbeddingModel(StrEnum):
    """The sentence models Topic Modelling offers (issue 413)."""

    ENGLISH = "sentence-transformers/all-MiniLM-L6-v2"
    MULTILINGUAL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"


# Tokens each model reads per segment; a longer segment would be cut off.
TOPIC_EMBEDDING_MODEL_TOKEN_LIMITS: dict[TopicEmbeddingModel, int] = {
    TopicEmbeddingModel.ENGLISH: 256,
    TopicEmbeddingModel.MULTILINGUAL: 128,
}


class TopicModelingAnalysisRequest(_StrictModel):
    kind: Literal["topic_modeling"] = "topic_modeling"
    node_ids: list[uuid.UUID] = Field(min_length=1, max_length=2)
    node_columns: dict[uuid.UUID, ColumnName]
    min_cluster_size: int = Field(default=10, ge=2)
    # Max topic size in Topic Segments. None means Auto: the native pipeline caps
    # a topic only when one holds more than half of all segments.
    max_cluster_size: int | None = Field(default=None, ge=3)
    random_seed: int = 0
    sample_fractions: list[float | None] | None = None
    segmentation_method: TopicSegmentationMethod = TopicSegmentationMethod.AUTOMATIC
    # Max tokens per passage. None means Auto: the run measures every text it
    # reads and takes the smallest offered size that keeps 9 in 10 units whole
    # (Chao, 2026-11-11), recorded in the Result. Left out of saved Projects
    # when Auto, so they stay readable by releases that require a number.
    max_segment_tokens: int | None = Field(
        default=None, ge=32, le=256, exclude_if=lambda value: value is None
    )
    # Left out of saved Projects when English, so they stay readable by 0.7.15,
    # which refuses keys it does not know; a record without it means English.
    embedding_model: TopicEmbeddingModel = Field(
        default=TopicEmbeddingModel.ENGLISH,
        exclude_if=lambda value: value == TopicEmbeddingModel.ENGLISH,
    )
    # Embed on this remote embedding endpoint (a server's or one added in
    # Settings) instead of this computer; None embeds locally as before. Left
    # out of saved Projects when None, for the same reason.
    embedding_endpoint_id: uuid.UUID | None = Field(
        default=None, exclude_if=lambda value: value is None
    )
    # Topic sampling (#330): cluster this many segments, picked with the run's
    # seed, and give every other segment its nearest sampled segment's topic.
    # None clusters every segment. Clustering time grows with the square of the
    # segment count; a smaller sample misses smaller topics.
    cluster_sample_size: int | None = Field(default=None, ge=1_000)
    # Left out of saved Projects when KEEP, so earlier releases can read them.
    ungrouped_passages: TopicUngroupedPassages = Field(
        default=TopicUngroupedPassages.KEEP,
        exclude_if=lambda value: value == TopicUngroupedPassages.KEEP,
    )

    @model_validator(mode="after")
    def validate_nodes_and_sampling(self) -> TopicModelingAnalysisRequest:
        _validate_node_columns(self.node_ids, self.node_columns)
        if (
            self.max_cluster_size is not None
            and self.max_cluster_size <= self.min_cluster_size
        ):
            raise ValueError("Max topic size must be larger than Min topic size")
        token_limit = TOPIC_EMBEDDING_MODEL_TOKEN_LIMITS[self.embedding_model]
        if self.max_segment_tokens is not None and self.max_segment_tokens > token_limit:
            raise ValueError(
                f"Max tokens per passage must be at most {token_limit} "
                "for this embedding model"
            )
        if self.sample_fractions is not None:
            if len(self.sample_fractions) != len(self.node_ids):
                raise ValueError("Sample fractions must align with Data Block IDs")
            if any(
                fraction is not None
                and (not math.isfinite(fraction) or not 0 < fraction <= 1)
                for fraction in self.sample_fractions
            ):
                raise ValueError("Sample fractions must be finite and in (0, 1]")
        return self


class ConcordanceAnalysisRequest(_StrictModel):
    kind: Literal["concordance"] = "concordance"
    node_ids: list[uuid.UUID] = Field(min_length=1, max_length=2)
    node_columns: dict[uuid.UUID, ColumnName]
    search_word: NonEmptyText
    num_left_tokens: int = Field(default=10, ge=0, le=1000)
    num_right_tokens: int = Field(default=10, ge=0, le=1000)
    regex: bool = False
    whole_word: bool = False
    case_sensitive: bool = False
    ignore_punctuation: bool = False
    search_mode: Literal["regex", "tokens"] = "regex"
    node_tokenizer_models: dict[uuid.UUID, NonEmptyText] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_nodes(self) -> ConcordanceAnalysisRequest:
        _validate_node_columns(self.node_ids, self.node_columns)
        tokenizer_ids = set(self.node_tokenizer_models)
        requested_ids = set(self.node_ids)
        if tokenizer_ids - requested_ids:
            raise ValueError("Tokenizer models may reference only requested inputs")
        if self.search_mode == "tokens" and tokenizer_ids != requested_ids:
            raise ValueError(
                "Tokens mode tokenizer models must exactly match requested inputs"
            )
        if self.search_mode == "tokens":
            # Tokenised text is lowercased (except case-free scripts), so a
            # case-sensitive Tokens search could only miss capitalised forms.
            # Tokens mode is always case-insensitive (issue 272).
            self.case_sensitive = False
        return self


class QuotationAnalysisRequest(_StrictModel):
    kind: Literal["quotation"] = "quotation"
    node_id: uuid.UUID
    column: ColumnName
    engine: QuotationEngineSelection


class SequentialAnalysisRequest(_StrictModel):
    kind: Literal["sequential"] = "sequential"
    node_id: uuid.UUID
    time_column: ColumnName
    group_by_columns: list[ColumnName] = Field(default_factory=list, max_length=3)
    frequency: Literal[
        "second",
        "minute",
        "hourly",
        "daily",
        "weekly",
        "monthly",
        "quarterly",
        "yearly",
        "custom",
    ] = "monthly"
    sort_by_time: bool = True
    # "category": one X position per category value, in its order (issue 318).
    # "elapsed": elapsed time binned by seconds, minutes or hours (issue 324).
    column_type: Literal["datetime", "numeric", "category", "elapsed"] = "datetime"
    numeric_origin: float | None = Field(default=None, allow_inf_nan=False)
    numeric_interval: float | None = Field(default=None, allow_inf_nan=False)
    custom_interval_value: int | None = Field(default=None, ge=1)
    custom_interval_unit: (
        Literal["seconds", "minutes", "hours", "days", "weeks"] | None
    ) = None
    # Normalisation against a reference Data Block, usually the corpus the
    # analysed Data Block was made from: its rows per period and group, and
    # the words of ``reference_text_column`` counted with
    # ``reference_tokenizer_model``, give rates such as per million words.
    reference_node_id: uuid.UUID | None = None
    reference_text_column: ColumnName | None = Field(default=None, max_length=500)
    reference_tokenizer_model: ColumnName | None = Field(default=None, max_length=500)

    @field_validator("group_by_columns")
    @classmethod
    def validate_unique_group_by(cls, columns: list[str]) -> list[str]:
        # A repeated column makes Polars fail with DuplicateError (issue 212).
        if len(set(columns)) != len(columns):
            raise ValueError("choose each column only once")
        return columns

    @model_validator(mode="after")
    def validate_reference(self) -> SequentialAnalysisRequest:
        if self.reference_node_id is None:
            if self.reference_text_column is not None:
                raise ValueError("A reference text column needs a reference Data Block")
            if self.reference_tokenizer_model is not None:
                raise ValueError("A reference tokeniser needs a reference Data Block")
            return self
        if self.reference_node_id == self.node_id:
            raise ValueError(
                "The reference must be a different Data Block, usually the one "
                "this Data Block was made from"
            )
        if self.reference_text_column is None and self.reference_tokenizer_model:
            raise ValueError("A reference tokeniser needs a reference text column")
        if self.reference_text_column is not None and not self.reference_tokenizer_model:
            raise ValueError("Choose a tokeniser to count the reference's words")
        return self

    @model_validator(mode="after")
    def validate_interval(self) -> SequentialAnalysisRequest:
        if self.column_type == "numeric" and (
            self.numeric_interval is None or self.numeric_interval <= 0
        ):
            raise ValueError("Numeric input requires a positive numeric_interval")
        if (
            self.column_type == "datetime"
            and self.frequency == "custom"
            and (
                self.custom_interval_value is None or self.custom_interval_unit is None
            )
        ):
            raise ValueError("Custom datetime frequency requires a value and unit")
        if self.column_type == "elapsed":
            if self.frequency not in {"second", "minute", "hourly", "custom"}:
                raise ValueError("Elapsed time bins by seconds, minutes or hours")
            if self.frequency == "custom" and (
                self.custom_interval_value is None
                or self.custom_interval_unit not in {"seconds", "minutes", "hours"}
            ):
                raise ValueError(
                    "A custom elapsed-time step needs a number of seconds, "
                    "minutes or hours"
                )
        return self


class _AnnotationInferenceFields(AnnotationProviderSnapshot):
    kind: Literal["annotation"] = "annotation"
    node_id: uuid.UUID
    text_column: ColumnName = Field(max_length=500)
    annotation_column: ColumnName = Field(max_length=500)
    correction_column: ColumnName | None = Field(default=None, max_length=500)
    class_node_id: uuid.UUID
    class_column: ColumnName = Field(max_length=500)
    description_column: ColumnName = Field(max_length=500)
    example_node_id: uuid.UUID | None = None
    example_text_column: ColumnName | None = Field(default=None, max_length=500)
    example_annotation_column: ColumnName | None = Field(default=None, max_length=500)
    max_examples_per_class: int = Field(default=10, ge=1)
    example_sampling_method: AnnotationExampleSamplingMethod = "random"
    example_random_seed: int = Field(default=0, ge=0)
    classes: list[AnnotationClass] = Field(min_length=1, max_length=200)
    model: NonEmptyText = Field(max_length=500)
    instruction: NonEmptyText = Field(max_length=20_000)
    # The codebook's optional Task context (issue 408), added to the prompt
    # after the instruction. Left out of stored records when empty, so 0.7.14
    # and earlier still read Projects that don't use it.
    task_context: str = Field(
        default="",
        max_length=TASK_CONTEXT_MAX_CHARS,
        exclude_if=lambda value: value == "",
    )
    # The codebook is an ordered scale (its __scale__ row): the classes are
    # levels, lowest first. Left out of stored records when false, like
    # task_context, so earlier versions still read Projects that don't use it.
    scale: bool = Field(default=False, exclude_if=lambda value: value is False)
    # On a scale, the classes that are not levels (codebook rows below the
    # __scale__ row), such as Not applicable. Left out when empty.
    outside_scale: list[NonEmptyText] = Field(
        default_factory=list, max_length=200, exclude_if=lambda value: not value
    )
    temperature: float = Field(default=0.0, ge=0.0, le=2.0, allow_inf_nan=False)
    max_retries_per_batch: int = Field(default=2, ge=0, le=10)
    reasoning_enabled: bool = False
    reasoning_effort: Literal["low", "medium", "high"] = "medium"
    # AI explanation (issues 430, 585): ask the model for a short note with
    # each label another coder could have chosen differently ("unclear"), or
    # with every label ("all"). Left out of stored records when not asked
    # for, like task_context, so earlier versions still read Projects that
    # don't use it.
    notes: AnnotationNotesMode | None = Field(
        default=None, exclude_if=lambda value: value is None
    )

    @field_validator("notes", mode="before")
    @classmethod
    def _notes_from_a_switch(cls, value: object) -> object:
        # Before the three choices this was a switch: on meant unclear labels.
        if value is True:
            return "unclear"
        return None if value is False else value

    @model_validator(mode="after")
    def validate_annotation_fields(self) -> _AnnotationInferenceFields:
        normalized = [item.name.casefold() for item in self.classes]
        if len(normalized) != len(set(normalized)):
            raise ValueError("Annotation class names must be unique")
        for reserved in RESERVED_CODEBOOK_CODES.intersection(normalized):
            purpose = "the Task context" if reserved == TASK_CONTEXT_CODE else "the scale setting"
            raise ValueError(f"{reserved} is reserved for {purpose}")
        if self.outside_scale:
            if not self.scale:
                raise ValueError("Codes outside the scale need an ordered-scale codebook")
            names = {item.name for item in self.classes}
            if not set(self.outside_scale) <= names:
                raise ValueError("Codes outside the scale must be classes")
            if len(set(self.outside_scale)) >= len(names):
                raise ValueError("An ordered scale needs at least one level")
        if self.correction_column in {self.text_column, self.annotation_column}:
            raise ValueError(
                "Annotation correction column must differ from text and annotation columns"
            )
        example_fields = (
            self.example_node_id,
            self.example_text_column,
            self.example_annotation_column,
        )
        if any(value is not None for value in example_fields) and any(
            value is None for value in example_fields
        ):
            raise ValueError("Example Data Block fields must be provided together")
        return self


class AnnotationAnalysisRequest(_AnnotationInferenceFields):
    """Secret-free immutable Annotation request stored in a Workspace."""


class AnnotationAnalysisSubmission(_AnnotationInferenceFields):
    """Annotation creation command with an optional request-only credential."""

    api_key: SecretStr | None = Field(
        default=None,
        min_length=1,
        max_length=4_000,
        json_schema_extra={"writeOnly": True},
    )

    def persisted_request(self) -> AnnotationAnalysisRequest:
        return AnnotationAnalysisRequest.model_validate(
            self.model_dump(exclude={"api_key"})
        )


PreviewAnalysisRequest = Annotated[
    TokenFrequencyAnalysisRequest
    | TopicModelingAnalysisRequest
    | ConcordanceAnalysisRequest
    | QuotationAnalysisRequest
    | SequentialAnalysisRequest
    | AnnotationAnalysisRequest,
    Field(discriminator="kind"),
]

PreviewAnalysisSubmission = Annotated[
    TokenFrequencyAnalysisRequest
    | TopicModelingAnalysisRequest
    | ConcordanceAnalysisRequest
    | QuotationAnalysisRequest
    | SequentialAnalysisRequest
    | AnnotationAnalysisSubmission,
    Field(discriminator="kind"),
]


class ConcordanceRunAllAnalysisRequest(_StrictModel):
    kind: Literal["concordance_run_all"] = "concordance_run_all"
    source: ConcordanceAnalysisRequest


class QuotationRunAllAnalysisRequest(_StrictModel):
    kind: Literal["quotation_run_all"] = "quotation_run_all"
    source: QuotationAnalysisRequest


class DataBlockCreationSource(_StrictModel):
    """One immutable selection for publishing a successful Analysis Result."""

    source_node_id: uuid.UUID
    selected_columns: list[ColumnName] = Field(min_length=1)
    new_node_name: NonEmptyText = Field(max_length=500)

    @model_validator(mode="after")
    def validate_columns(self) -> DataBlockCreationSource:
        if len(self.selected_columns) != len(set(self.selected_columns)):
            raise ValueError("Data Block Creation columns must be unique")
        return self


class SortedDataBlockCreationSource(DataBlockCreationSource):
    """A selection from a sortable Result table, written in the table's order.

    ``sort_by``/``descending`` repeat the table's sort when Add to Project was
    clicked; ``None`` means Data Block order. What you see is what you get
    (issue 275).
    """

    sort_by: ColumnName | None = Field(default=None, max_length=500)
    descending: bool = False


class SequentialDataBlockCreationSource(DataBlockCreationSource):
    """One immutable Trends filter and source-column selection."""

    selected_period_indices: list[int] | None = Field(default=None, min_length=1)
    excluded_group_indices: list[int] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_filter(self) -> SequentialDataBlockCreationSource:
        if self.selected_period_indices is not None:
            if len(self.selected_period_indices) != len(
                set(self.selected_period_indices)
            ):
                raise ValueError("Selected Trends periods must be unique")
            if any(index < 0 for index in self.selected_period_indices):
                raise ValueError("Selected Trends period is out of range")
        if len(self.excluded_group_indices) != len(set(self.excluded_group_indices)):
            raise ValueError("Excluded Trends groups must be unique")
        if any(index < 0 for index in self.excluded_group_indices):
            raise ValueError("Excluded Trends group is out of range")
        return self


class ConcordanceDocumentDataBlockCreationSource(_StrictModel):
    """One source and exact Review filter for document-wise Data Block Creation."""

    source_node_id: uuid.UUID
    selected_metadata_columns: list[ColumnName] = Field(default_factory=list)
    new_node_name: NonEmptyText = Field(max_length=500)
    excluded_matched_texts: list[NonEmptyText] = Field(default_factory=list)
    bin_count: Literal[4, 5, 10, 20, 25, 50, 100] | None = None
    selected_bins: list[int] | None = Field(default=None, min_length=1, max_length=100)

    @model_validator(mode="after")
    def validate_filter(self) -> ConcordanceDocumentDataBlockCreationSource:
        if len(self.selected_metadata_columns) != len(
            set(self.selected_metadata_columns)
        ):
            raise ValueError(
                "Document Data Block Creation metadata columns must be unique"
            )
        if len(self.excluded_matched_texts) != len(set(self.excluded_matched_texts)):
            raise ValueError("Excluded Concordance terms must be unique")
        if (self.bin_count is None) != (self.selected_bins is None):
            raise ValueError("Selected bins and bin count must be provided together")
        if self.selected_bins is not None:
            if len(self.selected_bins) != len(set(self.selected_bins)):
                raise ValueError("Selected Concordance bins must be unique")
            assert self.bin_count is not None
            if any(
                index < 0 or index >= self.bin_count for index in self.selected_bins
            ):
                raise ValueError("Selected Concordance bin is out of range")
        return self


class ConcordanceMatchDataBlockCreationAnalysisRequest(_StrictModel):
    kind: Literal["concordance_match_data_block_creation"] = (
        "concordance_match_data_block_creation"
    )
    sources: list[SortedDataBlockCreationSource] = Field(min_length=1, max_length=2)

    @model_validator(mode="after")
    def validate_sources(self) -> ConcordanceMatchDataBlockCreationAnalysisRequest:
        source_ids = [source.source_node_id for source in self.sources]
        if len(source_ids) != len(set(source_ids)):
            raise ValueError("Data Block Creation source IDs must be unique")
        return self


class ConcordanceDocumentDataBlockCreationAnalysisRequest(_StrictModel):
    kind: Literal["concordance_document_data_block_creation"] = (
        "concordance_document_data_block_creation"
    )
    sources: list[ConcordanceDocumentDataBlockCreationSource] = Field(
        min_length=1, max_length=2
    )

    @model_validator(mode="after")
    def validate_sources(self) -> ConcordanceDocumentDataBlockCreationAnalysisRequest:
        source_ids = [source.source_node_id for source in self.sources]
        if len(source_ids) != len(set(source_ids)):
            raise ValueError("Document Data Block Creation source IDs must be unique")
        return self


class QuotationResultDataBlockCreationAnalysisRequest(_StrictModel):
    kind: Literal["quotation_result_data_block_creation"] = (
        "quotation_result_data_block_creation"
    )
    source: SortedDataBlockCreationSource


class SequentialDataBlockCreationAnalysisRequest(_StrictModel):
    kind: Literal["sequential_data_block_creation"] = "sequential_data_block_creation"
    source: SequentialDataBlockCreationSource


MAX_ANNOTATION_CONCURRENCY = 32


class AnnotationRunAllAnalysisRequest(_StrictModel):
    kind: Literal["annotation_run_all"] = "annotation_run_all"
    source: AnnotationAnalysisRequest
    batch_size: int = Field(default=20, ge=1, le=100)
    processing_mode: Literal["reprocess_all", "fill_missing"] = "reprocess_all"
    # Requests open at once; None uses the provider's default (2 for Custom
    # providers, 10 otherwise). Left out when None so older versions read it.
    max_concurrency: int | None = Field(
        default=None, ge=1, le=MAX_ANNOTATION_CONCURRENCY, exclude_if=lambda value: value is None
    )


class AnnotationRunAllSubmission(_StrictModel):
    kind: Literal["annotation_run_all"] = "annotation_run_all"
    source: AnnotationAnalysisRequest
    batch_size: int = Field(default=20, ge=1, le=100)
    processing_mode: Literal["reprocess_all", "fill_missing"] = "reprocess_all"
    max_concurrency: int | None = Field(default=None, ge=1, le=MAX_ANNOTATION_CONCURRENCY)
    api_key: SecretStr | None = Field(
        default=None,
        min_length=1,
        max_length=4_000,
        json_schema_extra={"writeOnly": True},
    )

    def persisted_request(self) -> AnnotationRunAllAnalysisRequest:
        return AnnotationRunAllAnalysisRequest(
            source=self.source,
            batch_size=self.batch_size,
            processing_mode=self.processing_mode,
            max_concurrency=self.max_concurrency,
        )


class TopicMeaningOverride(_StrictModel):
    topic_id: int
    words: list[NonEmptyText]


class TopicNameOverride(_StrictModel):
    """A name given to a Topic at this Topic count (issue 366)."""

    topic_id: int = Field(ge=0)
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class TopicModelingDataBlockCreationAnalysisRequest(_StrictModel):
    kind: Literal["topic_modeling_data_block_creation"] = (
        "topic_modeling_data_block_creation"
    )
    node_ids: list[uuid.UUID] = Field(min_length=1, max_length=2)
    selected_columns: dict[uuid.UUID, list[ColumnName]]
    new_node_names: dict[uuid.UUID, NonEmptyText]
    topic_ids: list[int] | None = None
    cluster_count: int = Field(ge=0)
    top_n_topics: int = Field(ge=0)
    topic_meanings_override: list[TopicMeaningOverride] = Field(default_factory=list)
    # Left out when empty, so 0.7.11 can still read the record (issue 366).
    topic_names_override: list[TopicNameOverride] = Field(
        default_factory=list, exclude_if=lambda value: not value
    )
    # "documents": one row per source document with its Topic Coverage.
    # "topics": one row per (document, Topic) holding only that Topic's segments.
    row_unit: Literal["documents", "topics"] = "documents"

    @model_validator(mode="after")
    def validate_sources_and_topics(
        self,
    ) -> TopicModelingDataBlockCreationAnalysisRequest:
        if len(self.node_ids) != len(set(self.node_ids)):
            raise ValueError(
                "Topic Modeling Data Block Creation Data Block IDs must be unique"
            )
        expected = set(self.node_ids)
        if (
            set(self.selected_columns) != expected
            or set(self.new_node_names) != expected
        ):
            raise ValueError(
                "Topic Modeling Data Block Creation source fields must align"
            )
        if any(len(name) > 475 for name in self.new_node_names.values()):
            raise ValueError(
                "Topic Modeling Data Block Creation Data Block names are too long"
            )
        if self.topic_ids is not None and len(self.topic_ids) != len(
            set(self.topic_ids)
        ):
            raise ValueError("Selected Topic IDs must be unique")
        # -1 is Ungrouped (issue 362).
        if self.topic_ids is not None and any(
            topic_id < -1 or topic_id >= self.cluster_count
            for topic_id in self.topic_ids
        ):
            raise ValueError("Selected Topic IDs must fit the selected cluster count")
        minimum_top_n = 0 if self.cluster_count == 0 else 1
        if not minimum_top_n <= self.top_n_topics <= self.cluster_count:
            raise ValueError("Top topics per row must fit the selected cluster count")
        override_ids = [item.topic_id for item in self.topic_meanings_override]
        if len(override_ids) != len(set(override_ids)):
            raise ValueError("Topic meaning overrides must be unique")
        if any(
            topic_id < 0 or topic_id >= self.cluster_count for topic_id in override_ids
        ):
            raise ValueError(
                "Topic meaning overrides must fit the selected cluster count"
            )
        name_ids = [item.topic_id for item in self.topic_names_override]
        if len(name_ids) != len(set(name_ids)) or any(
            topic_id >= self.cluster_count for topic_id in name_ids
        ):
            raise ValueError("Topic names must be unique and fit the selected cluster count")
        return self


SupportingAnalysisRequest = Annotated[
    ConcordanceRunAllAnalysisRequest
    | QuotationRunAllAnalysisRequest
    | ConcordanceMatchDataBlockCreationAnalysisRequest
    | ConcordanceDocumentDataBlockCreationAnalysisRequest
    | QuotationResultDataBlockCreationAnalysisRequest
    | SequentialDataBlockCreationAnalysisRequest
    | AnnotationRunAllAnalysisRequest
    | TopicModelingDataBlockCreationAnalysisRequest,
    Field(discriminator="kind"),
]

AnalysisRequest = PreviewAnalysisRequest | SupportingAnalysisRequest


def analysis_kind_for_request(request: AnalysisRequest) -> AnalysisKind:
    """Return the top-level Tab kind that owns one persisted Analysis request."""

    return AnalysisKind(
        {
            "annotation_run_all": "annotation",
            "concordance_run_all": "concordance",
            "concordance_match_data_block_creation": "concordance",
            "concordance_document_data_block_creation": "concordance",
            "quotation_run_all": "quotation",
            "quotation_result_data_block_creation": "quotation",
            "sequential_data_block_creation": "sequential",
            "topic_modeling_data_block_creation": "topic_modeling",
        }.get(request.kind, request.kind)
    )

AnalysisSubmission = Annotated[
    TokenFrequencyAnalysisRequest
    | TopicModelingAnalysisRequest
    | ConcordanceAnalysisRequest
    | QuotationAnalysisRequest
    | SequentialAnalysisRequest
    | AnnotationAnalysisSubmission
    | ConcordanceRunAllAnalysisRequest
    | QuotationRunAllAnalysisRequest
    | ConcordanceMatchDataBlockCreationAnalysisRequest
    | ConcordanceDocumentDataBlockCreationAnalysisRequest
    | QuotationResultDataBlockCreationAnalysisRequest
    | SequentialDataBlockCreationAnalysisRequest
    | AnnotationRunAllSubmission
    | TopicModelingDataBlockCreationAnalysisRequest,
    Field(discriminator="kind"),
]

SupportingAnalysisSubmission = Annotated[
    ConcordanceRunAllAnalysisRequest
    | QuotationRunAllAnalysisRequest
    | ConcordanceMatchDataBlockCreationAnalysisRequest
    | ConcordanceDocumentDataBlockCreationAnalysisRequest
    | QuotationResultDataBlockCreationAnalysisRequest
    | SequentialDataBlockCreationAnalysisRequest
    | AnnotationRunAllSubmission
    | TopicModelingDataBlockCreationAnalysisRequest,
    Field(discriminator="kind"),
]


def persisted_submission(submission: AnalysisSubmission) -> AnalysisRequest:
    if isinstance(submission, AnnotationAnalysisSubmission):
        return submission.persisted_request()
    if isinstance(submission, AnnotationRunAllSubmission):
        return submission.persisted_request()
    return submission


def analysis_input_ids(request: AnalysisRequest) -> tuple[uuid.UUID, ...]:
    if isinstance(
        request,
        (
            ConcordanceRunAllAnalysisRequest,
            QuotationRunAllAnalysisRequest,
            AnnotationRunAllAnalysisRequest,
        ),
    ):
        return analysis_input_ids(request.source)
    if isinstance(
        request,
        (
            ConcordanceMatchDataBlockCreationAnalysisRequest,
            ConcordanceDocumentDataBlockCreationAnalysisRequest,
        ),
    ):
        return tuple(source.source_node_id for source in request.sources)
    if isinstance(
        request,
        QuotationResultDataBlockCreationAnalysisRequest
        | SequentialDataBlockCreationAnalysisRequest,
    ):
        return (request.source.source_node_id,)
    if isinstance(
        request,
        (
            TokenFrequencyAnalysisRequest,
            TopicModelingAnalysisRequest,
            ConcordanceAnalysisRequest,
            TopicModelingDataBlockCreationAnalysisRequest,
        ),
    ):
        return tuple(request.node_ids)
    ids = [request.node_id]
    if isinstance(request, AnnotationAnalysisRequest):
        ids.append(request.class_node_id)
        if request.example_node_id is not None:
            ids.append(request.example_node_id)
    if isinstance(request, SequentialAnalysisRequest) and request.reference_node_id:
        # The reference Data Block's rows and words are the denominators.
        ids.append(request.reference_node_id)
    return tuple(dict.fromkeys(ids))


def analysis_snapshot_input_ids(request: AnalysisRequest) -> tuple[uuid.UUID, ...]:
    """Return only Data Blocks whose plans execution or result queries read."""

    if isinstance(request, AnnotationRunAllAnalysisRequest):
        return analysis_snapshot_input_ids(request.source)
    if isinstance(request, AnnotationAnalysisRequest):
        ids = [request.node_id]
        if request.example_node_id is not None:
            ids.append(request.example_node_id)
        return tuple(dict.fromkeys(ids))
    return analysis_input_ids(request)


class AnalysisArtifactRecord(_StrictModel):
    """Private portable identity for one Analysis-owned artifact."""

    name: NonEmptyText = Field(max_length=500)
    relative_path: NonEmptyText = Field(max_length=1000)
    media_type: str | None = Field(default=None, max_length=200)


class AnalysisQuerySnapshotRecord(_StrictModel):
    """Private portable identity for a retained Result query input."""

    relative_path: NonEmptyText = Field(max_length=1000)


class _AnalysisLifecycle(_StrictModel):
    id: uuid.UUID
    tab_id: uuid.UUID
    parent_analysis_id: uuid.UUID | None
    execution_scope: AnalysisExecutionScope
    supersedes_analysis_ids: list[uuid.UUID]
    request: AnalysisRequest
    state: AnalysisState
    progress: Progress
    cancellation_requested_at: AwareDatetime | None
    error: Failure | None
    created_at: AwareDatetime
    started_at: AwareDatetime | None
    finished_at: AwareDatetime | None
    revision: int = Field(ge=1)
    output_node_ids: list[uuid.UUID]

    @model_validator(mode="after")
    def validate_lifecycle(self) -> _AnalysisLifecycle:
        if self.parent_analysis_id == self.id:
            raise ValueError("An Analysis cannot parent itself")
        if self.id in self.supersedes_analysis_ids or len(
            self.supersedes_analysis_ids
        ) != len(set(self.supersedes_analysis_ids)):
            raise ValueError("Superseded Analysis IDs must be distinct")
        terminal = self.state in {
            AnalysisState.SUCCEEDED,
            AnalysisState.FAILED,
            AnalysisState.CANCELLED,
        }
        if terminal != (self.finished_at is not None):
            raise ValueError("Terminal Analysis state and finished_at must agree")
        if self.state is AnalysisState.QUEUED and self.started_at is not None:
            raise ValueError("Queued Analyses cannot have started_at")
        if self.state in {AnalysisState.RUNNING, AnalysisState.SUCCEEDED} and (
            self.started_at is None
        ):
            raise ValueError("Running and successful Analyses require started_at")
        if (self.state is AnalysisState.FAILED) != (self.error is not None):
            raise ValueError("Only failed Analyses contain a Failure")
        if self.state is AnalysisState.CANCELLED and (
            self.cancellation_requested_at is None
        ):
            raise ValueError("Cancelled Analyses require a cancellation request")
        if self.state is AnalysisState.SUCCEEDED and self.progress.fraction != 1.0:
            raise ValueError("Successful Analyses require complete Progress")
        if self.state is not AnalysisState.SUCCEEDED and self.progress.fraction == 1.0:
            raise ValueError("Only successful Analyses may persist complete Progress")
        if self.started_at is not None and self.started_at < self.created_at:
            raise ValueError("started_at cannot precede created_at")
        if (
            self.cancellation_requested_at is not None
            and self.cancellation_requested_at < self.created_at
        ):
            raise ValueError("cancellation_requested_at cannot precede created_at")
        if self.finished_at is not None:
            lower_bound = self.started_at or self.created_at
            if self.finished_at < lower_bound:
                raise ValueError("finished_at precedes the Analysis lifecycle")
        return self


class AnalysisRecord(_AnalysisLifecycle):
    """Strict internal record persisted beneath its owning Workspace."""

    result_payload: dict[str, JsonData] | None = None
    artifact_references: list[AnalysisArtifactRecord] = Field(default_factory=list)
    query_snapshot: AnalysisQuerySnapshotRecord | None = None

    @model_validator(mode="after")
    def validate_result(self) -> AnalysisRecord:
        succeeded = self.state is AnalysisState.SUCCEEDED
        if succeeded != (self.result_payload is not None):
            raise ValueError("Only a successful Analysis has a Result")
        if not succeeded and self.artifact_references:
            raise ValueError("Only a successful Analysis owns published Artifacts")
        if not succeeded and self.query_snapshot is not None:
            raise ValueError("Only a successful Analysis owns a query snapshot")
        if self.query_snapshot is not None:
            expected = f"analyses/{self.id}/query-input"
            if self.request.kind not in {"annotation", "concordance", "quotation"}:
                raise ValueError("Analysis kind does not support a query snapshot")
            if self.query_snapshot.relative_path != expected:
                raise ValueError("Analysis query snapshot path is invalid")
        names = [artifact.name for artifact in self.artifact_references]
        paths = [artifact.relative_path for artifact in self.artifact_references]
        if len(names) != len(set(names)) or len(paths) != len(set(paths)):
            raise ValueError("Analysis Artifact references must be unique")
        if len(self.output_node_ids) != len(set(self.output_node_ids)):
            raise ValueError("Analysis output Data Block IDs must be unique")
        if not succeeded and self.output_node_ids:
            raise ValueError("Only a successful Analysis may publish Data Blocks")
        return self

    def _transition(self, **changes: object) -> AnalysisRecord:
        payload = self.model_dump()
        payload.update(changes)
        payload["revision"] = self.revision + 1
        return AnalysisRecord.model_validate(payload)

    def start(self, timestamp: datetime) -> AnalysisRecord:
        if self.state is not AnalysisState.QUEUED:
            raise ValueError("Only a queued Analysis can start")
        return self._transition(
            state=AnalysisState.RUNNING,
            started_at=timestamp,
        )

    def cancel_queued(self, timestamp: datetime) -> AnalysisRecord:
        if self.state is not AnalysisState.QUEUED:
            raise ValueError("Only a queued Analysis can be cancelled immediately")
        return self._transition(
            state=AnalysisState.CANCELLED,
            cancellation_requested_at=timestamp,
            finished_at=timestamp,
        )

    def request_running_cancellation(self, timestamp: datetime) -> AnalysisRecord:
        if self.state is not AnalysisState.RUNNING:
            raise ValueError("Only a running Analysis can request cancellation")
        if self.cancellation_requested_at is not None:
            return self
        return self._transition(cancellation_requested_at=timestamp)

    def confirm_cancelled(
        self,
        timestamp: datetime,
        *,
        progress: Progress,
    ) -> AnalysisRecord:
        if (
            self.state is not AnalysisState.RUNNING
            or self.cancellation_requested_at is None
        ):
            raise ValueError("Cancellation confirmation requires a pending request")
        return self._transition(
            state=AnalysisState.CANCELLED,
            progress=progress,
            finished_at=timestamp,
        )

    def fail(
        self,
        timestamp: datetime,
        *,
        failure: Failure,
        progress: Progress,
    ) -> AnalysisRecord:
        if self.state not in {AnalysisState.QUEUED, AnalysisState.RUNNING}:
            raise ValueError("Only a non-terminal Analysis can fail")
        return self._transition(
            state=AnalysisState.FAILED,
            progress=progress,
            error=failure,
            finished_at=timestamp,
        )

    def succeed(
        self,
        timestamp: datetime,
        *,
        result_payload: dict[str, JsonData],
        artifact_references: list[AnalysisArtifactRecord] | None = None,
        output_node_ids: list[uuid.UUID] | None = None,
        query_snapshot: AnalysisQuerySnapshotRecord | None = None,
    ) -> AnalysisRecord:
        if self.state is not AnalysisState.RUNNING:
            raise ValueError("Only a running Analysis can succeed")
        return self._transition(
            state=AnalysisState.SUCCEEDED,
            progress=Progress(fraction=1.0, message="Complete"),
            result_payload=result_payload,
            artifact_references=artifact_references or [],
            output_node_ids=output_node_ids or [],
            query_snapshot=query_snapshot,
            finished_at=timestamp,
        )

    @classmethod
    def create(
        cls,
        request: AnalysisRequest,
        *,
        tab_id: uuid.UUID,
        execution_scope: AnalysisExecutionScope,
        timestamp: datetime,
        parent_analysis_id: uuid.UUID | None = None,
        supersedes_analysis_ids: list[uuid.UUID] | None = None,
        analysis_id: uuid.UUID | None = None,
    ) -> AnalysisRecord:
        return cls(
            id=analysis_id or uuid.uuid4(),
            tab_id=tab_id,
            parent_analysis_id=parent_analysis_id,
            execution_scope=execution_scope,
            supersedes_analysis_ids=supersedes_analysis_ids or [],
            request=request,
            state=AnalysisState.QUEUED,
            progress=Progress(fraction=0.0, message="Queued"),
            cancellation_requested_at=None,
            error=None,
            created_at=timestamp,
            started_at=None,
            finished_at=None,
            revision=1,
            result_payload=None,
            artifact_references=[],
            query_snapshot=None,
            output_node_ids=[],
        )


class Analysis(_AnalysisLifecycle):
    """Exact valid public Analysis representation."""

    availability: Literal["available"]
    integrity: AnalysisIntegrity


class UnavailableAnalysis(_StrictModel):
    """Minimal safe item for an unavailable persisted Analysis record."""

    availability: Literal["unavailable"]
    id: uuid.UUID
    tab_id: uuid.UUID
    reason: Literal["record_invalid", "incompatible_schema"]
    analysis_kind: AnalysisKind | None = None
    stored_schema_version: int | None = None
    supported_schema_version: int | None = None
    warning: str

    @model_validator(mode="after")
    def validate_schema_versions(self) -> UnavailableAnalysis:
        versions = (self.stored_schema_version, self.supported_schema_version)
        if self.reason == "incompatible_schema":
            if self.analysis_kind is None or any(version is None for version in versions):
                raise ValueError(
                    "Incompatible Analyses require kind and schema versions"
                )
        elif any(version is not None for version in versions):
            raise ValueError("Invalid Analyses cannot expose schema versions")
        return self


type AnalysisResource = Annotated[
    Analysis | UnavailableAnalysis,
    Field(discriminator="availability"),
]


def public_analysis(
    record: AnalysisRecord,
    *,
    integrity: AnalysisIntegrity,
    progress: Progress | None = None,
) -> Analysis:
    payload = record.model_dump(
        exclude={
            "result_payload",
            "artifact_references",
            "query_snapshot",
        }
    )
    payload["progress"] = progress or record.progress
    payload["integrity"] = integrity
    payload["availability"] = "available"
    return Analysis.model_validate(payload)


__all__ = [
    "Analysis",
    "AnalysisArtifactRecord",
    "AnalysisQuerySnapshotRecord",
    "AnalysisIntegrity",
    "AnalysisExecutionScope",
    "AnalysisRecord",
    "AnalysisRequest",
    "AnalysisState",
    "AnalysisSubmission",
    "AnnotationAnalysisRequest",
    "AnnotationAnalysisSubmission",
    "AnnotationRunAllAnalysisRequest",
    "AnnotationRunAllSubmission",
    "ConcordanceAnalysisRequest",
    "ConcordanceDocumentDataBlockCreationAnalysisRequest",
    "ConcordanceDocumentDataBlockCreationSource",
    "ConcordanceMatchDataBlockCreationAnalysisRequest",
    "ConcordanceRunAllAnalysisRequest",
    "AnalysisResource",
    "Failure",
    "InvalidAnalysisIntegrity",
    "LocalQuotationEngineSelection",
    "Progress",
    "QuotationAnalysisRequest",
    "QuotationEngineSelection",
    "QuotationEngineType",
    "RemoteQuotationEngineSelection",
    "QuotationRunAllAnalysisRequest",
    "QuotationResultDataBlockCreationAnalysisRequest",
    "PreviewAnalysisRequest",
    "PreviewAnalysisSubmission",
    "SequentialAnalysisRequest",
    "SequentialDataBlockCreationAnalysisRequest",
    "SequentialDataBlockCreationSource",
    "DataBlockCreationSource",
    "TokenFrequencyAnalysisRequest",
    "TopicModelingAnalysisRequest",
    "TopicSegmentationMethod",
    "TopicUngroupedPassages",
    "TopicEmbeddingModel",
    "TOPIC_EMBEDDING_MODEL_TOKEN_LIMITS",
    "TopicModelingDataBlockCreationAnalysisRequest",
    "TopicMeaningOverride",
    "ValidAnalysisIntegrity",
    "UnavailableAnalysis",
    "analysis_input_ids",
    "analysis_kind_for_request",
    "analysis_snapshot_input_ids",
    "SupportingAnalysisRequest",
    "SupportingAnalysisSubmission",
    "persisted_submission",
    "public_analysis",
]
