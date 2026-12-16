"""Service-level Data Block Edit metadata and history behavior."""

from __future__ import annotations

from contextlib import asynccontextmanager
from types import SimpleNamespace
from typing import Any, cast

import anyio
import polars as pl
import pytest
import uuid

from ldaca_wordflow.domain.workspace import Node, Workspace
from ldaca_wordflow.models.node_resources import (
    AddCategoryColumnNodeEditRequest,
    AnnotationClassesNodeEditRequest,
    DeleteColumnNodeEditRequest,
    CloneNodeCreateRequest,
    RenameColumnNodeEditRequest,
    SetCellNodeEditRequest,
    NodeUpdateRequest,
)
from ldaca_wordflow.services.nodes import NodeService
from ldaca_wordflow.services.node_operations import build_derived_node
from ldaca_wordflow.shared.errors import InvalidInputError


class _WorkspaceGate:
    def __init__(self, workspace: Workspace) -> None:
        self.workspace = workspace
        self.revision = 1

    @asynccontextmanager
    async def mutation_context(self, _user_id: str, _workspace_id: str):
        lease = SimpleNamespace(
            workspace=self.workspace,
            revision=self.revision,
            commit_requested=True,
        )
        yield lease
        if lease.commit_requested:
            self.revision += 1
            lease.revision = self.revision


def _service(workspace: Workspace) -> NodeService:
    return NodeService(
        cast(Any, _WorkspaceGate(workspace)),
        cast(Any, None),
        storage_admission=cast(Any, None),
        io_limiter=anyio.CapacityLimiter(2),
        max_storage_bytes=1,
    )


@pytest.mark.anyio
async def test_column_edits_change_document_without_changing_tokenizer() -> None:
    workspace = Workspace(name="metadata")
    node = workspace.add_node(
        Node(
            data=pl.DataFrame(
                {
                    "text": ["hello"],
                    "text_tokens": [["hello"]],
                    "other": [1],
                }
            ).lazy(),
            name="source",
            document="text",
            tokenizer_model="native:plain_words_en",
        )
    )
    service = _service(workspace)

    renamed_source, _revision, _report = await service.edit_with_report(
        "user",
        workspace.id,
        node.id,
        RenameColumnNodeEditRequest(column="text", new_name="body"),
    )
    assert renamed_source.document == "body"
    assert renamed_source.tokenizer_model == "native:plain_words_en"

    renamed_tokens, _revision, _report = await service.edit_with_report(
        "user",
        workspace.id,
        node.id,
        RenameColumnNodeEditRequest(
            column="text_tokens",
            new_name="tokens",
        ),
    )
    assert renamed_tokens.tokenizer_model == "native:plain_words_en"

    deleted_source, _revision, _report = await service.edit_with_report(
        "user",
        workspace.id,
        node.id,
        DeleteColumnNodeEditRequest(column="body"),
    )
    assert deleted_source.document is None
    assert deleted_source.tokenizer_model == "native:plain_words_en"

    restored_plan, _revision = await service.undo("user", workspace.id, node.id)
    assert "body" in node.data.collect_schema()
    assert restored_plan.document is None
    assert restored_plan.tokenizer_model == "native:plain_words_en"


@pytest.mark.anyio
async def test_document_and_tokenizer_patches_are_independent_and_clearable() -> None:
    workspace = Workspace(name="preferences")
    node = workspace.add_node(
        Node(
            data=pl.DataFrame({"text": ["hello"], "body": ["world"]}).lazy(),
            name="source",
            document="text",
            tokenizer_model="native:plain_words_en",
        )
    )
    service = _service(workspace)

    tokenizer_updated, _revision = await service.update(
        "user",
        workspace.id,
        node.id,
        NodeUpdateRequest(tokenizer_model="  lindera:jieba  "),
    )
    assert tokenizer_updated.document == "text"
    assert tokenizer_updated.tokenizer_model == "lindera:jieba"

    document_updated, _revision = await service.update(
        "user",
        workspace.id,
        node.id,
        NodeUpdateRequest(document="body"),
    )
    assert document_updated.document == "body"
    assert document_updated.tokenizer_model == "lindera:jieba"

    tokenizer_cleared, _revision = await service.update(
        "user",
        workspace.id,
        node.id,
        NodeUpdateRequest(tokenizer_model="   "),
    )
    assert tokenizer_cleared.document == "body"
    assert tokenizer_cleared.tokenizer_model is None


def test_clone_inherits_document_but_not_tokenizer_preference() -> None:
    workspace = Workspace(name="derived")
    source = workspace.add_node(
        Node(
            id=uuid.uuid4(),
            data=pl.DataFrame({"text": ["hello"]}).lazy(),
            name="source",
            document="text",
            tokenizer_model="native:plain_words_en",
        )
    )

    clone = build_derived_node(
        workspace,
        CloneNodeCreateRequest(source_node_id=source.id),
    )

    assert clone.document == "text"
    assert clone.tokenizer_model is None
    assert clone.name == "source_copy"  # issues 182 and 205


@pytest.mark.anyio
async def test_set_cell_is_identity_preserving_undoable_and_no_op_aware() -> None:
    workspace = Workspace(name="cells")
    node = workspace.add_node(
        Node(
            data=pl.DataFrame(
                {
                    "text": ["first", "second"],
                    "annotation": [None, None],
                },
                schema={"text": pl.String, "annotation": pl.String},
            ).lazy(),
            name="source",
        )
    )
    service = _service(workspace)

    edited, revision, _report = await service.edit_with_report(
        "user",
        workspace.id,
        node.id,
        SetCellNodeEditRequest(
            column="annotation",
            row_index=1,
            value="Relevant",
        ),
    )

    assert edited.id == node.id
    assert revision == 2
    assert node.data.collect()["annotation"].to_list() == [None, "Relevant"]
    assert node.can_undo is True

    no_op, no_op_revision, _report = await service.edit_with_report(
        "user",
        workspace.id,
        node.id,
        SetCellNodeEditRequest(
            column="annotation",
            row_index=1,
            value="Relevant",
        ),
    )

    assert no_op_revision == revision
    assert no_op.can_undo is True
    await service.undo("user", workspace.id, node.id)
    assert node.data.collect()["annotation"].to_list() == [None, None]
    assert node.can_undo is False


@pytest.mark.anyio
async def test_set_cell_rejects_missing_non_string_and_out_of_range_targets() -> None:
    workspace = Workspace(name="invalid cells")
    node = workspace.add_node(
        Node(
            data=pl.DataFrame(
                {"count": [1], "annotation": [None]},
                schema={"count": pl.Int64, "annotation": pl.String},
            ).lazy(),
            name="source",
        )
    )
    service = _service(workspace)

    for request in (
        SetCellNodeEditRequest(column="missing", row_index=0, value="x"),
        SetCellNodeEditRequest(column="count", row_index=0, value="x"),
        SetCellNodeEditRequest(column="annotation", row_index=2, value="x"),
    ):
        with pytest.raises(InvalidInputError):
            await service.edit_with_report("user", workspace.id, node.id, request)


@pytest.mark.anyio
async def test_new_category_column_takes_the_codebook_order_at_the_first_label() -> None:
    workspace = Workspace(name="category cells")
    node = workspace.add_node(
        Node(data=pl.DataFrame({"text": ["a", "b", "c"]}).lazy(), name="source")
    )
    service = _service(workspace)
    codebook = ["Low", "Medium", "High", "__scale__", "Not applicable"]

    await service.edit_with_report(
        "user", workspace.id, node.id, AddCategoryColumnNodeEditRequest(column="rating")
    )
    assert node.data.collect_schema()["rating"] == pl.Enum([])
    assert node.data.collect()["rating"].to_list() == [None, None, None]
    with pytest.raises(InvalidInputError, match="already exists"):
        await service.edit_with_report(
            "user", workspace.id, node.id, AddCategoryColumnNodeEditRequest(column="rating")
        )

    await service.edit_with_report(
        "user",
        workspace.id,
        node.id,
        SetCellNodeEditRequest(
            column="rating", row_index=1, value="High", category_order=codebook
        ),
    )

    # The whole Codebook, in its order, without the reserved settings rows.
    assert node.data.collect_schema()["rating"] == pl.Enum(
        ["Low", "Medium", "High", "Not applicable"]
    )
    assert node.data.collect()["rating"].to_list() == [None, "High", None]

    # Clearing a cell, and a blank value, leave the cell empty.
    for value in (None, "  "):
        await service.edit_with_report(
            "user",
            workspace.id,
            node.id,
            SetCellNodeEditRequest(column="rating", row_index=1, value=value),
        )
        assert node.data.collect()["rating"].to_list() == [None, None, None]


@pytest.mark.anyio
async def test_category_column_keeps_its_order_and_places_new_codes_by_the_codebook() -> None:
    workspace = Workspace(name="kept order")
    node = workspace.add_node(
        Node(
            data=pl.DataFrame(
                {"rating": ["High", "Low", "other"]},
                schema={"rating": pl.Enum(["High", "Low", "other"])},
            ).lazy(),
            name="source",
        )
    )
    service = _service(workspace)

    async def write(value: str, codebook: list[str] | None) -> list[str]:
        await service.edit_with_report(
            "user",
            workspace.id,
            node.id,
            SetCellNodeEditRequest(
                column="rating", row_index=0, value=value, category_order=codebook
            ),
        )
        dtype = node.data.collect_schema()["rating"]
        assert isinstance(dtype, pl.Enum)
        assert node.data.collect()["rating"].to_list() == [value, "Low", "other"]
        return dtype.categories.to_list()

    # A value already listed changes nothing, whatever the Codebook's order.
    assert await write("Low", ["Low", "Medium", "High"]) == ["High", "Low", "other"]
    # A new code goes in after the code above it in the Codebook.
    assert await write("Medium", ["Low", "Medium", "High"]) == [
        "High",
        "Low",
        "Medium",
        "other",
    ]
    # A value that is not a code goes last.
    assert await write("unsure", ["Low", "Medium", "High"]) == [
        "High",
        "Low",
        "Medium",
        "other",
        "unsure",
    ]
    # Without a Codebook the new value is simply added.
    assert (await write("new", None))[-1] == "new"


@pytest.mark.anyio
async def test_set_cell_writes_to_an_unordered_category_column() -> None:
    workspace = Workspace(name="unordered")
    node = workspace.add_node(
        Node(
            data=pl.DataFrame(
                {"label": ["a", None]}, schema={"label": pl.Categorical}
            ).lazy(),
            name="source",
        )
    )
    service = _service(workspace)

    await service.edit_with_report(
        "user",
        workspace.id,
        node.id,
        SetCellNodeEditRequest(column="label", row_index=1, value="b"),
    )

    assert node.data.collect_schema()["label"] == pl.Categorical
    assert node.data.collect()["label"].to_list() == ["a", "b"]


@pytest.mark.anyio
async def test_annotation_classes_preserve_extra_columns_and_commit_once() -> None:
    workspace = Workspace(name="classes")
    node = workspace.add_node(
        Node(
            data=pl.DataFrame(
                {
                    "class": ["support", "critical"],
                    "description": ["Supportive", "Critical"],
                    "code": [10, 20],
                }
            ).lazy(),
            name="classes",
        )
    )
    service = _service(workspace)

    edited, revision, _report = await service.edit_with_report(
        "user",
        workspace.id,
        node.id,
        AnnotationClassesNodeEditRequest(
            class_column="class",
            description_column="description",
            rows=[
                {"class": "support", "description": "Supports"},
                {"class": "critical", "description": "Criticises"},
                {"class": "neutral", "description": "Neither"},
            ],
        ),
    )

    assert edited.id == node.id
    assert revision == 2
    assert node.data.collect().to_dicts() == [
        {"class": "support", "description": "Supports", "code": 10},
        {"class": "critical", "description": "Criticises", "code": 20},
        {"class": "neutral", "description": "Neither", "code": None},
    ]
    assert node.can_undo is True

    await service.undo("user", workspace.id, node.id)
    assert node.data.collect().to_dicts() == [
        {"class": "support", "description": "Supportive", "code": 10},
        {"class": "critical", "description": "Critical", "code": 20},
    ]


@pytest.mark.anyio
async def test_identical_annotation_classes_create_no_checkpoint() -> None:
    workspace = Workspace(name="classes")
    node = workspace.add_node(
        Node(
            data=pl.DataFrame(
                {"class": ["support"], "description": ["Supportive"]}
            ).lazy(),
            name="classes",
        )
    )
    service = _service(workspace)

    _edited, revision, _report = await service.edit_with_report(
        "user",
        workspace.id,
        node.id,
        AnnotationClassesNodeEditRequest(
            class_column="class",
            description_column="description",
            rows=[{"class": "support", "description": "Supportive"}],
        ),
    )

    assert revision == 1
    assert node.can_undo is False


def test_a_data_builder_preview_reports_a_polars_failure_in_plain_words(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A Polars failure while previewing a new Data Block reads as one sentence."""

    from typing import Any, cast

    import polars as pl

    from ldaca_wordflow.services import nodes as node_service_module
    from ldaca_wordflow.shared.errors import InvalidInputError

    failing = pl.LazyFrame({"value": ["alice"]}).select(
        pl.col("value").cast(pl.Int64, strict=True)
    )
    monkeypatch.setattr(
        node_service_module,
        "build_derived_lazyframe",
        lambda _workspace, _request: (failing, "name", None, []),
    )

    with pytest.raises(InvalidInputError) as raised:
        node_service_module._preview_derivation(
            cast(Any, None), cast(Any, None), page=1, page_size=10
        )

    assert str(raised.value) == (
        "The Data Block operation could not be applied to the selected data"
    )
    assert "alice" not in str(raised.value)
