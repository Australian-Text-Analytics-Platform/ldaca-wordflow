"""Typed, side-effect-free Result projections for Workspace-owned Analyses."""

from __future__ import annotations

import json
import logging
import math
import shutil
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from functools import lru_cache, partial
from pathlib import Path
from typing import TypeVar, cast

import anyio
import polars as pl
from anyio.to_thread import run_sync as run_sync_in_worker_thread
from pydantic import BaseModel, ConfigDict, TypeAdapter, ValidationError

from ..shared.document_fingerprint import require_same_documents
from ..shared.empty_values import empty_last_key
from ..shared.topic_types import UNGROUPED_TOPIC_ID
from .category_order import natural_key
from .. import server_ai
from ..domain.annotation import provider_failure_message, text_too_long_message
from ..analysis.concordance_core import compute_node_concordance_page
from ..analysis.annotation_examples import prepare_annotation_examples
from ..analysis.concordance_projection import filter_concordance_documents
from ..analysis.quotation_core import compute_quotation_page
from ..analysis.quotation_parts import quotation_progress_page, read_parts
from ..analysis.token_cache import tokenize_lazyframe, tokens_cache_path
from ..analysis.topic_inclusion import topic_inclusion_descriptor
from ..analysis.topic_examples import (
    TopicSegment,
    corpus_position,
    order_topic_segments,
    segments_outside_topic_range,
    shared_columns,
    typicality_percentiles,
)
from ..analysis.topic_metadata_colors import (
    group_label,
    eligible_color_columns,
    group_topic_counts,
)
from ..analysis.topic_projection import (
    TopicNodeInfo,
    build_topic_projection_payload,
    decode_topic_projection_basis,
    encode_topic_projection_basis,
    project_rust_topic_projection_basis,
)
from ..analysis.result_sort import sort_result_rows
from ..analysis.generated_columns import (
    prefix_quote_struct_fields,
    CONC_MATCHED_TEXT_COLUMN,
    CONC_START_IDX_COLUMN,
)
from ..domain.workspace import (
    AnnotationTabSettings,
    AnalysisArtifactRecord,
    AnalysisRecord,
    AnnotationAnalysisRequest,
    ConcordanceAnalysisRequest,
    QuotationAnalysisRequest,
)
from ..infrastructure.providers.quotation_client import QuotationProviderClient
from ..infrastructure.providers.quotation_engines import resolve_quotation_engine
from ..infrastructure.providers.annotation_ai import (
    AnnotationAiError,
    AnnotationContextLimitError,
    annotate_preview,
)
from ..models.analysis_results import (
    ANALYSIS_STORED_RESULT_MODELS,
    AnalysisResult,
    AnalysisResultQuery,
    AnnotationResultQuery,
    AnnotationRunAllStoredResult,
    ConcordanceResultQuery,
    ConcordanceDocumentProjectionQuery,
    ConcordanceRunAllStoredResult,
    PublishedDataBlockStoredResult,
    QuotationPreviewQuery,
    QuotationRunAllStoredResult,
    QuotationStoredResult,
    ConcordanceDensityResult,
    PreviewReadyStoredResult,
    RunAllSourceTable,
    SequentialSourceDescriptor,
    CompleteTableIdentity,
    DataBlockCreationStoredResult,
    SequentialStoredResult,
    ProjectedTableIdentity,
    StoredArtifactIdentity,
    TokenFrequencyStoredResult,
    TopicColorGroups,
    TopicColorGroupsQuery,
    TopicDocument,
    TopicDocumentQuery,
    TopicDocumentSpan,
    TopicModelingResultQuery,
    TopicModelingStoredResult,
    TopicSegmentItem,
    TopicSegmentsPage,
    TopicSegmentsQuery,
)
from ..settings import Settings
from ..shared.errors import (
    AnalysisCorruptError,
    AnalysisKindMismatchError,
    AnalysisResultUnavailableError,
    ArtifactGoneError,
    InvalidInputError,
    InvalidClusterCountError,
    InvalidTopicTopNError,
    AnnotationProviderError,
    NodeNotFoundError,
)
from ..shared.json_data import JsonData
from ..shared.table_transport import (
    IpcTablePage,
    encode_ipc_stream,
    encode_schema_stream,
)
from ..shared.unsupported_columns import supported_metadata_columns
from ..infrastructure.storage.input_snapshots import (
    clone_worker_input_snapshot,
    load_snapshot_node,
)
from .analyses import AnalysisService
from .analysis_artifacts import AnalysisArtifactService
from .provider_credentials import ProviderCredentialStore
from .response_snapshots import ResponseSnapshot
from .storage_admission import StorageAdmissionService, StorageReservation
from .topic_projection_cache import (
    TopicProjectionBasisCache,
    TopicProjectionCacheKey,
)
from .workspace import WorkspaceLease
from ..workers.topic_pipeline import _project_rust_topic_modeling

T = TypeVar("T")
_RESULT_ADAPTER = TypeAdapter(AnalysisResult)


logger = logging.getLogger(__name__)


class _SequentialResultBody(BaseModel):
    """Public semantic fields from a stored Sequential Result."""

    model_config = ConfigDict(extra="forbid")

    table: CompleteTableIdentity[StoredArtifactIdentity]
    source: SequentialSourceDescriptor


@dataclass(frozen=True, slots=True)
class ResultMaterialization:
    """One strict semantic Result tree awaiting URL presentation."""

    kind: str
    value: BaseModel


@dataclass(slots=True)
class _QueryInputSnapshot:
    path: Path
    root: Path
    reservation: StorageReservation


class AnalysisResultService:
    """Materialize successful Results without retaining execution input copies."""

    def __init__(
        self,
        analyses: AnalysisService,
        artifacts: AnalysisArtifactService,
        storage_admission: StorageAdmissionService,
        settings: Settings,
        quotation_client: QuotationProviderClient,
        credentials: ProviderCredentialStore,
        *,
        query_root: Path,
        cache_root: Callable[[str], Path],
        limiter: anyio.CapacityLimiter,
    ) -> None:
        self._analyses = analyses
        self._artifacts = artifacts
        self._storage_admission = storage_admission
        self._settings = settings
        self._quotation_client = quotation_client
        self._credentials = credentials
        self._query_root = query_root
        self._cache_root = cache_root
        self._limiter = limiter
        self._topic_projection_cache = TopicProjectionBasisCache(
            max_entries=settings.max_topic_projection_cache_entries,
            max_bytes=settings.max_topic_projection_cache_bytes,
        )

    async def reconcile(self) -> None:
        """Remove query snapshots abandoned by this deployment's prior process.

        Best effort, like response snapshots: a leftover file still held open
        (common on Windows) must not stop the Runtime from opening.
        """

        try:
            await self._run_sync(_remove_query_root, self._query_root)
        except OSError:
            logger.warning(
                "Abandoned query snapshots could not be fully removed from %s",
                self._query_root,
                exc_info=True,
            )

    async def artifact_response_snapshot(
        self,
        user_id: str,
        workspace_id: uuid.UUID,
        analysis_id: uuid.UUID,
        artifact_name: str,
    ) -> tuple[ResponseSnapshot, AnalysisArtifactRecord]:
        """Create a download snapshot without retaining the Workspace gate."""

        async with self._analyses.successful_record_context(
            user_id,
            workspace_id,
            analysis_id,
            allow_closing=True,
        ) as (lease, record):
            return await self._artifacts.response_snapshot(
                lease,
                record,
                artifact_name,
            )

    async def table_response_snapshot(
        self,
        user_id: str,
        workspace_id: uuid.UUID,
        analysis_id: uuid.UUID,
        table_id: str,
    ) -> ResponseSnapshot:
        """Snapshot one declared complete Result table by semantic identity."""

        async with self._analyses.successful_record_context(
            user_id,
            workspace_id,
            analysis_id,
            allow_closing=True,
        ) as (lease, record):
            stored_model = ANALYSIS_STORED_RESULT_MODELS.get(record.request.kind)
            if stored_model is None or record.result_payload is None:
                raise AnalysisCorruptError("Analysis data is corrupt")
            try:
                stored = stored_model.model_validate(record.result_payload)
            except ValidationError as exc:
                raise AnalysisCorruptError("Analysis data is corrupt") from exc
            artifact = None
            if isinstance(stored, TokenFrequencyStoredResult):
                candidates = [item.table for item in stored.tables.nodes]
                if stored.tables.statistics is not None:
                    candidates.append(stored.tables.statistics)
                artifact = next(
                    (item.artifact for item in candidates if item.table_id == table_id),
                    None,
                )
            elif isinstance(stored, SequentialStoredResult):
                if stored.table.table_id == table_id:
                    artifact = stored.table.artifact
            if artifact is None:
                raise ArtifactGoneError("Analysis Result table is unavailable")
            snapshot, _reference = await self._artifacts.response_snapshot(
                lease,
                record,
                artifact.name,
            )
            return snapshot

    async def projected_table_page(
        self,
        user_id: str,
        workspace_id: uuid.UUID,
        analysis_id: uuid.UUID,
        table_id: str,
        *,
        row_unit: str,
        page: int,
        page_size: int,
        sort_by: str | None,
        descending: bool,
    ) -> IpcTablePage:
        snapshot, source, kind, case_sensitive = await self._projected_table_snapshot(
            user_id, workspace_id, analysis_id, table_id
        )
        try:
            return await self._run_sync(
                _projected_artifact_page,
                snapshot.path,
                kind,
                row_unit,
                source.document_column,
                source.metadata_columns,
                source.analysis_columns,
                page,
                page_size,
                sort_by,
                descending,
                case_sensitive,
            )
        finally:
            with anyio.CancelScope(shield=True):
                await snapshot.cleanup()

    async def projected_table_schema(
        self,
        user_id: str,
        workspace_id: uuid.UUID,
        analysis_id: uuid.UUID,
        table_id: str,
        *,
        row_unit: str,
    ) -> bytes:
        snapshot, _source, kind, _case_sensitive = await self._projected_table_snapshot(
            user_id, workspace_id, analysis_id, table_id
        )
        try:
            return await self._run_sync(
                _projected_artifact_schema,
                snapshot.path,
                kind,
                row_unit,
            )
        finally:
            with anyio.CancelScope(shield=True):
                await snapshot.cleanup()

    async def concordance_density(
        self,
        user_id: str,
        workspace_id: uuid.UUID,
        analysis_id: uuid.UUID,
        table_id: str,
    ) -> ConcordanceDensityResult:
        snapshot, source, kind, _case_sensitive = await self._projected_table_snapshot(
            user_id, workspace_id, analysis_id, table_id
        )
        try:
            if kind != "concordance_run_all":
                raise AnalysisKindMismatchError(
                    "Density is available only for Concordance Results"
                )
            return await self._run_sync(
                _concordance_density,
                snapshot.path,
                source.document_column,
            )
        finally:
            with anyio.CancelScope(shield=True):
                await snapshot.cleanup()

    async def concordance_document_projection_page(
        self,
        user_id: str,
        workspace_id: uuid.UUID,
        analysis_id: uuid.UUID,
        table_id: str,
        query: ConcordanceDocumentProjectionQuery,
    ) -> IpcTablePage:
        snapshot, source, kind, _case_sensitive = await self._projected_table_snapshot(
            user_id, workspace_id, analysis_id, table_id
        )
        try:
            if kind != "concordance_run_all":
                raise AnalysisKindMismatchError(
                    "Document filtering is available only for Concordance Results"
                )
            return await self._run_sync(
                _concordance_document_projection_page,
                snapshot.path,
                source.document_column,
                source.metadata_columns,
                query,
            )
        finally:
            with anyio.CancelScope(shield=True):
                await snapshot.cleanup()

    async def _projected_table_snapshot(
        self,
        user_id: str,
        workspace_id: uuid.UUID,
        analysis_id: uuid.UUID,
        table_id: str,
    ) -> tuple[
        ResponseSnapshot,
        RunAllSourceTable[StoredArtifactIdentity],
        str,
        bool,
    ]:
        async with self._analyses.successful_record_context(
            user_id,
            workspace_id,
            analysis_id,
            allow_closing=True,
        ) as (lease, record):
            stored_model = ANALYSIS_STORED_RESULT_MODELS.get(record.request.kind)
            if stored_model is None or record.result_payload is None:
                raise AnalysisCorruptError("Analysis data is corrupt")
            try:
                stored = stored_model.model_validate(record.result_payload)
            except ValidationError as exc:
                raise AnalysisCorruptError("Analysis data is corrupt") from exc
            source = _projected_table_source(stored, table_id)
            snapshot, _reference = await self._artifacts.response_snapshot(
                lease,
                record,
                source.table.artifact.name,
            )
            # Concordance's Case sensitive also governs L1/R1 sorting (#267).
            source_request = getattr(record.request, "source", None)
            case_sensitive = bool(getattr(source_request, "case_sensitive", True))
            return snapshot, source, record.request.kind, case_sensitive

    async def quotation_preview_page(
        self,
        user_id: str,
        workspace_id: uuid.UUID,
        analysis_id: uuid.UUID,
        query: QuotationPreviewQuery,
    ) -> IpcTablePage:
        """Compute one Quotation Preview page as native Arrow IPC."""

        input_snapshot: _QueryInputSnapshot | None = None
        try:
            async with self._analyses.successful_record_context(
                user_id,
                workspace_id,
                analysis_id,
                allow_closing=False,
            ) as (lease, record):
                if not isinstance(record.request, QuotationAnalysisRequest):
                    raise AnalysisKindMismatchError(
                        "Quotation Preview requires a Quotation Analysis"
                    )
                if record.result_payload is None:
                    raise AnalysisCorruptError("Analysis data is corrupt")
                try:
                    QuotationStoredResult.model_validate(record.result_payload)
                except ValidationError as exc:
                    raise AnalysisCorruptError("Analysis data is corrupt") from exc
                input_snapshot = await self._create_query_snapshot(lease, record)
                request = record.request.model_copy(deep=True)
                await self._artifacts.ensure_available(lease, record)

            snapshot_node = await self._run_sync(
                load_snapshot_node,
                input_snapshot.path,
                request.node_id,
            )
            page = await compute_quotation_page(
                snapshot_node.to_node(),
                request.column,
                resolve_quotation_engine(request.engine, self._settings),
                page=query.page,
                page_size=query.page_size,
                sort_by=query.sort_by,
                descending=query.descending,
                quotation_service_max_batch_size=(
                    self._settings.quotation_service_max_batch_size
                ),
                extract_remote_fn=self._quotation_client.extract,
                run_blocking=self._run_sync,
            )
            return IpcTablePage(
                content=encode_ipc_stream(page.frame),
                has_next=page.has_next,
                total_rows=page.total_source_rows,
            )
        finally:
            with anyio.CancelScope(shield=True):
                if input_snapshot is not None:
                    await self._cleanup_query_snapshot(input_snapshot)

    async def quotation_progress_page(
        self,
        user_id: str,
        workspace_id: uuid.UUID,
        analysis_id: uuid.UUID,
        query: QuotationPreviewQuery,
    ) -> IpcTablePage:
        """The rows a running Quotation Run has found so far (issue 381)."""

        running = await self._analyses.running_quotation_run(
            user_id, workspace_id, analysis_id
        )
        if running is None:
            raise ArtifactGoneError("The Quotation Run is no longer running")
        request, input_dir, parts_dir = running

        def compute() -> tuple[pl.DataFrame, bool, int]:
            source = load_snapshot_node(input_dir, request.node_id)
            return quotation_progress_page(
                source.data,
                request.column,
                read_parts(parts_dir),
                page=query.page,
                page_size=query.page_size,
            )

        try:
            frame, has_next, checked = await self._run_sync(compute)
        except OSError as exc:
            raise ArtifactGoneError("The Quotation Run is no longer running") from exc
        return IpcTablePage(
            content=encode_ipc_stream(frame),
            has_next=has_next,
            total_rows=checked,
        )

    async def topic_color_groups(
        self,
        user_id: str,
        workspace_id: uuid.UUID,
        analysis_id: uuid.UUID,
        query: TopicColorGroupsQuery,
    ) -> TopicColorGroups:
        """Group a single-corpus Topic projection by a live metadata column.

        Values are read from the source Data Block now, not from the run's
        snapshot, so columns added after the run (for example annotations)
        qualify. Data Block Edits never change rows, but a Join made before
        0.7.11 has no fixed row order, so the documents are checked against the
        run's fingerprint before its row indices are used (issue 319).
        """

        async with self._analyses.successful_record_context(
            user_id,
            workspace_id,
            analysis_id,
            allow_closing=False,
        ) as (lease, record):
            if record.request.kind != "topic_modeling" or record.result_payload is None:
                raise AnalysisKindMismatchError(
                    "Metadata colours require a Topic Modeling Analysis"
                )
            try:
                stored = TopicModelingStoredResult.model_validate(record.result_payload)
            except ValidationError as exc:
                raise AnalysisCorruptError("Analysis data is corrupt") from exc
            if len(stored.sources) != 1:
                raise InvalidInputError(
                    "Metadata colours are available for single-corpus results only"
                )
            source = stored.sources[0]
            node = lease.workspace.nodes.get(source.node_id)
            if node is None:
                raise NodeNotFoundError("The source Data Block is no longer available")
            context_path = _topic_context_path(lease, record, stored)
            fingerprints = stored.projection_context.source_document_fingerprints
            frame = await self._run_sync(
                _topic_color_frame,
                node.data,
                source.text_column,
                stored.projection_context.source_row_indices[0],
                fingerprints[0] if fingerprints else None,
            )
        return await self._run_sync(
            _topic_color_groups,
            stored,
            query,
            frame,
            source.text_column,
            context_path,
        )

    async def topic_segments(
        self,
        user_id: str,
        workspace_id: uuid.UUID,
        analysis_id: uuid.UUID,
        query: TopicSegmentsQuery,
    ) -> TopicSegmentsPage:
        """One page of a Topic's example segments, most typical or random (issue 353).

        Segments and their similarity to the Topic's centre come from the
        run's projection context; their text and their documents' metadata
        are read from the live source Data Blocks, checked against the run's
        fingerprints as for metadata colours (issue 319).
        """

        async with self._analyses.successful_record_context(
            user_id,
            workspace_id,
            analysis_id,
            allow_closing=False,
        ) as (lease, record):
            stored, context_path = _topic_run(lease, record)
            seed = int(getattr(record.request, "random_seed", 0))
            sources = _topic_sources(lease, stored)
            group_values = None
            if query.group_column is not None:
                if len(sources) != 1:
                    raise InvalidInputError(
                        "Colour by groups are available for single-corpus results only"
                    )
                group_values = await self._run_sync(
                    _topic_group_values,
                    sources[0],
                    query.group_column,
                )
            segments = await self._run_sync(
                _topic_segment_similarities,
                context_path,
                query.cluster_count,
                query.topic_id,
            )
            allowed = _topic_allowed_documents(stored, query, group_values)
            ordered = order_topic_segments(
                segments,
                # Ungrouped has no centre to rank by: random, seeded (issue 362).
                order="random" if query.topic_id == UNGROUPED_TOPIC_ID else query.order,
                seed=seed,
                one_per_document=query.one_per_document,
                allowed_documents=allowed,
            )
            start = (query.page - 1) * query.page_size
            page_segments = ordered[start : start + query.page_size]
            documents = await self._run_sync(
                _topic_documents,
                sources,
                stored,
                sorted({segment.document_index for segment in page_segments}),
            )
        percentiles = typicality_percentiles(segments)
        outside = segments_outside_topic_range(segments)
        items = []
        for segment in page_segments:
            document = documents[segment.document_index]
            items.append(
                TopicSegmentItem(
                    segment_index=segment.segment_index,
                    document_index=segment.document_index,
                    corpus_index=document.corpus_index,
                    node_id=document.node_id,
                    row_index=document.row_index,
                    start=segment.start,
                    end=segment.end,
                    text=document.text[segment.start : segment.end],
                    similarity=segment.similarity,
                    typicality=percentiles.get(segment.segment_index),
                    joined=segment.joined,
                    outside_topic_range=segment.segment_index in outside,
                    metadata=document.metadata,
                )
            )
        return TopicSegmentsPage(
            topic_id=query.topic_id,
            segment_count=len(segments),
            document_count=len({segment.document_index for segment in segments}),
            matching_count=len(ordered),
            has_similarity=bool(segments) and segments[0].similarity is not None,
            page=query.page,
            page_size=query.page_size,
            metadata_columns=shared_columns(
                [source.metadata_columns for source in sources]
            ),
            items=items,
        )

    async def topic_document(
        self,
        user_id: str,
        workspace_id: uuid.UUID,
        analysis_id: uuid.UUID,
        query: TopicDocumentQuery,
    ) -> TopicDocument:
        """One document of a Topic run with every segment's Topic (issue 353)."""

        async with self._analyses.successful_record_context(
            user_id,
            workspace_id,
            analysis_id,
            allow_closing=False,
        ) as (lease, record):
            stored, context_path = _topic_run(lease, record)
            sources = _topic_sources(lease, stored)
            documents = await self._run_sync(
                _topic_documents, sources, stored, [query.document_index]
            )
            spans = await self._run_sync(
                _topic_document_spans,
                context_path,
                query.cluster_count,
                query.document_index,
            )
        document = documents[query.document_index]
        return TopicDocument(
            document_index=query.document_index,
            corpus_index=document.corpus_index,
            node_id=document.node_id,
            node_name=document.node_name,
            row_index=document.row_index,
            text=document.text,
            spans=[
                TopicDocumentSpan(start=start, end=end, topic_id=topic_id)
                for start, end, topic_id in spans
            ],
            metadata=document.metadata,
        )

    async def query(
        self,
        user_id: str,
        workspace_id: uuid.UUID,
        analysis_id: uuid.UUID,
        query: AnalysisResultQuery | None,
        *,
        allow_closing: bool,
    ) -> ResultMaterialization:
        """Return one typed projection after releasing the Workspace gate."""

        input_snapshot: _QueryInputSnapshot | None = None
        # Labels this Preview already received, kept with its Tab.
        known_preview_labels: dict[int, str | None] = {}
        known_preview_notes: dict[int, str] = {}
        try:
            async with self._analyses.successful_record_context(
                user_id,
                workspace_id,
                analysis_id,
                allow_closing=allow_closing,
            ) as (lease, record):
                kind = record.request.kind
                stored_model = ANALYSIS_STORED_RESULT_MODELS.get(kind)
                if stored_model is None or record.result_payload is None:
                    raise AnalysisCorruptError("Analysis data is corrupt")
                try:
                    stored = stored_model.model_validate(record.result_payload)
                except ValidationError as exc:
                    raise AnalysisCorruptError("Analysis data is corrupt") from exc
                if isinstance(stored, PublishedDataBlockStoredResult):
                    if query is not None:
                        raise AnalysisKindMismatchError(
                            "Child Analysis Results do not accept queries"
                        )
                    await self._artifacts.ensure_available(lease, record)
                    return ResultMaterialization(kind=kind, value=stored)
                if isinstance(stored, SequentialStoredResult):
                    if query is not None:
                        raise AnalysisKindMismatchError(
                            "Complete Analysis Results do not accept queries"
                        )
                    await self._artifacts.ensure_available(lease, record)
                    return ResultMaterialization(
                        kind=kind,
                        value=_SequentialResultBody(
                            table=stored.table,
                            source=stored.source,
                        ),
                    )
                if isinstance(
                    stored,
                    TokenFrequencyStoredResult | AnnotationRunAllStoredResult,
                ):
                    if query is not None:
                        raise AnalysisKindMismatchError(
                            "Complete Analysis Results do not accept queries"
                        )
                    await self._artifacts.ensure_available(lease, record)
                    return ResultMaterialization(kind=kind, value=stored)
                if isinstance(
                    stored,
                    ConcordanceRunAllStoredResult
                    | QuotationRunAllStoredResult
                    | DataBlockCreationStoredResult,
                ):
                    if query is not None:
                        raise AnalysisKindMismatchError(
                            "Run All Results do not accept Preview queries"
                        )
                    await self._artifacts.ensure_available(lease, record)
                    return ResultMaterialization(kind=kind, value=stored)
                if query is None and isinstance(stored, PreviewReadyStoredResult):
                    return ResultMaterialization(kind=kind, value=stored)
                effective_query = query or _default_query(kind)
                if effective_query.kind != kind:
                    raise AnalysisKindMismatchError(
                        "Result query kind does not match the Analysis"
                    )
                request = record.request.model_copy(deep=True)
                await self._artifacts.ensure_available(lease, record)

                if isinstance(
                    effective_query,
                    ConcordanceResultQuery | AnnotationResultQuery,
                ):
                    input_snapshot = await self._create_query_snapshot(lease, record)
                if isinstance(effective_query, AnnotationResultQuery):
                    tab = lease.workspace.tabs.get(record.tab_id)
                    kept = (
                        tab.settings.preview_labels
                        if tab is not None
                        and isinstance(tab.settings, AnnotationTabSettings)
                        else None
                    )
                    if kept is not None and kept.analysis_id == record.id:
                        known_preview_labels = dict(kept.labels)
                        known_preview_notes = dict(kept.notes)

            if isinstance(effective_query, TopicModelingResultQuery):
                topic_stored = TopicModelingStoredResult.model_validate(stored)
                context_path = _topic_context_path(lease, record, topic_stored)
                payload = await self._run_sync(
                    _query_topics,
                    topic_stored,
                    effective_query,
                    context_path,
                    self._topic_projection_cache,
                    user_id,
                    workspace_id,
                    analysis_id,
                )
                return ResultMaterialization(
                    kind=kind,
                    value=_RESULT_ADAPTER.validate_python(payload),
                )
            if isinstance(effective_query, ConcordanceResultQuery) and isinstance(
                request,
                ConcordanceAnalysisRequest,
            ):
                if input_snapshot is None:
                    raise RuntimeError("Concordance query input was not prepared")
                payload = await self._run_sync(
                    _query_concordance_snapshot,
                    input_snapshot.path,
                    request,
                    effective_query,
                    str(tokens_cache_path(self._cache_root(user_id))),
                )
                return ResultMaterialization(
                    kind=kind,
                    value=_RESULT_ADAPTER.validate_python(payload),
                )
            if isinstance(effective_query, AnnotationResultQuery) and isinstance(
                request,
                AnnotationAnalysisRequest,
            ):
                if input_snapshot is None:
                    raise RuntimeError("Annotation query input was not prepared")
                annotation_request = request
                annotation_query = effective_query

                async def credential() -> str | None:
                    resolved = await self._credentials.resolve_annotation_provider(
                        annotation_request,
                        supplied=annotation_query.api_key,
                    )
                    # A server AI provider's Preview is bound to this user.
                    return await server_ai.bind_credential(resolved, user_id, "preview")

                payload, new_labels, new_notes = await _query_annotation_snapshot(
                    input_snapshot.path,
                    request,
                    effective_query,
                    credential,
                    known_preview_labels,
                    known_preview_notes,
                )
                if new_labels:
                    try:
                        await self._analyses.save_annotation_preview_labels(
                            user_id, workspace_id, analysis_id, new_labels, new_notes
                        )
                    except Exception:  # noqa: BLE001 - the page is shown regardless
                        logger.warning(
                            "Annotation Preview labels were not kept analysis_id=%s",
                            analysis_id,
                            exc_info=True,
                        )
                return ResultMaterialization(
                    kind=kind,
                    value=_RESULT_ADAPTER.validate_python(payload),
                )
            raise AnalysisKindMismatchError(
                "Result query kind does not match the Analysis"
            )
        finally:
            with anyio.CancelScope(shield=True):
                if input_snapshot is not None:
                    await self._cleanup_query_snapshot(input_snapshot)

    async def _create_query_snapshot(
        self,
        lease: WorkspaceLease,
        record: AnalysisRecord,
    ) -> _QueryInputSnapshot:
        if record.query_snapshot is None:
            raise AnalysisResultUnavailableError(
                "Analysis Result query input is unavailable"
            )
        reservation = await self._storage_admission.acquire_transient(
            self._settings.max_analysis_storage_bytes
        )
        root = self._query_root / f"query-{uuid.uuid4()}"
        snapshot = root / "input"
        try:
            await self._run_sync(
                partial(
                    clone_worker_input_snapshot,
                    lease.path / record.query_snapshot.relative_path,
                    snapshot,
                    max_snapshot_bytes=self._settings.max_analysis_storage_bytes,
                )
            )
            return _QueryInputSnapshot(snapshot, root, reservation)
        except (FileNotFoundError, NotADirectoryError, ValueError) as exc:
            with anyio.CancelScope(shield=True):
                await self._run_sync(_remove_query_root, root)
                await reservation.release()
            raise AnalysisResultUnavailableError(
                "Analysis Result query input is unavailable"
            ) from exc
        except BaseException:
            with anyio.CancelScope(shield=True):
                await self._run_sync(_remove_query_root, root)
                await reservation.release()
            raise

    async def _cleanup_query_snapshot(self, snapshot: _QueryInputSnapshot) -> None:
        try:
            await self._run_sync(_remove_query_root, snapshot.root)
        finally:
            await snapshot.reservation.release()

    async def _run_sync(
        self,
        function: Callable[..., T],
        *args: object,
    ) -> T:
        return await run_sync_in_worker_thread(
            partial(function, *args),
            abandon_on_cancel=False,
            limiter=self._limiter,
        )


def _default_query(kind: str) -> AnalysisResultQuery:
    if kind == "topic_modeling":
        return TopicModelingResultQuery()
    if kind == "concordance":
        return ConcordanceResultQuery()
    if kind == "annotation":
        return AnnotationResultQuery()
    raise AnalysisCorruptError("Analysis data is corrupt")



def _projected_table_source(
    stored: BaseModel,
    table_id: str,
) -> RunAllSourceTable[StoredArtifactIdentity]:
    source = None
    if isinstance(stored, ConcordanceRunAllStoredResult):
        source = stored.source
    elif isinstance(stored, QuotationRunAllStoredResult):
        source = stored.source
    if (
        source is None
        or not isinstance(source.table, ProjectedTableIdentity)
        or source.table.table_id != table_id
    ):
        raise ArtifactGoneError("Analysis Result table is unavailable")
    return source


def _projected_artifact_lazyframe(
    path: Path,
    kind: str,
    row_unit: str,
) -> pl.LazyFrame:
    if row_unit not in {"documents", "matches"}:
        raise InvalidInputError("Result row unit is invalid")
    frame = pl.scan_parquet(path)
    if row_unit == "documents":
        return frame
    if kind == "concordance_run_all":
        return frame.explode("concordance", empty_as_null=True).unnest("concordance")
    if kind == "quotation_run_all":
        # Prefix the quote fields before unnesting so a source column such as
        # `speaker` cannot clash (issue 283).
        return prefix_quote_struct_fields(
            frame.explode("quotation", empty_as_null=True)
        ).unnest("quotation")
    raise AnalysisKindMismatchError("Analysis Result table is not projected")


DOCUMENT_BAND_COLUMN = "__wordflow_document_band"
"""0 or 1, flipping whenever a match row's source document changes (#268)."""


def _projected_artifact_page(
    path: Path,
    kind: str,
    row_unit: str,
    document_column: str,
    metadata_columns: list[str],
    analysis_columns: list[str],
    page: int,
    page_size: int,
    sort_by: str | None,
    descending: bool,
    case_sensitive: bool = True,
) -> IpcTablePage:
    """Return one document or match page from a materialized Result artifact.

    Used by: ``AnalysisResultService.projected_table_page`` for Concordance and
    Quotation Review tables. Concordance match rows may sort by any public scalar
    artifact field because Run All has already materialized the complete Result;
    the other projections retain their narrower source-column contract.

    Flow: validate the requested public sort field, apply either that direct sort
    or the projection's deterministic default order, then collect one Arrow page.
    """

    if page < 1 or page_size < 1:
        raise InvalidInputError("Page and page size must be positive")
    frame = _projected_artifact_lazyframe(path, kind, row_unit)
    schema = frame.collect_schema()
    concordance_match_projection = (
        kind == "concordance_run_all" and row_unit == "matches"
    )
    # Nested and Object columns are never sortable, for every projection, so
    # the table offers exactly what Add to Project accepts (issue 288).
    candidates = (
        {document_column, *metadata_columns, *analysis_columns}
        if concordance_match_projection
        else {document_column, *metadata_columns}
    )
    sortable_columns = {
        column
        for column in candidates
        if column in schema
        and not schema[column].is_nested()
        and schema[column] != pl.Object
    }
    if sort_by is not None and sort_by not in sortable_columns:
        raise InvalidInputError("Result sort column not found")

    # One order shared with Add to Project (issue 275); ties and case rules
    # are documented in analysis/result_sort.py (issues 266, 267, 274).
    frame = sort_result_rows(
        frame,
        schema,
        concordance=kind == "concordance_run_all",
        matches=row_unit == "matches",
        sort_by=sort_by,
        descending=descending,
        case_sensitive=case_sensitive,
    )
    if concordance_match_projection and "__wordflow_source_row_id" in schema:
        # Rows alternate bands by source document (#268), computed over the
        # whole sorted Result so bands carry across page boundaries.
        source_row = pl.col("__wordflow_source_row_id")
        frame = frame.with_columns(
            ((source_row != source_row.shift(1)).fill_null(True).cum_sum() - 1)
            .mod(2)
            .cast(pl.UInt8)
            .alias(DOCUMENT_BAND_COLUMN)
        )
    page_frame = frame.slice((page - 1) * page_size, page_size + 1).collect()
    has_next = page_frame.height > page_size
    return IpcTablePage(
        content=encode_ipc_stream(page_frame.head(page_size)),
        has_next=has_next,
    )


def _projected_artifact_schema(path: Path, kind: str, row_unit: str) -> bytes:
    schema = _projected_artifact_lazyframe(path, kind, row_unit).collect_schema()
    return encode_schema_stream(schema)


def _concordance_document_projection_page(
    path: Path,
    document_column: str,
    metadata_columns: list[str],
    query: ConcordanceDocumentProjectionQuery,
) -> IpcTablePage:
    frame = filter_concordance_documents(
        pl.scan_parquet(path),
        document_column=document_column,
        excluded_matched_texts=query.excluded_matched_texts,
        bin_count=query.bin_count,
        selected_bins=query.selected_bins,
    )
    schema = frame.collect_schema()
    sortable_columns = {document_column, *metadata_columns}
    if query.sort_by is not None and query.sort_by not in sortable_columns:
        raise InvalidInputError("Result sort column not found")
    # Empty values sort last in both directions; ties keep reading order (issue 317).
    keys: list[pl.Expr] = []
    descending: list[bool] = []
    if query.sort_by is not None and query.sort_by in schema:
        keys.append(empty_last_key(query.sort_by, schema[query.sort_by]))
        descending.append(query.descending)
    if "__wordflow_source_row_id" in schema:
        keys.append(pl.col("__wordflow_source_row_id"))
        descending.append(False)
    if keys:
        frame = frame.sort(keys, descending=descending, nulls_last=True)
    total_rows = frame.select(pl.len()).collect().item()
    page_frame = frame.slice(
        (query.page - 1) * query.page_size, query.page_size + 1
    ).collect()
    return IpcTablePage(
        content=encode_ipc_stream(page_frame.head(query.page_size)),
        has_next=page_frame.height > query.page_size,
        total_rows=total_rows,
    )


def _concordance_density(
    path: Path,
    document_column: str,
) -> ConcordanceDensityResult:
    rows = (
        pl.scan_parquet(path)
        .select(document_column, "concordance")
        .collect()
        .to_dicts()
    )
    series: dict[str, list[int]] = {}
    match_count = 0
    for row in rows:
        document = str(row.get(document_column) or "")
        document_length = max(len(document), 1)
        for match in row.get("concordance") or []:
            if not isinstance(match, dict):
                continue
            label = str(match.get(CONC_MATCHED_TEXT_COLUMN) or "")
            start_index = int(match.get(CONC_START_IDX_COLUMN) or 0)
            bin_index = min(99, max(0, start_index * 100 // document_length))
            counts = series.setdefault(label, [0] * 100)
            counts[bin_index] += 1
            match_count += 1
    return ConcordanceDensityResult(
        document_count=len(rows),
        match_count=match_count,
        series=[
            {"label": label, "counts": counts}
            for label, counts in sorted(series.items())
        ],
    )


def _sort_rows(
    rows: list[dict[str, JsonData]],
    *,
    sort_by: str | None,
    descending: bool,
    columns: set[str],
) -> list[dict[str, JsonData]]:
    """Sort a complete JSON result with empty values last in both directions (issue 317)."""

    if sort_by is not None:
        if sort_by not in columns:
            raise InvalidInputError("Result sort column not found")
        present = [row for row in rows if not _is_empty_json(row.get(sort_by))]
        missing = [row for row in rows if _is_empty_json(row.get(sort_by))]
        present.sort(
            key=lambda row: _json_sort_key(row[sort_by]),
            reverse=descending,
        )
        rows = [*present, *missing]
    return rows


def _is_empty_json(value: JsonData | None) -> bool:
    """Missing, NaN, or blank text: Wordflow's one meaning of empty."""

    if value is None:
        return True
    if isinstance(value, float):
        return math.isnan(value)
    return isinstance(value, str) and not value.strip()


def _json_sort_key(value: JsonData) -> tuple[int, int | float | str]:
    """Order one non-null JSON scalar without stringifying numeric values."""

    if isinstance(value, bool):
        return 0, int(value)
    if isinstance(value, int | float):
        return 1, value
    if isinstance(value, str):
        return 2, value
    return 3, json.dumps(value, sort_keys=True, separators=(",", ":"))


def _query_topics(
    stored: TopicModelingStoredResult,
    query: TopicModelingResultQuery,
    context_path: Path | None,
    projection_cache: TopicProjectionBasisCache | None,
    user_id: str,
    workspace_id: uuid.UUID,
    analysis_id: uuid.UUID,
) -> dict[str, JsonData]:
    requested_count = query.cluster_count
    # The stored Result holds every Topic the run found.
    natural_count = stored.clustering.default_cluster_count
    starting_count = _starting_topic_count(natural_count, context_path)
    applied_count = starting_count if requested_count is None else requested_count
    minimum = stored.clustering.min_cluster_count
    maximum = stored.clustering.max_cluster_count
    if applied_count < minimum or applied_count > maximum:
        raise InvalidClusterCountError(
            "Number of clusters is outside the supported range",
            details={
                "min_cluster_count": minimum,
                "max_cluster_count": maximum,
                "default_cluster_count": starting_count,
            },
        )
    requested_top_n = query.top_n_topics
    try:
        inclusion = topic_inclusion_descriptor(applied_count, requested_top_n)
    except ValueError as exc:
        bounds = topic_inclusion_descriptor(applied_count)
        raise InvalidTopicTopNError(
            "Top topics per row is outside the supported range",
            details={
                "min_top_n_topics": bounds["min_top_n_topics"],
                "max_top_n_topics": bounds["max_top_n_topics"],
                "default_top_n_topics": bounds["default_top_n_topics"],
                "cluster_count": applied_count,
            },
        ) from exc
    applied_top_n = int(inclusion["top_n_topics"])
    effective = stored
    needs_projection = (
        applied_count != natural_count
        or applied_top_n != stored.topic_inclusion.top_n_topics
    )
    if needs_projection:
        if context_path is None or not context_path.is_file():
            raise ArtifactGoneError("Topic projection context is unavailable")
        try:
            metadata = context_path.stat()
        except OSError as exc:
            raise ArtifactGoneError(
                "Topic projection context is unavailable"
            ) from exc
        try:
            cache_key = TopicProjectionCacheKey(
                user_id=user_id,
                workspace_id=workspace_id,
                analysis_id=analysis_id,
                context_path=str(context_path.resolve()),
                context_inode=metadata.st_ino,
                context_size=metadata.st_size,
                context_mtime_ns=metadata.st_mtime_ns,
                cluster_count=applied_count,
            )

            def build_basis() -> bytes:
                try:
                    context_bytes = context_path.read_bytes()
                except OSError as exc:
                    raise ArtifactGoneError(
                        "Topic projection context is unavailable"
                    ) from exc
                basis = project_rust_topic_projection_basis(
                    projection_context=context_bytes,
                    cluster_count=applied_count,
                    corpus_sizes=stored.corpus_sizes,
                )
                return encode_topic_projection_basis(basis)

            basis_bytes = (
                projection_cache.get_or_build(cache_key, build_basis)
                if projection_cache is not None
                else build_basis()
            )
            projection = build_topic_projection_payload(
                basis=decode_topic_projection_basis(basis_bytes),
                node_infos=[
                    TopicNodeInfo(
                        node_id=source.node_id,
                        node_name=source.node_name,
                        text_column=source.text_column,
                        original_columns=tuple(source.original_columns),
                    )
                    for source in stored.sources
                ],
                corpus_sizes=stored.corpus_sizes,
                top_n_topics=applied_top_n,
            )
            effective = TopicModelingStoredResult.model_validate(
                {
                    **stored.model_dump(mode="json"),
                    "topics": projection["topics"],
                    "topic_inclusion": projection["topic_inclusion"],
                    "clustering": {
                        **stored.clustering.model_dump(mode="json"),
                        "cluster_count": applied_count,
                    },
                }
            )
        except ArtifactGoneError:
            raise
        except Exception as exc:
            raise AnalysisCorruptError("Topic projection context is corrupt") from exc
    # Which natural Topics each shown Topic holds, so a name given to a Topic
    # stays with that group when the Topics slider renumbers Topics (issue 366).
    # None when they cannot be read: then Topics cannot be named at this count.
    leaves = _topic_leaves(context_path, applied_count, natural_count)
    effective = effective.model_copy(
        update={
            # The count a Result opens at, which the client treats as the default.
            "clustering": effective.clustering.model_copy(
                update={"default_cluster_count": starting_count}
            ),
            "topics": [
                topic.model_copy(
                    update={"leaves": None if leaves is None else leaves.get(topic.id)}
                )
                for topic in effective.topics
            ]
        }
    )
    payload = cast(
        dict[str, JsonData],
        effective.model_dump(mode="json", exclude={"projection_context"}),
    )
    rows = [
        cast(dict[str, JsonData], topic.model_dump(mode="json"))
        for topic in effective.topics
    ]
    if query.topic_ids is not None:
        selected = set(query.topic_ids)
        rows = [row for row in rows if row.get("id") in selected]
    columns = (
        set(rows[0])
        if rows
        else set(type(effective.topics[0]).model_fields)
        if effective.topics
        else set()
    )
    rows = _sort_rows(
        rows,
        sort_by=query.sort_by,
        descending=query.descending,
        columns=columns,
    )
    payload["kind"] = "topic_modeling"
    payload["topics"] = cast(JsonData, rows)
    payload["query"] = cast(JsonData, query.model_dump(mode="json"))
    return payload


@dataclass(frozen=True)
class _TopicSource:
    """One source Data Block of a Topic run, read live (issue 353)."""

    corpus_index: int
    node_id: uuid.UUID
    node_name: str
    data: pl.LazyFrame
    text_column: str
    row_indices: list[int]
    fingerprint: str | None
    metadata_columns: list[str]


@dataclass(frozen=True)
class _TopicDocument:
    corpus_index: int
    node_id: uuid.UUID
    node_name: str
    row_index: int
    text: str
    metadata: dict[str, str | None]


def _topic_run(
    lease: WorkspaceLease, record: AnalysisRecord
) -> tuple[TopicModelingStoredResult, Path]:
    if record.request.kind != "topic_modeling" or record.result_payload is None:
        raise AnalysisKindMismatchError("Topic examples require a Topic Modeling Analysis")
    try:
        stored = TopicModelingStoredResult.model_validate(record.result_payload)
    except ValidationError as exc:
        raise AnalysisCorruptError("Analysis data is corrupt") from exc
    context_path = _topic_context_path(lease, record, stored)
    if context_path is None or not context_path.is_file():
        raise ArtifactGoneError("Topic projection context is unavailable")
    return stored, context_path


def _topic_sources(
    lease: WorkspaceLease, stored: TopicModelingStoredResult
) -> list[_TopicSource]:
    fingerprints = stored.projection_context.source_document_fingerprints
    sources = []
    for index, source in enumerate(stored.sources):
        node = lease.workspace.nodes.get(source.node_id)
        if node is None:
            raise NodeNotFoundError("The source Data Block is no longer available")
        sources.append(
            _TopicSource(
                corpus_index=index,
                node_id=source.node_id,
                node_name=node.name,
                data=node.data,
                text_column=source.text_column,
                row_indices=stored.projection_context.source_row_indices[index],
                fingerprint=fingerprints[index] if fingerprints else None,
                metadata_columns=supported_metadata_columns(
                    node.data.collect_schema(), exclude=(source.text_column,)
                ),
            )
        )
    return sources


# Most Topics a Result opens with. A run with a low Min topic size can find
# thousands (2,238 in one case), which no bubble map shows legibly and which
# froze the desktop app while it laid them out. Larger runs open merged to
# this many; the Topics slider still reaches every Topic the run found.
TOPIC_STARTING_COUNT_LIMIT = 100


def _starting_topic_count(natural_count: int, context_path: Path | None) -> int:
    """The Topic count a Result opens at when the client names none.

    Every Topic the run found, up to TOPIC_STARTING_COUNT_LIMIT. Merging needs
    the clustering context, so without it the Result opens with every Topic.
    """

    if natural_count <= TOPIC_STARTING_COUNT_LIMIT:
        return natural_count
    if context_path is None or not context_path.is_file():
        return natural_count
    return TOPIC_STARTING_COUNT_LIMIT


def _topic_leaves(
    context_path: Path | None, cluster_count: int, natural_count: int
) -> dict[int, list[int]] | None:
    """Each shown Topic's natural Topics, from the run's segment table (issue 366).

    At the natural count every Topic is itself. Otherwise each segment's natural
    Topic is paired with its Topic at this count: both tables list the run's
    segments in the same order.
    """

    if cluster_count == natural_count:
        return {topic: [topic] for topic in range(natural_count)}
    if context_path is None or not context_path.is_file():
        return None
    try:
        identity = _context_identity(context_path)
        natural = _cached_segment_topics(identity, natural_count)
        projected = _cached_segment_topics(identity, cluster_count)
    except (OSError, ValueError):
        return None
    groups: dict[int, set[int]] = {}
    for (_, _, _, leaf), (_, _, _, topic) in zip(natural, projected, strict=True):
        if leaf >= 0 and topic >= 0:
            groups.setdefault(topic, set()).add(leaf)
    return {topic: sorted(group) for topic, group in groups.items()}


def _context_identity(path: Path) -> tuple[str, int, int]:
    status = path.stat()
    return str(path), status.st_mtime_ns, status.st_size


@lru_cache(maxsize=16)
def _cached_topic_segments(
    identity: tuple[str, int, int], cluster_count: int, topic_id: int
) -> tuple[TopicSegment, ...]:
    from polars_text.topic_projection import topic_segment_similarities

    rows = topic_segment_similarities(
        Path(identity[0]).read_bytes(), cluster_count, topic_id
    )
    return tuple(TopicSegment(*row) for row in rows)


@lru_cache(maxsize=4)
def _cached_segment_topics(
    identity: tuple[str, int, int], cluster_count: int
) -> tuple[tuple[int, int, int, int], ...]:
    from polars_text.topic_projection import project_topic_segments

    return tuple(project_topic_segments(Path(identity[0]).read_bytes(), cluster_count))


def _topic_segment_similarities(
    context_path: Path, cluster_count: int, topic_id: int
) -> tuple[TopicSegment, ...]:
    try:
        if topic_id == UNGROUPED_TOPIC_ID:
            # Ungrouped segments, with no similarity to rank by (issue 362).
            return tuple(
                TopicSegment(index, document, start, end, None)
                for index, (document, start, end, topic) in enumerate(
                    _cached_segment_topics(_context_identity(context_path), cluster_count)
                )
                if topic == UNGROUPED_TOPIC_ID
            )
        return _cached_topic_segments(_context_identity(context_path), cluster_count, topic_id)
    except OSError as exc:
        raise ArtifactGoneError("Topic projection context is unavailable") from exc
    except ValueError as exc:
        raise InvalidInputError(str(exc)) from exc


def _topic_document_spans(
    context_path: Path, cluster_count: int, document_index: int
) -> list[tuple[int, int, int]]:
    try:
        segments = _cached_segment_topics(_context_identity(context_path), cluster_count)
    except OSError as exc:
        raise ArtifactGoneError("Topic projection context is unavailable") from exc
    except ValueError as exc:
        raise InvalidInputError(str(exc)) from exc
    return [
        (start, end, topic)
        for document, start, end, topic in segments
        if document == document_index
    ]


def _topic_group_values(
    source: _TopicSource, column: str
) -> list[object]:
    """One Colour by column's values for the run's documents, in model order."""

    if column not in source.metadata_columns:
        raise InvalidInputError(f'Column "{column}" is not available to filter by')
    frame = source.data.select(source.text_column, column).collect()
    require_same_documents(frame, source.text_column, source.fingerprint)
    if source.row_indices and max(source.row_indices) >= frame.height:
        raise InvalidInputError(
            "The source Data Block no longer has the rows used by this run"
        )
    values = frame[column]
    if isinstance(values.dtype, (pl.Categorical, pl.Enum)):
        values = values.cast(pl.String)
    return values.gather(source.row_indices).to_list()


def _topic_allowed_documents(
    stored: TopicModelingStoredResult,
    query: TopicSegmentsQuery,
    group_values: list[object] | None,
) -> set[int] | None:
    allowed: set[int] | None = None
    if query.corpus_index is not None:
        if query.corpus_index >= len(stored.corpus_sizes):
            raise InvalidInputError("The run has no such Data Block")
        offset = sum(stored.corpus_sizes[: query.corpus_index])
        allowed = set(range(offset, offset + stored.corpus_sizes[query.corpus_index]))
    if group_values is not None:
        # The filter value is the group's label, as Colour by shows it.
        matching = {
            index
            for index, value in enumerate(group_values)
            if group_label(value) == query.group_value
        }
        allowed = matching if allowed is None else allowed & matching
    return allowed


def _metadata_text(value: object) -> str | None:
    if value is None:
        return None
    if isinstance(value, float) and math.isnan(value):
        return None
    return str(value)


def _topic_documents(
    sources: list[_TopicSource],
    stored: TopicModelingStoredResult,
    document_indices: list[int],
) -> dict[int, _TopicDocument]:
    """Text and metadata of the given documents (model order), read live and checked."""

    by_corpus: dict[int, list[tuple[int, int]]] = {}
    for document_index in document_indices:
        try:
            corpus, local = corpus_position(document_index, stored.corpus_sizes)
        except ValueError as exc:
            raise InvalidInputError(str(exc)) from exc
        by_corpus.setdefault(corpus, []).append((document_index, local))
    documents: dict[int, _TopicDocument] = {}
    for corpus, wanted in by_corpus.items():
        source = sources[corpus]
        frame = source.data.select(source.text_column, *source.metadata_columns).collect()
        require_same_documents(frame, source.text_column, source.fingerprint)
        for document_index, local in wanted:
            row = source.row_indices[local]
            if row >= frame.height:
                raise InvalidInputError(
                    "The source Data Block no longer has the rows used by this run"
                )
            values = frame.row(row, named=True)
            text = values.get(source.text_column)
            documents[document_index] = _TopicDocument(
                corpus_index=corpus,
                node_id=source.node_id,
                node_name=source.node_name,
                row_index=row,
                text="" if text is None else str(text),
                metadata={
                    column: _metadata_text(values.get(column))
                    for column in source.metadata_columns
                },
            )
    return documents


def _topic_context_path(
    lease: WorkspaceLease,
    record: AnalysisRecord,
    stored: TopicModelingStoredResult,
) -> Path | None:
    context_identity = stored.projection_context.artifact
    if context_identity is None:
        return None
    reference = next(
        (
            item
            for item in record.artifact_references
            if item.name == context_identity.name
        ),
        None,
    )
    if reference is None:
        return None
    return lease.path / "analyses" / str(record.id) / reference.relative_path


def _topic_color_frame(
    data: pl.LazyFrame,
    text_column: str,
    row_indices: list[int],
    fingerprint: str | None = None,
) -> pl.DataFrame:
    """Collect every non-text column for the model documents, in model order.

    Topic Coverage is left out: it cannot colour a Topic Map (issue 200).
    """

    columns = supported_metadata_columns(data.collect_schema(), exclude=(text_column,))
    if not columns:
        # A text-only Data Block has nothing to colour by; an empty selection
        # has no rows, which used to read as "rows missing" (issue 287).
        return pl.DataFrame()
    frame = data.select(text_column, *columns).collect()
    require_same_documents(frame, text_column, fingerprint)
    frame = frame.drop(text_column)
    if row_indices and max(row_indices) >= frame.height:
        raise InvalidInputError(
            "The source Data Block no longer has the rows used by this run"
        )
    return frame[row_indices]


def _category_order(values: pl.Series) -> list[str] | None:
    """A category column's order: its own, or A to Z when unordered (issue 318)."""

    if isinstance(values.dtype, pl.Enum):
        return values.dtype.categories.to_list()
    if isinstance(values.dtype, pl.Categorical):
        labels = values.cast(pl.String).drop_nulls().unique().to_list()
        return sorted(labels, key=natural_key)
    return None


def _topic_color_groups(
    stored: TopicModelingStoredResult,
    query: TopicColorGroupsQuery,
    frame: pl.DataFrame,
    text_column: str,
    context_path: Path | None,
) -> TopicColorGroups:
    minimum = stored.clustering.min_cluster_count
    maximum = stored.clustering.max_cluster_count
    if not minimum <= query.cluster_count <= maximum:
        raise InvalidClusterCountError(
            "Number of clusters is outside the supported range",
            details={
                "min_cluster_count": minimum,
                "max_cluster_count": maximum,
                "default_cluster_count": stored.clustering.default_cluster_count,
            },
        )
    try:
        topic_inclusion_descriptor(query.cluster_count, query.top_n_topics)
    except ValueError as exc:
        raise InvalidTopicTopNError(
            "Top topics per row is outside the supported range"
        ) from exc
    eligible = eligible_color_columns(frame, text_column)
    columns = list(eligible)
    value_counts = list(eligible.values())
    if query.column is None or query.cluster_count == 0:
        return TopicColorGroups(
            columns=columns,
            column_value_counts=value_counts,
            column=None,
            groups=[],
            topic_counts=[],
        )
    if query.column not in eligible:
        raise InvalidInputError(
            "Colour column must have 2 to 8 distinct values in this result"
        )
    if context_path is None or not context_path.is_file():
        raise ArtifactGoneError("Topic projection context is unavailable")
    try:
        context_bytes = context_path.read_bytes()
    except OSError as exc:
        raise ArtifactGoneError("Topic projection context is unavailable") from exc
    try:
        projection = _project_rust_topic_modeling(
            projection_context=context_bytes,
            cluster_count=query.cluster_count,
            document_count=frame.height,
        )
        grouped = group_topic_counts(
            frame[query.column].to_list(),
            projection["documents"],
            topic_count=query.cluster_count,
            top_n_topics=query.top_n_topics,
            category_order=_category_order(frame[query.column]),
        )
    except ValueError as exc:
        raise AnalysisCorruptError("Topic projection context is corrupt") from exc
    return TopicColorGroups.model_validate(
        {
            "columns": columns,
            "column_value_counts": value_counts,
            "column": query.column,
            **grouped,
        }
    )


def _query_concordance_snapshot(
    snapshot_dir: Path,
    request: ConcordanceAnalysisRequest,
    query: ConcordanceResultQuery,
    token_cache: str,
) -> dict[str, JsonData]:
    node_ids = [query.node_id] if query.node_id is not None else request.node_ids
    if any(node_id not in request.node_ids for node_id in node_ids):
        raise NodeNotFoundError("Analysis Result Data Block not found")
    request_payload = request.model_dump(mode="json", exclude={"kind"})
    sources: list[JsonData] = []
    for node_id in node_ids:
        snapshot = load_snapshot_node(snapshot_dir, node_id)
        column = request.node_columns[node_id]
        node_data = snapshot.data
        tokenization_column: str | None = None
        if request.search_mode == "tokens":
            node_data, tokenization_column = tokenize_lazyframe(
                data=node_data,
                source_column=column,
                model=request.node_tokenizer_models[node_id],
                cache_path=token_cache,
            )
        sources.append(
            cast(
                JsonData,
                {
                    "node_id": str(node_id),
                    "node_name": snapshot.name,
                    "result": compute_node_concordance_page(
                        {
                            "lf": node_data,
                            "column": column,
                            "label": snapshot.name,
                            "tokenization_column": tokenization_column,
                        },
                        request_payload,
                        page=query.page,
                        page_size=query.page_size,
                        sort_by=query.sort_by,
                        descending=query.descending,
                    ),
                },
            )
        )
    return cast(
        dict[str, JsonData],
        {
            "kind": "concordance",
            "result": {
                "variant": "queried",
                "sources": sources,
                "query": query.model_dump(mode="json"),
            },
        },
    )


async def _query_annotation_snapshot(
    snapshot_dir: Path,
    request: AnnotationAnalysisRequest,
    query: AnnotationResultQuery,
    credential: Callable[[], Awaitable[str | None]],
    known_labels: dict[int, str | None],
    known_notes: dict[int, str] | None = None,
) -> tuple[dict[str, JsonData], dict[int, str | None], dict[int, str]]:
    """One Preview page, and the labels and notes newly received for it.

    Rows whose labels the Preview already received are not sent again; a page
    whose rows all have them needs no provider request (or API key). A row's
    AI explanation (issue 430) is kept and shown with its label.
    """
    source = load_snapshot_node(snapshot_dir, request.node_id)
    schema = source.data.collect_schema()
    columns = [request.text_column, request.annotation_column]
    if request.correction_column is not None:
        columns.append(request.correction_column)
    for column in columns:
        if column not in schema:
            raise InvalidInputError("Annotation Preview column does not exist")
    start = (query.page - 1) * query.page_size
    total_rows = int(source.data.select(pl.len()).collect().item())
    page = (
        source.data.select(request.text_column, request.annotation_column)
        .slice(start, query.page_size)
        .collect()
    )
    texts = [
        str(value) if value is not None else ""
        for value in page.get_column(request.text_column).to_list()
    ]
    missing = [
        offset for offset in range(len(texts)) if start + offset not in known_labels
    ]
    new_labels: dict[int, str | None] = {}
    new_notes: dict[int, str] = {}
    if missing:
        received, received_notes = await _annotate_preview_rows(
            snapshot_dir,
            request,
            [texts[offset] for offset in missing],
            await credential(),
        )
        new_labels = {
            start + offset: received[position]
            for position, offset in enumerate(missing)
        }
        new_notes = {
            start + offset: received_notes[position]
            for position, offset in enumerate(missing)
            if position in received_notes
        }
    notes = {**(known_notes or {}), **new_notes}
    labels = [
        known_labels[start + offset]
        if start + offset in known_labels
        else new_labels[start + offset]
        for offset in range(len(texts))
    ]
    rows = cast(list[dict[str, JsonData]], page.to_dicts())
    payload = cast(
        dict[str, JsonData],
        {
            "kind": "annotation",
            "result": {
                "variant": "queried",
                "node_id": str(request.node_id),
                "page": query.page,
                "page_size": query.page_size,
                "total_rows": total_rows,
                "rows": rows,
                "labels": [
                    {"row_index": start + offset, "label": label}
                    | (
                        {"note": notes[start + offset]}
                        if start + offset in notes
                        else {}
                    )
                    for offset, label in enumerate(labels)
                ],
                "query": query.model_dump(mode="json", exclude={"api_key"}),
            },
        },
    )
    return payload, new_labels, new_notes


async def _annotate_preview_rows(
    snapshot_dir: Path,
    request: AnnotationAnalysisRequest,
    texts: list[str],
    credential: str | None,
) -> tuple[dict[int, str | None], dict[int, str]]:
    """Classify Preview texts with the request's examples.

    Returns the labels by position, and the AI explanations for the positions
    that have one.
    """

    examples = []
    if request.example_node_id is not None:
        assert request.example_text_column is not None
        assert request.example_annotation_column is not None
        example = load_snapshot_node(snapshot_dir, request.example_node_id)
        example_frame = example.data.select(
            request.example_text_column,
            request.example_annotation_column,
        ).collect()
        examples = prepare_annotation_examples(
            example_frame.iter_rows(),
            max_examples_per_class=request.max_examples_per_class,
            sampling_method=request.example_sampling_method,
            random_seed=request.example_random_seed,
        )
    try:
        labels, notes = await annotate_preview(
            request,
            credential,
            texts,
            examples,
        )
    except AnnotationAiError as exc:
        # Plain words for users; the provider's text is the cause (issue 205).
        message = provider_failure_message(exc.code, request.provider)
        if isinstance(exc, AnnotationContextLimitError):
            # One text on the page cannot fit: name the model and its window.
            message = text_too_long_message(request.model, exc.limit)
        raise AnnotationProviderError(
            exc.code,
            message,
            provider=request.provider,
            model=request.model,
        ) from exc
    return dict(enumerate(labels)), {
        position: note for position, note in enumerate(notes) if note is not None
    }


def _remove_query_root(root: Path) -> None:
    try:
        if root.is_dir() and not root.is_symlink():
            shutil.rmtree(root)
        elif root.exists() or root.is_symlink():
            root.unlink()
    except FileNotFoundError:
        return


__all__ = ["AnalysisResultService", "ResultMaterialization"]
