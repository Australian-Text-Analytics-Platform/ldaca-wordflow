"""Strict stored, query, and public Result models for Workspace Analyses."""

from __future__ import annotations

import uuid
from typing import Annotated, Literal, cast

from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator

from ..domain.annotation import AnnotationProviderFailureCode
from ..domain.workspace import NodeProvenance
from ..shared.json_data import JsonData
from .names import NodeName
from .tables import CompleteTableResource, ProjectedTableResource


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class _PagedQuery(_StrictModel):
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=50, ge=1, le=500)
    sort_by: str | None = None
    descending: bool = False


class TopicModelingResultQuery(_StrictModel):
    kind: Literal["topic_modeling"] = "topic_modeling"
    topic_ids: list[int] | None = None
    cluster_count: int | None = Field(default=None, ge=0)
    top_n_topics: int | None = Field(default=None, ge=0)
    sort_by: str | None = None
    descending: bool = False


class TopicColorGroupsQuery(_StrictModel):
    """Group one single-corpus Topic projection by a metadata column."""

    cluster_count: int = Field(ge=0)
    top_n_topics: int = Field(ge=0)
    column: str | None = Field(default=None, min_length=1, max_length=500)


class TopicColorGroup(_StrictModel):
    value: str | int | float | bool | None
    label: str
    document_count: int = Field(ge=0)
    missing: bool


class TopicColorGroups(_StrictModel):
    """Eligible colour columns plus, for a chosen column, per-Topic counts.

    ``topic_counts[topic_id][group_index]`` counts documents whose Top-N Topics
    include the Topic, split by the document's value in ``column``.
    """

    columns: list[str]
    # Distinct non-missing values of each entry in ``columns``, in the same order.
    column_value_counts: list[int] = Field(default_factory=list)
    column: str | None
    groups: list[TopicColorGroup]
    topic_counts: list[list[int]]


class TopicSegmentsQuery(_StrictModel):
    """Example segments of one Topic at a projected Topic count (issue 353)."""

    cluster_count: int = Field(ge=1)
    # -1 is Ungrouped: its segments come in random order (issue 362).
    topic_id: int = Field(ge=-1)
    order: Literal["typical", "random"] = "typical"
    one_per_document: bool = True
    # Only this Data Block's documents, for a run on two Data Blocks.
    corpus_index: int | None = Field(default=None, ge=0)
    # Only documents in this Colour by group (one Data Block): the column and
    # the group's label as Colour by shows it.
    group_column: str | None = Field(default=None, min_length=1, max_length=500)
    group_value: str | None = Field(default=None, max_length=10_000)
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=5, ge=1, le=50)


class TopicSegmentItem(_StrictModel):
    segment_index: int = Field(ge=0)
    document_index: int = Field(ge=0)
    corpus_index: int = Field(ge=0)
    node_id: uuid.UUID
    row_index: int = Field(ge=0)
    # Unicode code-point offsets into the document text.
    start: int = Field(ge=0)
    end: int = Field(ge=0)
    text: str
    similarity: float | None
    # Share (0-100) of the Topic's grouped segments less similar to its centre.
    # The centre and the scale are those of the segments grouping put in the
    # Topic, so neither moves when Ungrouped passages join.
    typicality: int | None = Field(default=None, ge=0, le=100)
    # An Ungrouped passage that joined the Topic after grouping, and whether it
    # is less similar to the centre than every grouped segment of the Topic.
    joined: bool = False
    outside_topic_range: bool = False
    metadata: dict[str, str | None]


class TopicSegmentsPage(_StrictModel):
    """One page of a Topic's example segments (issue 353)."""

    topic_id: int
    segment_count: int = Field(ge=0)
    document_count: int = Field(ge=0)
    matching_count: int = Field(ge=0)
    has_similarity: bool
    page: int = Field(ge=1)
    page_size: int = Field(ge=1)
    metadata_columns: list[str]
    items: list[TopicSegmentItem]


class TopicDocumentQuery(_StrictModel):
    cluster_count: int = Field(ge=1)
    document_index: int = Field(ge=0)


class TopicDocumentSpan(_StrictModel):
    start: int = Field(ge=0)
    end: int = Field(ge=0)
    topic_id: int


class TopicDocument(_StrictModel):
    """One document of a Topic run with every segment's Topic (issue 353)."""

    document_index: int = Field(ge=0)
    corpus_index: int = Field(ge=0)
    node_id: uuid.UUID
    node_name: str
    row_index: int = Field(ge=0)
    text: str
    spans: list[TopicDocumentSpan]
    metadata: dict[str, str | None]


class ConcordanceResultQuery(_PagedQuery):
    kind: Literal["concordance"] = "concordance"
    node_id: uuid.UUID | None = None


class ConcordanceDocumentProjectionQuery(_PagedQuery):
    """Filter and page document rows from an immutable Concordance Result."""

    excluded_matched_texts: list[str] = Field(default_factory=list)
    bin_count: Literal[4, 5, 10, 20, 25, 50, 100] | None = None
    selected_bins: list[int] | None = Field(default=None, min_length=1, max_length=100)

    @model_validator(mode="after")
    def validate_filter(self) -> ConcordanceDocumentProjectionQuery:
        if any(not value for value in self.excluded_matched_texts) or len(
            self.excluded_matched_texts
        ) != len(set(self.excluded_matched_texts)):
            raise ValueError("Excluded Concordance terms must be non-empty and unique")
        if (self.bin_count is None) != (self.selected_bins is None):
            raise ValueError("Selected bins and bin count must be provided together")
        if self.selected_bins is not None:
            if len(self.selected_bins) != len(set(self.selected_bins)):
                raise ValueError("Selected Concordance bins must be unique")
            assert self.bin_count is not None
            if any(index < 0 or index >= self.bin_count for index in self.selected_bins):
                raise ValueError("Selected Concordance bin is out of range")
        return self


class QuotationPreviewQuery(_PagedQuery):
    """One on-demand Quotation Preview table page."""


class AnnotationResultQuery(_StrictModel):
    kind: Literal["annotation"] = "annotation"
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=10, ge=1, le=200)
    api_key: SecretStr | None = Field(
        default=None,
        min_length=1,
        max_length=4_000,
        json_schema_extra={"writeOnly": True},
    )


AnalysisResultQuery = Annotated[
    TopicModelingResultQuery
    | ConcordanceResultQuery
    | AnnotationResultQuery,
    Field(discriminator="kind"),
]


class ArtifactResource(_StrictModel):
    name: str = Field(min_length=1, max_length=500)
    media_type: str | None = Field(default=None, max_length=200)
    url: str = Field(min_length=1)


class StoredArtifactIdentity(_StrictModel):
    name: str = Field(min_length=1, max_length=500)
    media_type: str | None = Field(default=None, max_length=200)


class SourcePagePagination(_StrictModel):
    page: int = Field(ge=1)
    page_size: int = Field(ge=1)
    total_source_rows: int = Field(ge=0)
    total_source_pages: int = Field(ge=0)
    result_count: int = Field(ge=0)
    has_next: bool
    has_prev: bool


class ResultSorting(_StrictModel):
    sort_by: str | None = None
    descending: bool


class ResultColumnMetadata(_StrictModel):
    concordance_columns: list[str] = Field(default_factory=list)
    quotation_columns: list[str] = Field(default_factory=list)
    metadata_columns: list[str] = Field(default_factory=list)
    all_columns: list[str]


PrivateArtifactPath = Annotated[str, Field(min_length=1)]


class CompleteTableIdentity[ArtifactValueT](_StrictModel):
    table_id: str = Field(min_length=1, max_length=200)
    artifact: ArtifactValueT


class ProjectedTableIdentity[ArtifactValueT](_StrictModel):
    table_id: str = Field(min_length=1, max_length=200)
    artifact: ArtifactValueT
    supports_density: bool


class ConcordanceDensitySeries(_StrictModel):
    label: str
    counts: list[int] = Field(min_length=100, max_length=100)


class ConcordanceDensityResult(_StrictModel):
    resolution: Literal[100] = 100
    document_count: int = Field(ge=0)
    match_count: int = Field(ge=0)
    series: list[ConcordanceDensitySeries]


class _TokenNodeTable[ArtifactValueT](_StrictModel):
    node_id: uuid.UUID
    node_name: NodeName
    table: CompleteTableIdentity[ArtifactValueT]


class _TokenTables[ArtifactValueT](_StrictModel):
    version: Literal[1]
    nodes: list[_TokenNodeTable[ArtifactValueT]]
    statistics: CompleteTableIdentity[ArtifactValueT] | None = None


class TokenResultMetadata(_StrictModel):
    effective_token_limit: int = Field(ge=1)


class _TokenFrequencyBody(_StrictModel):
    metadata: TokenResultMetadata


class TokenFrequencyWorkerResult(_TokenFrequencyBody):
    state: Literal["successful"]
    message: str
    tables: _TokenTables[PrivateArtifactPath]


class TokenFrequencyStoredResult(_TokenFrequencyBody):
    tables: _TokenTables[StoredArtifactIdentity]


class _TokenNodeTableResource(_StrictModel):
    node_id: uuid.UUID
    node_name: NodeName
    table: CompleteTableResource


class _TokenTableResources(_StrictModel):
    version: Literal[1]
    nodes: list[_TokenNodeTableResource]
    statistics: CompleteTableResource | None = None


class TokenFrequencyResult(_TokenFrequencyBody):
    kind: Literal["token_frequency"] = "token_frequency"
    tables: _TokenTableResources


class RepresentativeWord(_StrictModel):
    word: str
    occurrence_count: int = Field(gt=0)


class TopicItem(_StrictModel):
    id: int
    representative_words: list[RepresentativeWord]
    size: list[int]
    total_size: int = Field(ge=0)
    x: float
    y: float
    # The run's natural Topics this Topic holds, sorted (issue 366: Topic names are
    # kept per group, since the Topics slider renumbers Topics).
    leaves: list[int] | None = None


class TopicSource(_StrictModel):
    node_id: uuid.UUID
    node_name: NodeName
    text_column: str
    original_columns: list[str]


class _TopicProjectionContext[ArtifactValueT](_StrictModel):
    version: Literal[2]
    artifact: ArtifactValueT | None
    source_row_indices: list[list[int]]
    # Per source, a fingerprint of its documents in the order the run read them
    # (issue 319); absent in results made before 0.7.11.
    source_document_fingerprints: list[str] | None = None


class _TopicModelingBody(_StrictModel):
    topics: list[TopicItem]
    corpus_sizes: list[int]
    sources: list[TopicSource]
    clustering: TopicClustering
    topic_inclusion: TopicInclusion
    segment_count: int = Field(ge=0)
    # Max tokens per passage the run used: as set, or what Auto chose. None for
    # results made before Auto, and when there was nothing to segment.
    max_segment_tokens: int | None = Field(default=None, ge=1)
    # Per source, documents with no real Topic at all: the Ungrouped bubble
    # (issue 362). Merging Topics does not change it. None for results made
    # before 0.7.12.
    ungrouped_documents: list[int] | None = None


class TopicClustering(_StrictModel):
    cluster_count: int = Field(ge=0)
    min_cluster_count: int = Field(ge=0)
    max_cluster_count: int = Field(ge=0)
    default_cluster_count: int = Field(ge=0)
    adjustable: bool
    # Max topic size (segments) that produced the topics; None when no cap applied.
    max_topic_size: int | None = Field(default=None, ge=1)
    # Topic sampling: segments clustered to find the topics; None when all were.
    clustered_segments: int | None = Field(default=None, ge=1)
    # Auto max topic size (issue 336): its decision and the largest topic's
    # share of documents before it; None with a fixed Max or older runs.
    auto_decision: Literal["not_needed", "split", "kept"] | None = None
    auto_document_share: float | None = Field(default=None, ge=0, le=1)
    # Segments in the largest topic the clustering produced: what Auto meant,
    # shown in grey in the Max topic size field (issue 336).
    largest_topic_size: int | None = Field(default=None, ge=1)
    # Passages in no Topic when the run finished, and how many Ungrouped
    # passages were given their most similar Topic (None when not asked for).
    # None for results made before Ungrouped passages could join a Topic.
    ungrouped_segments: int | None = Field(default=None, ge=0)
    assigned_segments: int | None = Field(default=None, ge=0)


class TopicInclusion(_StrictModel):
    top_n_topics: int = Field(ge=0)
    min_top_n_topics: int = Field(ge=0)
    max_top_n_topics: int = Field(ge=0)
    default_top_n_topics: int = Field(ge=0)
    adjustable: bool


class TopicModelingWorkerResult(_TopicModelingBody):
    projection_context: _TopicProjectionContext[PrivateArtifactPath]


class TopicModelingStoredResult(_TopicModelingBody):
    projection_context: _TopicProjectionContext[StoredArtifactIdentity]


class TopicModelingResult(_TopicModelingBody):
    kind: Literal["topic_modeling"] = "topic_modeling"
    query: TopicModelingResultQuery


class ConcordancePage(_StrictModel):
    data: list[list[dict[str, JsonData]]]
    columns: list[str]
    metadata: ResultColumnMetadata
    pagination: SourcePagePagination
    sorting: ResultSorting


class ConcordanceSourceResult(_StrictModel):
    node_id: uuid.UUID
    node_name: NodeName
    result: ConcordancePage


class PreviewReadyStoredResult(_StrictModel):
    ready: Literal[True] = True


class PreviewReadyResult(_StrictModel):
    variant: Literal["ready"]


class ConcordanceStoredResult(PreviewReadyStoredResult):
    pass


class ConcordanceQueriedResult(_StrictModel):
    variant: Literal["queried"]
    sources: list[ConcordanceSourceResult] = Field(min_length=1, max_length=2)
    query: ConcordanceResultQuery


type ConcordanceResultProjection = Annotated[
    PreviewReadyResult | ConcordanceQueriedResult,
    Field(discriminator="variant"),
]


class ConcordanceResult(_StrictModel):
    kind: Literal["concordance"] = "concordance"
    result: ConcordanceResultProjection


class QuotationStoredResult(PreviewReadyStoredResult):
    pass


class QuotationResult(_StrictModel):
    kind: Literal["quotation"] = "quotation"
    result: PreviewReadyResult


class SequentialReferenceDescriptor(_StrictModel):
    """The reference Data Block a Trends Result was normalised against.

    ``group_by_columns`` are the request's group columns the reference shares,
    which split its totals; ``ignored_group_by_columns`` are the rest, whose
    groups all share the period's total. ``text_column`` and
    ``tokenizer_model`` are set when words were counted.
    """

    node_id: uuid.UUID
    node_name: NodeName
    text_column: str | None = Field(default=None, max_length=500)
    tokenizer_model: str | None = Field(default=None, max_length=500)
    group_by_columns: list[str]
    ignored_group_by_columns: list[str]


class SequentialSourceDescriptor(_StrictModel):
    node_id: uuid.UUID
    node_name: NodeName
    document_column: str | None = Field(default=None, max_length=500)
    columns: list[str] = Field(min_length=1)
    period_count: int = Field(ge=0)
    group_count: int = Field(ge=0)
    reference: SequentialReferenceDescriptor | None = None

    @model_validator(mode="after")
    def validate_columns(self) -> SequentialSourceDescriptor:
        if len(self.columns) != len(set(self.columns)):
            raise ValueError("Sequential source columns must be unique")
        if self.document_column is not None and self.document_column not in self.columns:
            raise ValueError("Sequential document column is unavailable")
        return self


class SequentialWorkerResult(_StrictModel):
    state: Literal["successful"]
    table: CompleteTableIdentity[PrivateArtifactPath]
    publication_artifact: PrivateArtifactPath
    source: SequentialSourceDescriptor


class SequentialStoredResult(_StrictModel):
    table: CompleteTableIdentity[StoredArtifactIdentity]
    publication_artifact: StoredArtifactIdentity
    source: SequentialSourceDescriptor


class SequentialResult(_StrictModel):
    kind: Literal["sequential"] = "sequential"
    table: CompleteTableResource
    source: SequentialSourceDescriptor


class PublishedDataBlockMetadata(_StrictModel):
    """Exact portable Data Block metadata accepted from a child process."""

    id: uuid.UUID
    name: NodeName
    provenance: NodeProvenance
    document: str | None = Field(default=None, max_length=500)
    color: str | None = Field(default=None, max_length=100)


class _PublishedDataBlockWorkerData(_StrictModel):
    data_block: PublishedDataBlockMetadata
    parquet_path: PrivateArtifactPath
    output_columns: list[str]
    record_count: int = Field(ge=0)


class PublishedDataBlockWorkerResult(_StrictModel):
    state: Literal["successful"]
    result: _PublishedDataBlockWorkerData
    message: str


class RunAllSourceDescriptor(_StrictModel):
    node_id: uuid.UUID
    node_name: NodeName
    color: str | None
    document_column: str = Field(min_length=1, max_length=500)
    metadata_columns: list[str]
    analysis_columns: list[str]
    internal_columns: list[str]
    source_document_count: int = Field(ge=0)
    document_count: int = Field(ge=0)
    match_count: int = Field(ge=0)

    @model_validator(mode="after")
    def validate_columns(self) -> RunAllSourceDescriptor:
        groups = (
            [self.document_column],
            self.metadata_columns,
            self.analysis_columns,
            self.internal_columns,
        )
        flattened = [column for group in groups for column in group]
        if len(flattened) != len(set(flattened)):
            raise ValueError("Run All Result column roles must be disjoint")
        return self


class RunAllSourceTable[ArtifactValueT](RunAllSourceDescriptor):
    table: ProjectedTableIdentity[ArtifactValueT]


class ConcordanceRunAllWorkerResult(_StrictModel):
    state: Literal["successful"]
    result_type: Literal["source"] = "source"
    source: RunAllSourceTable[PrivateArtifactPath]
    message: str


class QuotationRunAllWorkerResult(_StrictModel):
    state: Literal["successful"]
    source: RunAllSourceTable[PrivateArtifactPath]
    message: str
    # Set when Stop kept the result: the documents checked before it stopped
    # (issue 381). Left out otherwise, so 0.7.11 reads complete Results.
    checked_document_count: int | None = Field(
        default=None, ge=0, exclude_if=lambda value: value is None
    )


class _AnnotationRunAllCounts(_StrictModel):
    record_count: int = Field(ge=0)
    attempted_count: int = Field(ge=0)
    failed_batch_count: int = Field(ge=0)
    failed_row_count: int = Field(ge=0)
    # Failed rows whose text is too long for the model's context window, and
    # that window in tokens where the provider gave it (issue 493). Left out
    # when no row was too long, so earlier versions read those Results.
    too_long_row_count: int | None = Field(
        default=None, ge=1, exclude_if=lambda value: value is None
    )
    context_window_tokens: int | None = Field(
        default=None, ge=1, exclude_if=lambda value: value is None
    )
    # The AI explanations (issue 430): the column they are in, and either the
    # notes this run wrote (a run that asked for them) or the earlier notes it
    # emptied (a run that did not, on rows it gave new labels). Left out when
    # the run had nothing to do with notes, so earlier versions read those
    # Results.
    note_column: str | None = Field(
        default=None, min_length=1, max_length=600, exclude_if=lambda value: value is None
    )
    note_count: int | None = Field(
        default=None, ge=0, exclude_if=lambda value: value is None
    )
    cleared_note_count: int | None = Field(
        default=None, ge=1, exclude_if=lambda value: value is None
    )

    @model_validator(mode="after")
    def validate_counts(self) -> _AnnotationRunAllCounts:
        if self.attempted_count > self.record_count:
            raise ValueError("Annotation attempted count exceeds its row count")
        if self.failed_row_count > self.attempted_count:
            raise ValueError("Annotation failed row count exceeds its attempted count")
        if (self.too_long_row_count or 0) > self.failed_row_count:
            raise ValueError("Annotation too-long row count exceeds its failed row count")
        if self.failed_batch_count > self.failed_row_count:
            raise ValueError("Annotation failed batch count exceeds its failed row count")
        return self


class AnnotationRunAllWorkerData(_AnnotationRunAllCounts):
    parquet_path: PrivateArtifactPath
    output_columns: list[str]


class AnnotationRunAllWorkerResult(_StrictModel):
    state: Literal["successful"]
    result: AnnotationRunAllWorkerData
    message: str


class AnalysisWorkerFailureData(_StrictModel):
    """Terminal diagnostic returned privately by a child worker process."""

    code: AnnotationProviderFailureCode
    message: str = Field(min_length=1)
    # The provider's own text, shown under Details (issue 205).
    diagnostic: str | None = Field(default=None, min_length=1)


class AnalysisWorkerFailure(_StrictModel):
    """Discriminated worker envelope consumed before artifact publication.

    Used by ``AnalysisExecutionRuntime`` when a worker can classify a failure
    more precisely than a process crash. It carries no artifact declaration or
    traceback.
    """

    state: Literal["failed"]
    failure: AnalysisWorkerFailureData


class TopicModelingDataBlockCreationWorkerOutput(_StrictModel):
    source_node_id: uuid.UUID
    topic_data: _PublishedDataBlockWorkerData
    topic_meanings: _PublishedDataBlockWorkerData


class TopicModelingDataBlockCreationWorkerResult(_StrictModel):
    state: Literal["successful"]
    outputs: list[TopicModelingDataBlockCreationWorkerOutput] = Field(min_length=1)
    message: str

    @model_validator(mode="after")
    def validate_outputs(self) -> TopicModelingDataBlockCreationWorkerResult:
        source_ids = [item.source_node_id for item in self.outputs]
        output_ids = [
            data.data_block.id
            for output in self.outputs
            for data in (output.topic_data, output.topic_meanings)
        ]
        if len(source_ids) != len(set(source_ids)):
            raise ValueError("Topic Modeling Data Block Creation sources must be unique")
        if len(output_ids) != len(set(output_ids)):
            raise ValueError("Topic Modeling output Data Block IDs must be unique")
        return self


class DataBlockCreationWorkerOutput(_StrictModel):
    source_node_id: uuid.UUID
    data: _PublishedDataBlockWorkerData


class DataBlockCreationWorkerResult(_StrictModel):
    state: Literal["successful"]
    outputs: list[DataBlockCreationWorkerOutput] = Field(min_length=1, max_length=2)
    message: str

    @model_validator(mode="after")
    def validate_outputs(self) -> DataBlockCreationWorkerResult:
        source_ids = [item.source_node_id for item in self.outputs]
        output_ids = [item.data.data_block.id for item in self.outputs]
        if len(source_ids) != len(set(source_ids)):
            raise ValueError("Data Block Creation sources must be unique")
        if len(output_ids) != len(set(output_ids)):
            raise ValueError("Data Block Creation outputs must be unique")
        return self


class PublishedDataBlockStoredResult(_StrictModel):
    output_node_ids: list[uuid.UUID] = Field(min_length=1)
    output_columns: list[str]
    record_count: int = Field(ge=0)


class ConcordanceRunAllGroupSource(RunAllSourceDescriptor):
    analysis_id: uuid.UUID


class ConcordanceRunAllStoredSourceResult(_StrictModel):
    variant: Literal["source"]
    source: RunAllSourceTable[StoredArtifactIdentity]


class ConcordanceRunAllStoredGroupResult(_StrictModel):
    variant: Literal["group"]
    sources: list[ConcordanceRunAllGroupSource] = Field(min_length=1)


type ConcordanceRunAllStoredProjection = Annotated[
    ConcordanceRunAllStoredSourceResult | ConcordanceRunAllStoredGroupResult,
    Field(discriminator="variant"),
]


class ConcordanceRunAllStoredResult(_StrictModel):
    result: ConcordanceRunAllStoredProjection

    @property
    def result_type(self) -> Literal["source", "group"]:
        return self.result.variant

    @property
    def source(self) -> RunAllSourceTable[StoredArtifactIdentity] | None:
        if isinstance(self.result, ConcordanceRunAllStoredSourceResult):
            return self.result.source
        return None

    @property
    def sources(self) -> list[ConcordanceRunAllGroupSource] | None:
        if isinstance(self.result, ConcordanceRunAllStoredGroupResult):
            return self.result.sources
        return None


class RunAllSourceTableResource(RunAllSourceDescriptor):
    table: ProjectedTableResource


class ConcordanceRunAllSourceResult(_StrictModel):
    variant: Literal["source"]
    source: RunAllSourceTableResource


class ConcordanceRunAllGroupResult(_StrictModel):
    variant: Literal["group"]
    sources: list[ConcordanceRunAllGroupSource] = Field(min_length=1)


type ConcordanceRunAllProjection = Annotated[
    ConcordanceRunAllSourceResult | ConcordanceRunAllGroupResult,
    Field(discriminator="variant"),
]


class ConcordanceRunAllResult(_StrictModel):
    kind: Literal["concordance_run_all"] = "concordance_run_all"
    result: ConcordanceRunAllProjection


class QuotationRunAllStoredResult(_StrictModel):
    source: RunAllSourceTable[StoredArtifactIdentity]
    # Set when Stop kept the result: the documents checked before it stopped
    # (issue 381). Left out otherwise, so 0.7.11 reads complete Results.
    checked_document_count: int | None = Field(
        default=None, ge=0, exclude_if=lambda value: value is None
    )


class QuotationRunAllResult(_StrictModel):
    kind: Literal["quotation_run_all"] = "quotation_run_all"
    source: RunAllSourceTableResource
    # Set when Stop kept the result: the documents checked before it stopped
    # (issue 381). Left out otherwise, so 0.7.11 reads complete Results.
    checked_document_count: int | None = Field(
        default=None, ge=0, exclude_if=lambda value: value is None
    )


class AnnotationStoredResult(PreviewReadyStoredResult):
    pass


class AnnotationPreviewLabel(_StrictModel):
    row_index: int = Field(ge=0)
    label: str | None
    # The AI explanation that came with the label (issue 430); left out when
    # there is none.
    note: str | None = Field(default=None, exclude_if=lambda value: value is None)


class AnnotationQueriedResult(_StrictModel):
    variant: Literal["queried"]
    node_id: uuid.UUID
    page: int = Field(ge=1)
    page_size: int = Field(ge=1)
    total_rows: int = Field(ge=0)
    rows: list[dict[str, JsonData]]
    labels: list[AnnotationPreviewLabel]
    query: AnnotationResultQuery


type AnnotationResultProjection = Annotated[
    PreviewReadyResult | AnnotationQueriedResult,
    Field(discriminator="variant"),
]


class AnnotationResult(_StrictModel):
    kind: Literal["annotation"] = "annotation"
    result: AnnotationResultProjection


class AnnotationRunAllStoredResult(_AnnotationRunAllCounts):
    affected_node_id: uuid.UUID
    annotation_column: str = Field(min_length=1, max_length=500)
    committed_workspace_revision: int = Field(ge=1)
    annotated_count: int = Field(ge=0)

    @model_validator(mode="after")
    def validate_annotated_count(self) -> AnnotationRunAllStoredResult:
        if self.annotated_count > self.record_count:
            raise ValueError("Annotation annotated count exceeds its row count")
        return self


class AnnotationRunAllResult(AnnotationRunAllStoredResult):
    kind: Literal["annotation_run_all"] = "annotation_run_all"


class TopicModelingDataBlockCreationOutput(_StrictModel):
    source_node_id: uuid.UUID
    topic_data_node_id: uuid.UUID
    topic_meanings_node_id: uuid.UUID
    topic_data_columns: list[str]
    topic_data_record_count: int = Field(ge=0)
    topic_meanings_record_count: int = Field(ge=0)


class TopicModelingDataBlockCreationStoredResult(_StrictModel):
    output_node_ids: list[uuid.UUID] = Field(min_length=2)
    outputs: list[TopicModelingDataBlockCreationOutput] = Field(min_length=1)

    @model_validator(mode="after")
    def validate_output_identity(self) -> TopicModelingDataBlockCreationStoredResult:
        expected = [
            node_id
            for output in self.outputs
            for node_id in (
                output.topic_data_node_id,
                output.topic_meanings_node_id,
            )
        ]
        if self.output_node_ids != expected:
            raise ValueError("Topic Modeling output order does not match its Results")
        if len(self.output_node_ids) != len(set(self.output_node_ids)):
            raise ValueError("Topic Modeling output Data Block IDs must be unique")
        return self


class TopicModelingDataBlockCreationResult(TopicModelingDataBlockCreationStoredResult):
    kind: Literal["topic_modeling_data_block_creation"] = "topic_modeling_data_block_creation"


class DataBlockCreationOutput(_StrictModel):
    source_node_id: uuid.UUID
    output_node_id: uuid.UUID
    output_columns: list[str]
    record_count: int = Field(ge=0)


class DataBlockCreationStoredResult(_StrictModel):
    output_node_ids: list[uuid.UUID] = Field(min_length=1, max_length=2)
    outputs: list[DataBlockCreationOutput] = Field(min_length=1, max_length=2)

    @model_validator(mode="after")
    def validate_output_identity(self) -> DataBlockCreationStoredResult:
        expected = [output.output_node_id for output in self.outputs]
        if self.output_node_ids != expected:
            raise ValueError("Data Block Creation output order is invalid")
        return self


class ConcordanceMatchDataBlockCreationResult(DataBlockCreationStoredResult):
    kind: Literal["concordance_match_data_block_creation"] = "concordance_match_data_block_creation"


class ConcordanceDocumentDataBlockCreationResult(DataBlockCreationStoredResult):
    kind: Literal["concordance_document_data_block_creation"] = (
        "concordance_document_data_block_creation"
    )


class QuotationResultDataBlockCreationResult(DataBlockCreationStoredResult):
    kind: Literal["quotation_result_data_block_creation"] = "quotation_result_data_block_creation"


class SequentialDataBlockCreationResult(DataBlockCreationStoredResult):
    kind: Literal["sequential_data_block_creation"] = "sequential_data_block_creation"


AnalysisResult = Annotated[
    TokenFrequencyResult
    | TopicModelingResult
    | ConcordanceResult
    | QuotationResult
    | SequentialResult
    | AnnotationResult
    | ConcordanceRunAllResult
    | QuotationRunAllResult
    | AnnotationRunAllResult
    | TopicModelingDataBlockCreationResult
    | ConcordanceMatchDataBlockCreationResult
    | ConcordanceDocumentDataBlockCreationResult
    | QuotationResultDataBlockCreationResult
    | SequentialDataBlockCreationResult,
    Field(discriminator="kind"),
]

ANALYSIS_WORKER_RESULT_MODELS: dict[str, type[BaseModel]] = {
    "token_frequency": TokenFrequencyWorkerResult,
    "topic_modeling": TopicModelingWorkerResult,
    "concordance": PreviewReadyStoredResult,
    "quotation": PreviewReadyStoredResult,
    "sequential": SequentialWorkerResult,
    "annotation": PreviewReadyStoredResult,
    "annotation_run_all": AnnotationRunAllWorkerResult,
    "concordance_run_all": ConcordanceRunAllWorkerResult,
    "quotation_run_all": QuotationRunAllWorkerResult,
    "topic_modeling_data_block_creation": TopicModelingDataBlockCreationWorkerResult,
    "concordance_match_data_block_creation": DataBlockCreationWorkerResult,
    "concordance_document_data_block_creation": DataBlockCreationWorkerResult,
    "quotation_result_data_block_creation": DataBlockCreationWorkerResult,
    "sequential_data_block_creation": DataBlockCreationWorkerResult,
}

ANALYSIS_STORED_RESULT_MODELS: dict[str, type[BaseModel]] = {
    "token_frequency": TokenFrequencyStoredResult,
    "topic_modeling": TopicModelingStoredResult,
    "concordance": ConcordanceStoredResult,
    "quotation": QuotationStoredResult,
    "sequential": SequentialStoredResult,
    "annotation": AnnotationStoredResult,
    "annotation_run_all": AnnotationRunAllStoredResult,
    "concordance_run_all": ConcordanceRunAllStoredResult,
    "quotation_run_all": QuotationRunAllStoredResult,
    "topic_modeling_data_block_creation": TopicModelingDataBlockCreationStoredResult,
    "concordance_match_data_block_creation": DataBlockCreationStoredResult,
    "concordance_document_data_block_creation": DataBlockCreationStoredResult,
    "quotation_result_data_block_creation": DataBlockCreationStoredResult,
    "sequential_data_block_creation": DataBlockCreationStoredResult,
}


def stored_result_payload(kind: str, result: BaseModel) -> dict[str, JsonData]:
    """Remove execution-only status fields before persistence."""

    excluded = {
        "token_frequency": {"state", "message"},
        "concordance": {"state", "message"},
        "sequential": {"state"},
        "concordance_run_all": {"state", "message"},
        "quotation_run_all": {"state", "message"},
    }.get(kind, set())
    payload = cast(
        dict[str, JsonData],
        result.model_dump(mode="json", exclude=excluded),
    )
    if kind == "concordance_run_all":
        result_type = payload.pop("result_type")
        source = payload.pop("source")
        return cast(
            dict[str, JsonData],
            {"result": {"variant": result_type, "source": source}},
        )
    return payload


__all__ = [
    "TopicColorGroup",
    "TopicColorGroups",
    "TopicColorGroupsQuery",
    "ANALYSIS_STORED_RESULT_MODELS",
    "ANALYSIS_WORKER_RESULT_MODELS",
    "AnalysisWorkerFailure",
    "AnalysisResult",
    "AnalysisResultQuery",
    "AnnotationResultQuery",
    "AnnotationResult",
    "AnnotationStoredResult",
    "AnnotationRunAllResult",
    "AnnotationRunAllStoredResult",
    "AnnotationRunAllWorkerResult",
    "ArtifactResource",
    "ConcordanceResult",
    "ConcordanceResultQuery",
    "ConcordanceDocumentProjectionQuery",
    "ConcordanceDocumentDataBlockCreationResult",
    "ConcordanceMatchDataBlockCreationResult",
    "ConcordanceStoredResult",
    "CompleteTableIdentity",
    "ConcordanceRunAllResult",
    "ConcordanceRunAllStoredResult",
    "ConcordanceRunAllWorkerResult",
    "PublishedDataBlockMetadata",
    "PublishedDataBlockStoredResult",
    "PublishedDataBlockWorkerResult",
    "DataBlockCreationStoredResult",
    "DataBlockCreationOutput",
    "DataBlockCreationWorkerResult",
    "PrivateArtifactPath",
    "ProjectedTableIdentity",
    "ConcordanceDensityResult",
    "QuotationResult",
    "QuotationPreviewQuery",
    "QuotationStoredResult",
    "QuotationRunAllResult",
    "QuotationRunAllStoredResult",
    "QuotationRunAllWorkerResult",
    "RunAllSourceDescriptor",
    "RunAllSourceTable",
    "PreviewReadyStoredResult",
    "SequentialResult",
    "SequentialDataBlockCreationResult",
    "SequentialSourceDescriptor",
    "SequentialStoredResult",
    "SequentialWorkerResult",
    "StoredArtifactIdentity",
    "TokenFrequencyResult",
    "TokenFrequencyStoredResult",
    "TokenFrequencyWorkerResult",
    "TopicModelingResult",
    "TopicModelingResultQuery",
    "TopicModelingStoredResult",
    "TopicModelingWorkerResult",
    "TopicModelingDataBlockCreationResult",
    "TopicModelingDataBlockCreationStoredResult",
    "TopicModelingDataBlockCreationWorkerResult",
    "TopicInclusion",
    "stored_result_payload",
]
