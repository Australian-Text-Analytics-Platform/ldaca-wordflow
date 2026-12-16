"""Pure builders for Data Block creation and identity-preserving edits.

Used by ``NodeService`` while it holds a function-scoped workspace lease. The
module contains no FastAPI or persistence code: it resolves source nodes,
builds and validates one lazy Polars plan, and returns a materialized ``Node``
only for committed creation calls. Preview calls reuse the same plan builder
without mutating the workspace graph; edit calls return an unattached
replacement plan.
"""

from __future__ import annotations

import re
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, cast

import polars as pl
from ..domain.annotation import annotation_category_order
from ..domain.workspace import Node, Workspace
from ..domain.workspace.provenance import (
    BinaryExpression,
    CastExpression,
    ColumnExpression,
    ConcatStringExpression,
    DerivationInput,
    DerivationOperation,
    DerivationProvenance,
    ExpressionDerivation,
    ExpressionItem,
    ExpressionSpec,
    FilterCondition,
    FilterDerivation,
    JoinKey,
    LiteralExpression,
    ReplaceDerivation,
    RoundExpression,
    StringExpression,
    UnaryExpression,
    derivation_operation_from_model,
    join_key_columns,
    node_reference,
)

from ..shared.elapsed_time import as_text, elapsed_to_text, parse_elapsed
from ..shared.topic_types import is_topic_coverage_storage_dtype
from ..shared.unsupported_columns import require_supported_columns
from ..shared.empty_values import empty_value_expression
from ..shared.errors import InvalidInputError, NodeNotFoundError
from ..shared.json_data import JsonData
from .node_casting import cast_lazyframe_column
from .conversion import ConversionOptions
from .category_order import (
    MAX_CATEGORY_VALUES,
    category_label_expression,
    is_category_dtype,
    stacked_category_order,
)
from ..models.node_resources import (
    AddCategoryColumnNodeEditRequest,
    AnnotationClassesNodeEditRequest,
    CastNodeEditRequest,
    CloneNodeCreateRequest,
    ConcatNodeCreateRequest,
    DeleteColumnNodeEditRequest,
    CleanTextNodeEditRequest,
    DeleteColumnsNodeEditRequest,
    DuplicateColumnNodeEditRequest,
    SplitColumnNodeEditRequest,
    SegmentNodeCreateRequest,
    GroupSummaryNodeCreateRequest,
    DeduplicateNodeCreateRequest,
    CountNodeEditRequest,
    MapValuesNodeEditRequest,
    CombineColumnPart,
    CombineColumnsNodeEditRequest,
    ExpressionNodeEditRequest,
    FilterNodeCreateRequest,
    JoinNodeCreateRequest,
    NodeDerivationRequest,
    NodeEditRequest,
    RenameColumnNodeEditRequest,
    ReplaceNodeEditRequest,
    ReplaceNodeCreateRequest,
    SetCellNodeEditRequest,
    SliceNodeCreateRequest,
)
from ..infrastructure.storage.layout import validate_display_name

_DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_ISO_PATTERN = re.compile(
    r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+\-]\d{2}:?\d{2})$"
)


def build_derived_node(
    workspace: Workspace,
    request: NodeDerivationRequest,
) -> Node:
    """Build, validate, and attach one immutable child node.

    Called by ``NodeService.create_derived`` inside the workspace mutation
    gate. The node is inserted only after the lazy plan and output name have
    passed validation, so failed requests cannot alter graph topology.
    """

    lazyframe, default_name, operation, parents = build_derived_lazyframe(
        workspace,
        request,
    )
    name = (request.name or default_name).strip()
    valid, reason = validate_display_name(name)
    if not valid:
        raise InvalidInputError(f"Invalid Data Block name: {reason}")

    # Schema resolution catches invalid columns, join keys, expressions, and
    # most dtype errors; reading one row catches what only fails when the
    # plan runs, such as an invalid regular expression (issue 285).
    validate_plan_executes(lazyframe, "This change does not produce a valid Data Block")

    node = Node(
        data=lazyframe,
        name=name,
        parents=parents,
        provenance=DerivationProvenance(
            operation=operation,
            inputs=_provenance_inputs(request, parents),
        ),
        document=_propagated_document(parents, lazyframe),
    )
    workspace.add_node(node)
    workspace.place_node_after_parent(node)
    return node


def build_derived_lazyframe(
    workspace: Workspace,
    request: NodeDerivationRequest,
) -> tuple[pl.LazyFrame, str, DerivationOperation, list[Node]]:
    """Return the lazy result, default name, typed operation, and parents."""

    request = _with_drawn_seed(request)
    operation = derivation_operation_from_model(request)

    if isinstance(request, CloneNodeCreateRequest):
        source = _node(workspace, request.source_node_id)
        return (
            source.data.clone(),
            f"{source.name}_copy",  # issues 182 and 205: "Make a copy"
            operation,
            [source],
        )

    if isinstance(request, SliceNodeCreateRequest):
        source = _node(workspace, request.source_node_id)
        result, suffix = _slice(source, request)
        return result, f"{source.name}_{suffix}", operation, [source]

    if isinstance(request, FilterNodeCreateRequest):
        source = _node(workspace, request.source_node_id)
        schema = dict(source.data.collect_schema().items())
        predicate = _filter_expression(request, schema)
        return (
            source.data.filter(predicate),
            f"{source.name}_filtered",
            operation,
            [source],
        )

    if isinstance(request, ReplaceNodeCreateRequest):
        source = _node(workspace, request.source_node_id)
        output_column, expression = _replace_expression(source, request)
        return (
            source.data.with_columns(expression),
            f"{source.name}_{output_column}",
            operation,
            [source],
        )

    if isinstance(request, ConcatNodeCreateRequest):
        parents = [_node(workspace, node_id) for node_id in request.source_node_ids]
        if len({node.id for node in parents}) != len(parents):
            raise InvalidInputError("Choose different Data Blocks to stack")
        frames = _aligned_concat_frames(parents)
        result = pl.concat(frames, how="vertical")
        if request.deduplicate:
            result = result.unique(maintain_order=True)
        labels = ", ".join(node.name for node in parents)
        return result, f"Stack({labels})", operation, parents

    if isinstance(request, JoinNodeCreateRequest):
        left = _node(workspace, request.left_node_id)
        right = _node(workspace, request.right_node_id)
        if left.id == right.id:
            raise InvalidInputError("Choose two different Data Blocks to join")
        # A column name in both gets the second Data Block's name, for example
        # "speaker_members", rather than "_right" (issue 205).
        suffix = f"_{right.name}"
        if request.how != "cross":
            _validate_join_keys(
                left,
                right,
                join_key_columns(request.left_on),
                join_key_columns(request.right_on),
            )
        result = ordered_join(
            left.data,
            right.data,
            how=request.how,
            left_on=request.left_on,
            right_on=request.right_on,
            suffix=suffix,
        )
        return (
            result,
            f"{left.name}_join_{right.name}",
            operation,
            [left, right],
        )

    if isinstance(request, SegmentNodeCreateRequest):
        source = _node(workspace, request.source_node_id)
        return (
            _segment(source.data, request),
            f"{source.name}_{request.unit}s",
            operation,
            [source],
        )

    if isinstance(request, GroupSummaryNodeCreateRequest):
        source = _node(workspace, request.source_node_id)
        return (
            _group_summary(source.data, request),
            f"{source.name}_by_{'_'.join(request.group_by)}",
            operation,
            [source],
        )

    if isinstance(request, DeduplicateNodeCreateRequest):
        source = _node(workspace, request.source_node_id)
        suffix = "duplicates" if request.output == "duplicates" else "deduplicated"
        return (
            _deduplicate(source.data, request),
            f"{source.name}_{suffix}",
            operation,
            [source],
        )

    raise InvalidInputError("Wordflow can't make this kind of Data Block")


def build_edited_lazyframe(
    node: Node,
    request: NodeEditRequest,
) -> tuple[pl.LazyFrame, tuple[str, str] | None]:
    """Build a replacement plan without mutating the target Data Block."""

    if isinstance(request, CastNodeEditRequest):
        schema = node.data.collect_schema()
        source_type = schema.get(request.column)
        if source_type is None:
            raise InvalidInputError("Cast column is not present on the Data Block")
        require_supported_columns(schema, [request.column], use="with a type change")
        # The converted values go into a new column right of the source,
        # which stays as it is (Chao, 25 Nov 2026).
        output = (request.output_column or "").strip() or None
        if request.output_column is not None and output is None:
            raise InvalidInputError("New column name cannot be blank")
        if output is not None and output in schema:
            raise InvalidInputError(
                f'A column named "{output}" already exists. Choose another name.'
            )
        if output is None and _cast_is_no_op(
            source_type,
            request.target_type,
            datetime_format=request.datetime_format,
            categories=request.categories,
        ):
            return node.data, None
        result = cast_lazyframe_column(
            node.data,
            column_name=request.column,
            target_type=request.target_type,
            datetime_format=request.datetime_format,
            categories=request.categories,
            options=conversion_options(request),
            strict=request.strict,
            output_column=output,
        )
        if output is not None:
            return _place_right_of(result.lazyframe, request.column, [output]), None
        return result.lazyframe, None

    if isinstance(request, RenameColumnNodeEditRequest):
        schema_names = node.data.collect_schema().names()
        if request.column not in schema_names:
            raise InvalidInputError("Rename column is not present on the Data Block")
        new_name = request.new_name.strip()
        if not new_name:
            raise InvalidInputError("New column name cannot be blank")
        if new_name == request.column:
            return node.data, None
        if new_name in schema_names:
            raise InvalidInputError("New column name already exists on the Data Block")
        return node.data.rename({request.column: new_name}), (
            request.column,
            new_name,
        )

    if isinstance(request, DeleteColumnNodeEditRequest):
        if request.column not in node.data.collect_schema().names():
            raise InvalidInputError("Delete column is not present on the Data Block")
        return node.data.drop(request.column), None

    if isinstance(request, DeleteColumnsNodeEditRequest):
        names = node.data.collect_schema().names()
        missing = [column for column in request.columns if column not in names]
        if missing:
            raise InvalidInputError(
                f"Columns to delete are not present on the Data Block: {', '.join(missing)}"
            )
        if len(request.columns) >= len(names):
            # A block with no columns cannot keep its rows (Data Block Edits
            # never change rows).
            raise InvalidInputError("Keep at least one column on the Data Block")
        return node.data.drop(request.columns), None

    if isinstance(request, DuplicateColumnNodeEditRequest):
        names = node.data.collect_schema().names()
        if request.column not in names:
            raise InvalidInputError("Duplicate column is not present on the Data Block")
        if request.output_column is None:
            copy_name = duplicate_column_name(request.column, names)
        else:
            copy_name = request.output_column.strip()
            if not copy_name:
                raise InvalidInputError("New column name cannot be blank")
            if copy_name in names:
                raise InvalidInputError("New column name already exists on the Data Block")
        edited = node.data.with_columns(pl.col(request.column).alias(copy_name))
        return _place_right_of(edited, request.column, [copy_name]), None

    if isinstance(request, CleanTextNodeEditRequest):
        names = node.data.collect_schema().names()
        if request.column not in names:
            raise InvalidInputError("Clean column is not present on the Data Block")
        require_supported_columns(
            node.data.collect_schema(), [request.column], use="as text"
        )
        output = (request.output_column or request.column).strip()
        if not output:
            raise InvalidInputError("Output column name cannot be blank")
        if output != request.column and output in names:
            raise InvalidInputError("Output column name already exists on the Data Block")
        expression = _clean_text_expression(
            as_text(pl.col(request.column), node.data.collect_schema()[request.column]),
            request.operation,
        )
        edited = node.data.with_columns(expression.alias(output))
        if output == request.column:
            return edited, None
        return _place_right_of(edited, request.column, [output]), None

    if isinstance(request, SplitColumnNodeEditRequest):
        names = node.data.collect_schema().names()
        if request.column not in names:
            raise InvalidInputError("Split column is not present on the Data Block")
        require_supported_columns(
            node.data.collect_schema(), [request.column], use="as text"
        )
        outputs = [f"{request.column}_{index}" for index in range(1, request.parts + 1)]
        clashes = [name for name in outputs if name in names]
        if clashes:
            raise InvalidInputError(
                f"Split would overwrite existing columns: {', '.join(clashes)}"
            )
        pieces = _split_pieces(
            as_text(pl.col(request.column), node.data.collect_schema()[request.column]),
            request.delimiters,
        )
        edited = node.data.with_columns(
            expression.alias(output)
            for expression, output in zip(
                _split_parts(pieces, request.delimiters, request.parts, request.direction),
                outputs,
                strict=True,
            )
        )
        return _place_right_of(edited, request.column, outputs), None

    if isinstance(request, CountNodeEditRequest):
        names = node.data.collect_schema().names()
        if request.column not in names:
            raise InvalidInputError("Count column is not present on the Data Block")
        require_supported_columns(
            node.data.collect_schema(), [request.column], use="as text"
        )
        output = request.output_column.strip()
        if not output:
            raise InvalidInputError("New column name cannot be blank")
        if output in names:
            raise InvalidInputError("New column name already exists on the Data Block")
        expression = _count_expression(
            as_text(pl.col(request.column), node.data.collect_schema()[request.column]),
            request,
        )
        edited = node.data.with_columns(expression.alias(output))
        return _place_right_of(edited, request.column, [output]), None

    if isinstance(request, MapValuesNodeEditRequest):
        schema = node.data.collect_schema()
        if request.column not in schema:
            raise InvalidInputError("Map values column is not present on the Data Block")
        require_supported_columns(schema, [request.column], use="as a category")
        output = request.output_column.strip()
        if not output:
            raise InvalidInputError("New column name cannot be blank")
        if output in schema:
            raise InvalidInputError("New column name already exists on the Data Block")
        edited = node.data.with_columns(
            _map_values_expression(request, schema[request.column]).alias(output)
        )
        return _place_right_of(edited, request.column, [output]), None

    if isinstance(request, CombineColumnsNodeEditRequest):
        names = node.data.collect_schema().names()
        referenced = [
            part.column for part in request.parts if isinstance(part, CombineColumnPart)
        ]
        missing = sorted({column for column in referenced if column not in names})
        if missing:
            raise InvalidInputError(
                "Columns in the template are not present on the Data Block: "
                + ", ".join(missing)
            )
        require_supported_columns(node.data.collect_schema(), referenced, use="as text")
        output = request.output_column.strip()
        if not output:
            raise InvalidInputError("New column name cannot be blank")
        if output in names:
            raise InvalidInputError("New column name already exists on the Data Block")
        combine_schema = node.data.collect_schema()
        pieces = [
            as_text(pl.col(part.column), combine_schema[part.column])
            if isinstance(part, CombineColumnPart)
            else pl.lit(part.text, dtype=pl.String)
            for part in request.parts
        ]
        if request.empty_values == "blank":
            pieces = [piece.fill_null("") for piece in pieces]
        return node.data.with_columns(pl.concat_str(pieces).alias(output)), None

    if isinstance(request, ReplaceNodeEditRequest):
        output_column, expression = _replace_expression(node, request)
        edited = node.data.with_columns(expression)
        if output_column != request.source_column and output_column not in (
            node.data.collect_schema().names()
        ):
            # A new Find output (such as Extract) sits right of its source.
            return _place_right_of(edited, request.source_column, [output_column]), None
        return edited, None

    if isinstance(request, ExpressionNodeEditRequest):
        return _apply_expression(node.data, request), None

    if isinstance(request, SetCellNodeEditRequest):
        return _set_label_cell(node, request), None

    if isinstance(request, AddCategoryColumnNodeEditRequest):
        return _add_category_column(node, request), None

    if isinstance(request, AnnotationClassesNodeEditRequest):
        return _replace_annotation_classes(node, request), None

    raise InvalidInputError("Unsupported Data Block Edit")


def _set_label_cell(
    node: Node,
    request: SetCellNodeEditRequest,
) -> pl.LazyFrame:
    """Write one label to a text or category column (Annotation, issue 574).

    A category column gains the value when it is new to it, in the order
    ``annotation_category_order`` gives. A blank value can't be a category,
    so it empties the cell there. A value that is already in the cell changes
    nothing, the ``clear_column`` cell included.
    """

    schema = node.data.collect_schema()
    if request.column not in schema:
        raise InvalidInputError("Cell column is not present on the Data Block")
    dtype = schema[request.column]
    if dtype != pl.String and not is_category_dtype(dtype):
        raise InvalidInputError("Cell edits require a text or category column")
    value = request.value
    if dtype != pl.String and value is not None and not value.strip():
        value = None
    current = node.data.select(request.column).slice(request.row_index, 1).collect()
    if current.height != 1:
        raise InvalidInputError("Cell row index is outside the Data Block")
    if current.item() == value:
        return node.data
    unchanged = pl.col(request.column)
    if isinstance(dtype, pl.Enum) and value is not None:
        categories = dtype.categories.to_list()
        if value not in categories:
            order = annotation_category_order(
                categories, request.category_order or [], [value]
            )
            if len(order) > MAX_CATEGORY_VALUES:
                raise InvalidInputError(
                    f"A category column can have at most {MAX_CATEGORY_VALUES:,} values."
                )
            dtype = pl.Enum(order)
            unchanged = unchanged.cast(dtype)
    edited = [
        pl.when(pl.int_range(pl.len()) == request.row_index)
        .then(pl.lit(value, dtype=pl.String).cast(dtype))
        .otherwise(unchanged)
        .alias(request.column)
    ]
    clear = request.clear_column
    if clear is not None and clear != request.column and schema.get(clear) == pl.String:
        # The AI explanation of a label changed by hand goes with it (issue 430).
        edited.append(
            pl.when(pl.int_range(pl.len()) == request.row_index)
            .then(pl.lit(None, dtype=pl.String))
            .otherwise(pl.col(clear))
            .alias(clear)
        )
    return node.data.with_columns(edited)


def _add_category_column(
    node: Node,
    request: AddCategoryColumnNodeEditRequest,
) -> pl.LazyFrame:
    if request.column in node.data.collect_schema():
        raise InvalidInputError(f'A column named "{request.column}" already exists.')
    return node.data.with_columns(
        pl.lit(None, dtype=pl.String).cast(pl.Enum([])).alias(request.column)
    )


def _replace_annotation_classes(
    node: Node,
    request: AnnotationClassesNodeEditRequest,
) -> pl.LazyFrame:
    schema = dict(node.data.collect_schema().items())
    missing = [
        column
        for column in (request.class_column, request.description_column)
        if column not in schema
    ]
    if missing:
        raise InvalidInputError(
            f"Annotation class column is not present: {', '.join(missing)}"
        )

    row_count = len(request.rows)
    existing = node.data.slice(0, row_count).collect()
    total_rows = int(node.data.select(pl.len()).collect().item())
    values: dict[str, list[object]] = {}
    for column in schema:
        if column == request.class_column:
            values[column] = [row.class_name for row in request.rows]
        elif column == request.description_column:
            values[column] = [row.description for row in request.rows]
        else:
            existing_values = existing[column].to_list()
            values[column] = [
                existing_values[index] if index < len(existing_values) else None
                for index in range(row_count)
            ]

    output_schema = dict(schema)
    output_schema[request.class_column] = cast(pl.DataType, pl.String)
    output_schema[request.description_column] = cast(pl.DataType, pl.String)
    updated = pl.DataFrame(values, schema=output_schema)
    if total_rows == row_count and existing.equals(updated, null_equal=True):
        return node.data

    row_index = "__wordflow_annotation_row_index"
    while row_index in schema:
        row_index = f"_{row_index}"
    extra_columns = [
        column
        for column in schema
        if column not in {request.class_column, request.description_column}
    ]
    source_marker = "__wordflow_annotation_source"
    while source_marker in schema or source_marker == row_index:
        source_marker = f"_{source_marker}"
    source_expressions: list[pl.Expr] = [pl.col(row_index)]
    source_expressions.extend(pl.col(column) for column in extra_columns)
    source_expressions.append(pl.lit(True).alias(source_marker))
    source_rows = (
        node.data.with_row_index(row_index)
        .slice(0, row_count)
        .select(source_expressions)
    )
    payload = updated.select(
        request.class_column,
        request.description_column,
    ).with_columns(
        pl.Series(row_index, range(row_count), dtype=pl.UInt32)
    )
    return (
        payload.lazy()
        .join(source_rows, on=row_index, how="left", maintain_order="left")
        .drop(row_index, source_marker)
        .select(list(schema))
    )


def conversion_options(request: CastNodeEditRequest) -> ConversionOptions:
    """How a cast request says its values are written (issue 322)."""

    return ConversionOptions(
        datetime_format=request.datetime_format,
        epoch_unit=request.epoch_unit,
        excel_serial=request.excel_serial,
        two_digit_year_start=request.two_digit_year_start,
        decimal_mark=request.decimal_mark,
        thousands_separator=request.thousands_separator,
        ignore_symbols=request.ignore_symbols,
        date_in_text=request.date_in_text,
        elapsed_unit=request.elapsed_unit,
        two_part_times=request.two_part_times,
        elapsed_text=request.elapsed_text,
    )


def _cast_is_no_op(
    source_type: pl.DataType,
    target_type: str,
    *,
    datetime_format: str | None,
    categories: list[str] | None = None,
) -> bool:
    """Return whether the requested canonical cast preserves the current dtype."""

    if target_type == "string":
        return source_type == pl.String
    if target_type == "integer":
        return source_type == pl.Int64
    if target_type == "float":
        return source_type == pl.Float64
    if target_type == "categorical":
        # A chosen order is a change unless the column already has it (issue 318).
        if categories is None:
            return isinstance(source_type, (pl.Categorical, pl.Enum))
        return isinstance(source_type, pl.Enum) and (
            source_type.categories.to_list() == categories
        )
    if target_type == "date":
        return source_type == pl.Date
    if target_type == "duration":
        return isinstance(source_type, pl.Duration)
    return (
        target_type == "datetime"
        and isinstance(source_type, pl.Datetime)
        and datetime_format is None
    )


def _node(workspace: Workspace, node_id: uuid.UUID) -> Node:
    node = workspace.nodes.get(node_id)
    if node is None:
        raise NodeNotFoundError("Data Block not found")
    return node


def _validate_join_keys(
    left: Node,
    right: Node,
    left_on: list[str],
    right_on: list[str],
) -> None:
    """Reject missing or incompatible join keys before Polars builds the plan.

    The keys are pairs: ``left_on[i]`` matches ``right_on[i]`` (issue 541).
    Each pair is checked on its own, so the message names the pair at fault.
    """

    left_schema = left.data.collect_schema()
    right_schema = right.data.collect_schema()
    for left_column, right_column in zip(left_on, right_on, strict=True):
        _validate_join_pair(left_schema, right_schema, left_column, right_column)


def _validate_join_pair(
    left_schema: pl.Schema,
    right_schema: pl.Schema,
    left_on: str,
    right_on: str,
) -> None:
    if left_on not in left_schema:
        raise InvalidInputError(f'The first Data Block has no column "{left_on}".')
    if right_on not in right_schema:
        raise InvalidInputError(f'The second Data Block has no column "{right_on}".')

    require_supported_columns(left_schema, [left_on], use="as a join key")
    require_supported_columns(right_schema, [right_on], use="as a join key")
    left_dtype = left_schema[left_on]
    right_dtype = right_schema[right_on]
    if left_dtype != right_dtype:
        # The Data Editor's type names (issue 205).
        left_label = _join_dtype_label(left_dtype)
        right_label = _join_dtype_label(right_dtype)
        if left_label == right_label:
            detail = (
                f'"{left_on}" and "{right_on}" are both {left_label} columns, '
                "but they are stored differently."
            )
        else:
            detail = (
                f'"{left_on}" is {_with_article(left_label)} in the first Data Block and '
                f'"{right_on}" is {_with_article(right_label)} in the second.'
            )
        raise InvalidInputError(
            f"{detail} Choose columns of the same type, or change one column's "
            "type in the Data Editor first."
        )


def _join_dtype_label(dtype: pl.DataType) -> str:
    """One join-key type in the Data Editor's plain words (issue 205)."""

    if dtype == pl.String:
        return "text"
    if dtype == pl.Categorical or isinstance(dtype, pl.Categorical | pl.Enum):
        return "category"
    if dtype.is_integer():
        return "whole number"
    if dtype.is_float() or dtype.is_decimal():
        return "decimal"
    if dtype == pl.Boolean:
        return "true / false"
    if dtype == pl.Date:
        return "date"
    if isinstance(dtype, pl.Datetime):
        return "date and time"
    if isinstance(dtype, pl.Duration):
        return "elapsed time"
    if dtype.is_temporal():
        return "time"
    if isinstance(dtype, pl.List | pl.Array):
        return "list"
    return "other"


def _with_article(label: str) -> str:
    """ "a whole number column", "a text column" for one type name."""

    return "a column of another type" if label == "other" else f"a {label} column"


def _with_drawn_seed(request: NodeDerivationRequest) -> NodeDerivationRequest:
    """Give an unseeded Sample or Shuffle a seed drawn now, and record it.

    A derived Data Block is a saved lazy plan; without a seed, Polars drew a
    new sample on every read and after every reload, so the block's rows kept
    changing (issue 284). "No random seed" now means "surprise me once": the
    seed is drawn here, stored in the plan and in the provenance, and shown
    in the Data Block's description.
    """

    if (
        isinstance(request, SliceNodeCreateRequest)
        and request.mode in {"shuffle", "random_sample"}
        and request.random_seed is None
    ):
        return request.model_copy(update={"random_seed": secrets.randbelow(2**31)})
    return request


def validate_plan_executes(lazyframe: pl.LazyFrame, message: str) -> None:
    """Refuse a plan that cannot resolve its schema or read its first row.

    Schema resolution misses errors that only appear when the plan runs
    (an invalid regular expression, a pattern Polars cannot compile); such a
    plan used to be committed and the Data Block then failed on every read
    (issue 285). Used by: ``build_derived_node`` and the Data Editor's edit
    validation.
    """

    try:
        lazyframe.collect_schema()
        lazyframe.head(1).collect()
    except Exception as exc:
        text = str(exc)
        if "regex" in text.casefold():
            raise InvalidInputError(
                "The pattern is not a valid regular expression. "
                "Check it, or turn off Use regular expression to match it as text.",
                details={"diagnostic": text},
            ) from exc
        raise InvalidInputError(message, details={"diagnostic": text}) from exc


def _slice(
    source: Node,
    request: SliceNodeCreateRequest,
) -> tuple[pl.LazyFrame, str]:
    if request.mode == "shuffle":
        indices = pl.int_range(pl.len()).sample(
            fraction=1.0,
            shuffle=True,
            seed=request.random_seed,
        )
        return source.data.select(pl.all().gather(indices)), "shuffled"
    if request.mode == "random_sample":
        sample_size = cast(float, request.sample_size)
        indices = (
            pl.int_range(pl.len()).sample(
                fraction=sample_size, seed=request.random_seed
            )
            if sample_size < 1
            else pl.int_range(pl.len()).sample(
                n=int(sample_size), seed=request.random_seed
            )
        )
        return source.data.select(pl.all().gather(indices)), "sampled"
    return source.data.slice(request.offset, request.length), "sliced"


def _provenance_inputs(
    request: NodeDerivationRequest,
    parents: list[Node],
) -> list[DerivationInput]:
    if isinstance(request, JoinNodeCreateRequest):
        return [
            DerivationInput(role="left", value=node_reference(parents[0].id)),
            DerivationInput(role="right", value=node_reference(parents[1].id)),
        ]
    if isinstance(request, ConcatNodeCreateRequest):
        return [
            DerivationInput(role="member", value=node_reference(parent.id))
            for parent in parents
        ]
    return [DerivationInput(role="source", value=node_reference(parents[0].id))]


def _filter_expression(
    request: FilterDerivation,
    schema: dict[str, pl.DataType],
) -> pl.Expr:
    expressions = [
        _condition_expression(condition, schema) for condition in request.conditions
    ]
    result = expressions[0]
    for expression in expressions[1:]:
        result = result | expression if request.logic == "or" else result & expression
    return result


def _condition_expression(
    condition: FilterCondition,
    schema: dict[str, pl.DataType],
) -> pl.Expr:
    if condition.column not in schema:
        raise InvalidInputError("The filter column is not in this Data Block")
    column = pl.col(condition.column)
    dtype = schema[condition.column]
    value = condition.value
    operator = condition.operator

    # Text columns compare as text: "2020" or a postcode must not become a number.
    text_column = dtype == pl.String or isinstance(dtype, (pl.Categorical, pl.Enum))

    def coerce(item: object) -> object:
        if text_column and isinstance(item, (str, int, float)) and not isinstance(item, bool):
            return str(item)
        if isinstance(dtype, pl.Duration):
            # Elapsed time is typed as 7:58 or 1:23:20 (issue 324).
            return _elapsed_value(item)
        return _coerce_scalar(_parse_temporal(item))

    if is_topic_coverage_storage_dtype(dtype):
        expression = _topic_coverage_expression(condition, dtype)
    elif operator in {"eq", "ne", "gt", "gte", "lt", "lte"}:
        scalar = coerce(value)
        literal = cast(
            Any,
            _temporal_literal(scalar, dtype)
            if isinstance(scalar, datetime)
            else scalar,
        )
        if operator == "eq":
            expression: pl.Expr = column == literal
        elif operator == "ne":
            expression = column != literal
        elif operator == "gt":
            expression = column > literal
        elif operator == "gte":
            expression = column >= literal
        elif operator == "lt":
            expression = column < literal
        elif (upper := _whole_day_upper_bound(value, dtype)) is not None:
            # "On or before 31 Dec" includes all of that day (issue 311).
            expression = column < upper
        else:
            expression = column <= literal
    elif operator == "in":
        values = value if isinstance(value, list) else [value]
        include_null = any(item is None for item in values)
        normalized = [coerce(item) for item in values if item is not None]
        if dtype == pl.List(pl.String):
            expression = column.list.eval(
                pl.element().cast(pl.String).is_in([str(item) for item in normalized]),
                parallel=False,
            ).list.any()
        elif normalized:
            expression = column.is_in(normalized)
            if include_null:
                expression = expression | column.is_null()
        else:
            expression = column.is_null() if include_null else pl.lit(False)
    elif operator == "contains":
        pattern = str(value or "")
        if condition.regex:
            expression = column.cast(pl.String).str.contains(
                pattern if condition.case_sensitive else f"(?i){pattern}"
            )
        elif condition.case_sensitive:
            expression = column.cast(pl.String).str.contains(pattern, literal=True)
        else:
            expression = (
                column.cast(pl.String)
                .str.to_lowercase()
                .str.contains(pattern.lower(), literal=True)
            )
    elif operator == "starts_with":
        expression = column.cast(pl.String).str.starts_with(str(value or ""))
    elif operator == "ends_with":
        expression = column.cast(pl.String).str.ends_with(str(value or ""))
    elif operator in ("is_null", "is_not_null"):
        empty = empty_value_expression(column, dtype)
        expression = empty if operator == "is_null" else ~empty
    elif operator == "between":
        if not isinstance(value, dict):
            raise InvalidInputError("Between filters require start and end values")
        start = _range_edge(value.get("start"), dtype)
        end = _range_edge(value.get("end"), dtype)
        if start is None and end is None:
            raise InvalidInputError("Between filters require a start or end value")
        # Ranges include both ends. A calendar date as the end of a range on
        # a date-and-time column means the whole of that day (issue 311).
        whole_day_end = _whole_day_upper_bound(value.get("end"), dtype)
        upper = (
            column < whole_day_end
            if whole_day_end is not None
            else (column <= cast(Any, end) if end is not None else None)
        )
        lower = column >= cast(Any, start) if start is not None else None
        if lower is not None and upper is not None:
            expression = lower & upper
        else:
            expression = cast(pl.Expr, lower if lower is not None else upper)
    else:  # pragma: no cover - the request literal already constrains this
        raise InvalidInputError("Unsupported filter operator")
    return ~expression if condition.negate else expression


def _topic_coverage_expression(
    condition: FilterCondition, dtype: pl.DataType
) -> pl.Expr:
    if not isinstance(condition.value, dict):
        raise InvalidInputError(
            "Topic Coverage filters require topic_id and threshold"
        )
    try:
        topic_id = int(cast(Any, condition.value.get("topic_id")))
        threshold = float(cast(Any, condition.value.get("threshold")))
    except (TypeError, ValueError) as exc:
        raise InvalidInputError(
            "Topic Coverage filters require numeric topic_id and threshold"
        ) from exc
    column = pl.col(condition.column)
    if isinstance(dtype, pl.Extension):
        # Array operations need the physical storage, not the extension.
        column = column.ext.storage()
    coverage = (
        column.arr.eval(
            pl.when(pl.element().struct.field("topic_id") == topic_id)
            .then(pl.element().struct.field("coverage"))
            .otherwise(0.0)
        )
        .arr.max()
        .fill_null(0.0)
    )
    operators = {
        "eq": coverage == threshold,
        "ne": coverage != threshold,
        "gt": coverage > threshold,
        "gte": coverage >= threshold,
        "lt": coverage < threshold,
        "lte": coverage <= threshold,
    }
    expression = operators.get(condition.operator)
    if expression is None:
        raise InvalidInputError("Unsupported Topic Coverage filter operator")
    return expression


def duplicate_column_name(column: str, existing: list[str]) -> str:
    """Finder-style copy name: ``text copy``, then ``text copy 2``, ``text copy 3``."""

    taken = set(existing)
    candidate = f"{column} copy"
    number = 2
    while candidate in taken:
        candidate = f"{column} copy {number}"
        number += 1
    return candidate


def _place_right_of(lazyframe: pl.LazyFrame, anchor: str, new_columns: list[str]) -> pl.LazyFrame:
    """Reorder so ``new_columns`` follow ``anchor``; a pure reorder keeps rows."""

    names = [name for name in lazyframe.collect_schema().names() if name not in new_columns]
    position = names.index(anchor) + 1
    return lazyframe.select([*names[:position], *new_columns, *names[position:]])


_URL_PATTERN = r"(?i)\b(?:https?://|www\.)\S+"
_HTML_TAG_PATTERN = r"<[^>]+>"
# XML markup (issue 155): declarations and processing instructions, comments,
# a DOCTYPE with or without an internal subset, and element tags whose quoted
# attributes may contain ">". CDATA wrappers go but their text is kept.
_XML_MARKUP_PATTERN = (
    r"<\?[\s\S]*?\?>"
    r"|<!--[\s\S]*?-->"
    r"|<!DOCTYPE[^>\[]*(?:\[[\s\S]*?\])?\s*>"
    r"|<!\[CDATA\[|\]\]>"
    r"|</?[A-Za-z_][\w.:-]*(?:\s+(?:\"[^\"]*\"|'[^']*'|[^'\"<>])*)?/?>"
)
# The five predefined XML entities; "&amp;" last so "&amp;lt;" stays "&lt;".
_XML_ENTITIES = (
    ("&lt;", "<"),
    ("&gt;", ">"),
    ("&quot;", '"'),
    ("&apos;", "'"),
    ("&amp;", "&"),
)


# Marks the end of each delimiter so a split keeps which delimiter it used.
_SPLIT_MARK = "\x1f"


def _delimiter_pattern(delimiters: list[str]) -> str:
    # Longest first, so ", " wins over "," at the same position.
    ordered = sorted(delimiters, key=len, reverse=True)
    return "(?:" + "|".join(pl.escape_regex(delimiter) for delimiter in ordered) + ")"


def _split_pieces(column: pl.Expr, delimiters: list[str]) -> pl.Expr:
    """A list of pieces, each ending with its delimiter except the last."""

    return column.str.replace_all(
        _delimiter_pattern(delimiters), "${0}" + _SPLIT_MARK
    ).str.split(_SPLIT_MARK)


def _split_parts(
    pieces: pl.Expr, delimiters: list[str], parts: int, direction: str
) -> list[pl.Expr]:
    trailing = _delimiter_pattern(delimiters) + "$"

    def strip(piece: pl.Expr) -> pl.Expr:
        return piece.str.replace(trailing, "")

    count = pieces.list.len().cast(pl.Int64)
    if direction == "left":
        leading = [
            strip(pieces.list.get(index, null_on_oob=True)) for index in range(parts - 1)
        ]
        rest = pl.when(count >= parts).then(pieces.list.slice(parts - 1).list.join(""))
        return [*leading, rest]
    # From the right, the first column keeps the remainder; a short row fills
    # from the left, as Python rsplit does.
    head = pl.max_horizontal(count - (parts - 1), pl.lit(1, dtype=pl.Int64))
    remainder = strip(pieces.list.slice(0, head).list.join(""))
    trailing_parts = [
        strip(pieces.list.get(head + offset, null_on_oob=True))
        for offset in range(parts - 1)
    ]
    return [remainder, *trailing_parts]


def _typed_value(text: str) -> str | None:
    """A typed new value: blank gives an empty cell."""

    trimmed = text.strip()
    return trimmed or None


def _map_values_expression(request: MapValuesNodeEditRequest, dtype: pl.DataType) -> pl.Expr:
    """Each value's typed new value, matched on its category label (issue 368).

    Labels are how the category tools show values, so numbers and dates match
    as the tool listed them. Listed values with a blank input become empty;
    values not listed become empty or keep their label (``unlisted``).
    """

    label = category_label_expression(request.column, dtype)
    mapping = {entry.value: _typed_value(entry.to) for entry in request.mapping}
    unlisted = label if request.unlisted == "keep" else pl.lit(None, dtype=pl.String)
    mapped = (
        label.replace_strict(mapping, default=unlisted, return_dtype=pl.String)
        if mapping
        else unlisted
    )
    return (
        pl.when(label.is_null())
        .then(pl.lit(_typed_value(request.empty_to), dtype=pl.String))
        .otherwise(mapped)
    )


def _count_expression(column: pl.Expr, request: CountNodeEditRequest) -> pl.Expr:
    if request.measure == "words":
        return column.str.count_matches(r"\S+")
    if request.measure == "characters":
        return column.str.len_chars()
    if request.measure == "characters_no_spaces":
        return column.str.replace_all(r"\s", "").str.len_chars()
    return column.str.count_matches(request.pattern or "", literal=not request.regex)


_SENTENCE_END = r"""([.!?\u2026]+["'\u201d\u2019)\]]*)\s+"""
_PARAGRAPH_BREAK = r"\n[ \t]*\n\s*"
_URL_OR_MENTION = r"https?://\S+|www\.\S+|@\w+"


def _segment(data: pl.LazyFrame, request: SegmentNodeCreateRequest) -> pl.LazyFrame:
    """One row per segment; the other columns repeat and "segment" counts from 1."""

    names = data.collect_schema().names()
    column = request.column
    if column not in names:
        raise InvalidInputError("Segment column is not present on the Data Block")
    require_supported_columns(data.collect_schema(), [column], use="as text")
    text = as_text(pl.col(column), data.collect_schema()[column]).str.replace_all(
        "\r\n", "\n"
    )
    lead_name: str | None = None
    if request.unit == "pattern":
        pieces = text.str.replace_all(f"(?m)({request.pattern})", _SPLIT_MARK + "${1}")
        if request.lead == "column":
            lead_name = (request.lead_column or "").strip()
            if not lead_name:
                raise InvalidInputError("Name the column for the matched text")
            if lead_name in names:
                raise InvalidInputError("The matched-text column name is already in use")
    elif request.unit == "sentence":
        pieces = text.str.replace_all(_SENTENCE_END, "${1}" + _SPLIT_MARK)
    elif request.unit == "paragraph":
        pieces = text.str.replace_all(_PARAGRAPH_BREAK, _SPLIT_MARK)
    else:
        pieces = text.str.replace_all("\n", _SPLIT_MARK)
    if "segment" in names:
        raise InvalidInputError('The Data Block already has a "segment" column')

    row = "__segment_row"
    exploded = data.with_row_index(row).with_columns(pieces.str.split(_SPLIT_MARK)).explode(
        column
    )
    segment = pl.col(column)
    keep = segment.str.strip_chars() != ""
    if request.unit == "pattern":
        anchored = f"^(?m:{request.pattern})"
        lead = segment.str.extract(f"^((?m:{request.pattern}))", 1)
        body = segment.str.replace(anchored, "").str.strip_chars()
        exploded = exploded.with_columns(
            body.alias(column),
            lead.str.strip_chars().str.strip_chars_end(":").str.strip_chars().alias(
                "__segment_lead"
            ),
        )
        keep = pl.col(column) != ""
        if request.lead == "column":
            keep = keep | pl.col("__segment_lead").is_not_null()
    else:
        exploded = exploded.with_columns(segment.str.strip_chars())
    result = exploded.filter(keep).with_columns(
        pl.int_range(1, pl.len() + 1, dtype=pl.UInt32).over(row).alias("segment")
    )
    new_columns = ["segment"]
    if request.unit == "pattern" and lead_name:
        result = result.rename({"__segment_lead": lead_name})
        new_columns.append(lead_name)
    elif request.unit == "pattern":
        result = result.drop("__segment_lead")
    ordered: list[str] = []
    for name in names:
        if name == column:
            ordered.extend(new_columns)
        ordered.append(name)
    return result.select(ordered)


_NUMERIC_SUMMARIES = {"sum", "mean"}
_ORDERED_SUMMARIES = {"min", "max", "earliest", "latest", "earliest_latest"}
# Summaries that copy or count values, so any column type works (issue 200).
_CARRIED_SUMMARIES = {"first", "last", "count_distinct"}


def _group_summary(
    data: pl.LazyFrame, request: GroupSummaryNodeCreateRequest
) -> pl.LazyFrame:
    schema = data.collect_schema()
    missing = [
        name
        for name in [*request.group_by, *(item.column for item in request.summaries)]
        if name not in schema
    ]
    if missing:
        raise InvalidInputError(
            f"Columns are not present on the Data Block: {', '.join(missing)}"
        )
    require_supported_columns(schema, request.group_by, use="to group rows")
    require_supported_columns(
        schema,
        [
            item.column
            for item in request.summaries
            if item.summary not in _CARRIED_SUMMARIES
        ],
        use="with this summary",
    )
    rows_name = "rows" if "rows" not in request.group_by else "row_count"
    aggregations: list[pl.Expr] = [pl.len().alias(rows_name)]
    for item in request.summaries:
        dtype = schema[item.column]
        column = pl.col(item.column)
        # Elapsed time sums and averages too, e.g. speaking time (issue 324).
        if item.summary in _NUMERIC_SUMMARIES and not (
            dtype.is_numeric() or isinstance(dtype, pl.Duration)
        ):
            raise InvalidInputError(f"{item.column} is not numeric, so it cannot be summed or averaged")
        if item.summary in _ORDERED_SUMMARIES and dtype.is_nested():
            raise InvalidInputError(f"{item.column} has no order to take a minimum or maximum")
        as_text = (
            elapsed_to_text(column)
            if isinstance(dtype, pl.Duration)
            else column.cast(pl.String)
        )
        if item.summary == "join_text":
            aggregations.append(as_text.str.join(item.separator).alias(item.column))
        elif item.summary == "count_distinct":
            aggregations.append(column.n_unique().alias(f"{item.column}_count_distinct"))
        elif item.summary == "distinct_values":
            aggregations.append(
                as_text.drop_nulls()
                .unique(maintain_order=True)
                .str.join(item.separator)
                .alias(f"{item.column}_distinct_values")
            )
        elif item.summary == "earliest_latest":
            aggregations.append(column.min().alias(f"{item.column}_earliest"))
            aggregations.append(column.max().alias(f"{item.column}_latest"))
        else:
            expression = {
                "first": column.first(),
                "last": column.last(),
                "sum": column.sum(),
                "mean": column.mean(),
                "min": column.min(),
                "max": column.max(),
                "earliest": column.min(),
                "latest": column.max(),
            }[item.summary]
            aggregations.append(expression.alias(f"{item.column}_{item.summary}"))
    return data.group_by(request.group_by, maintain_order=True).agg(aggregations)


def _near_text_key(column: pl.Expr, ignore_links_mentions: bool) -> pl.Expr:
    text = column.cast(pl.String).str.to_lowercase()
    if ignore_links_mentions:
        # "RT @user: text" re-posts match the original text.
        text = text.str.replace_all(_URL_OR_MENTION, " ").str.replace(r"^\s*rt\b", "")
    return (
        text.str.replace_all(r"[\p{P}\p{S}]", "")
        .str.replace_all(r"\s+", " ")
        .str.strip_chars()
    )


def _deduplicate(
    data: pl.LazyFrame, request: DeduplicateNodeCreateRequest
) -> pl.LazyFrame:
    names = data.collect_schema().names()
    compared = list(request.columns) or list(names)
    near = request.near_text_column
    missing = [name for name in [*compared, *([near] if near else [])] if name not in names]
    if missing:
        raise InvalidInputError(
            f"Columns are not present on the Data Block: {', '.join(missing)}"
        )
    require_supported_columns(data.collect_schema(), [near], use="as text")
    keys = [name for name in compared if name != near]
    prepared = data
    # Working columns take names the Data Block doesn't use, so they never
    # replace one of its own columns and take it away with them.
    near_key, row, first, size = _unused_names(
        names, "__dedupe_text", "__dedupe_row", "__dedupe_first", "__dedupe_size"
    )
    if near:
        prepared = prepared.with_columns(
            _near_text_key(pl.col(near), request.ignore_links_mentions).alias(near_key)
        )
        keys.append(near_key)
    if request.output == "kept":
        kept = prepared.unique(subset=keys, keep="first", maintain_order=True)
        return kept.drop(near_key) if near else kept
    for name in ("duplicate_group", "kept"):
        if name in names:
            raise InvalidInputError(f'The Data Block already has a "{name}" column')
    groups = (
        prepared.with_row_index(row)
        .with_columns(
            pl.len().over(keys).alias(size),
            pl.col(row).min().over(keys).alias(first),
        )
        .filter(pl.col(size) > 1)
        .with_columns(
            pl.col(first).rank("dense").cast(pl.UInt32).alias("duplicate_group"),
            (pl.col(row) == pl.col(first)).alias("kept"),
        )
        .sort(["duplicate_group", row])
    )
    return groups.select(["duplicate_group", "kept", *names])


def _unused_names(existing: list[str], *wanted: str) -> list[str]:
    """Each wanted name, with underscores added until no column has it."""

    taken = set(existing)
    free: list[str] = []
    for name in wanted:
        while name in taken:
            name += "_"
        taken.add(name)
        free.append(name)
    return free


def _title_case(text: pl.Expr) -> pl.Expr:
    """Capitalise each word, keeping apostrophes inside words ("It's").

    ``str.to_titlecase`` is not used: polars-source-utils cannot read it back
    from a saved plan, which would break Project save and load.
    """

    return (
        text.str.replace_all(r"(\w+(?:['’]\w+)*)", _SPLIT_MARK + "${1}")
        .str.split(_SPLIT_MARK)
        .list.eval(
            pl.element().str.slice(0, 1).str.to_uppercase()
            + pl.element().str.slice(1).str.to_lowercase()
        )
        .list.join("")
    )


def _clean_text_expression(column: pl.Expr, operation: str) -> pl.Expr:
    text = column.cast(pl.String)
    if operation == "trim":
        return text.str.strip_chars()
    if operation == "collapse_whitespace":
        return text.str.replace_all(r"\s+", " ").str.strip_chars()
    if operation == "lowercase":
        return text.str.to_lowercase()
    if operation == "uppercase":
        return text.str.to_uppercase()
    if operation == "title_case":
        return _title_case(text)
    if operation == "remove_punctuation":
        return text.str.replace_all(r"[\p{P}\p{S}]", "")
    if operation == "remove_digits":
        return text.str.replace_all(r"\d", "")
    if operation == "remove_urls":
        return text.str.replace_all(_URL_PATTERN, "")
    if operation == "remove_html_tags":
        return text.str.replace_all(_HTML_TAG_PATTERN, "")
    if operation == "remove_xml_tags":
        cleaned = text.str.replace_all(_XML_MARKUP_PATTERN, "")
        for entity, character in _XML_ENTITIES:
            cleaned = cleaned.str.replace_all(entity, character, literal=True)
        return cleaned
    raise InvalidInputError("Unsupported text cleaning operation")


def _replace_expression(
    source: Node,
    request: ReplaceDerivation,
) -> tuple[str, pl.Expr]:
    schema = source.data.collect_schema()
    if request.source_column not in schema:
        raise InvalidInputError("The column to search is not in this Data Block")
    require_supported_columns(schema, [request.source_column], use="as text")
    # The name is used as typed (trimmed), like every other Data Editor tool,
    # and never replaces another column by surprise (issue 291): the old
    # whitespace collapse and 120-character cut could land on an existing
    # column and overwrite it.
    output = (request.output_column or request.source_column).strip()
    if not output:
        raise InvalidInputError("Output column name cannot be blank")
    if output != request.source_column and output in schema:
        raise InvalidInputError("New column name already exists on the Data Block")
    column = as_text(pl.col(request.source_column), schema[request.source_column])
    if request.mode == "extract":
        pattern = pl.escape_regex(request.pattern) if request.literal else request.pattern
        extracted = column.str.extract_all(pattern)
        if request.count == "first":
            extracted = extracted.list.head(request.match_limit or 1)
        expression = (
            pl.when(extracted.list.len() > 0)
            .then(extracted.list.join(request.connector))
            .otherwise(pl.lit(None))
        )
    elif request.count == "all":
        expression = column.str.replace_all(
            request.pattern, request.replacement, literal=request.literal
        )
    else:
        expression = column.str.replace(
            request.pattern,
            request.replacement,
            literal=request.literal,
            n=request.match_limit or 1,
        )
    return output, expression.alias(output)


def _compile_expression(
    specification: ExpressionSpec,
    columns: set[str],
) -> pl.Expr:
    """Compile the closed expression DSL without evaluating client code."""

    if isinstance(specification, ColumnExpression):
        if specification.name not in columns:
            raise InvalidInputError("The column is not in this Data Block")
        return pl.col(specification.name)
    if isinstance(specification, LiteralExpression):
        return pl.lit(specification.value)
    if isinstance(specification, BinaryExpression):
        left = _compile_expression(specification.left, columns)
        right = _compile_expression(specification.right, columns)
        operation = specification.op
        if operation == "add":
            return left + right
        if operation == "subtract":
            return left - right
        if operation == "multiply":
            return left * right
        if operation == "divide":
            return left / right
        if operation == "modulo":
            return left % right
        if operation == "eq":
            return left == right
        if operation == "ne":
            return left != right
        if operation == "gt":
            return left > right
        if operation == "gte":
            return left >= right
        if operation == "lt":
            return left < right
        if operation == "lte":
            return left <= right
        if operation == "and":
            return left & right
        if operation == "or":
            return left | right
        if operation == "is_in":
            return left.is_in(
                cast(list[object], specification.right.value)
                if isinstance(specification.right, LiteralExpression)
                and isinstance(specification.right.value, list)
                else right
            )
        return left.fill_null(right)
    if isinstance(specification, UnaryExpression):
        operand = _compile_expression(specification.operand, columns)
        operations = {
            "not": lambda: ~operand,
            "is_null": operand.is_null,
            "is_not_null": operand.is_not_null,
            "abs": operand.abs,
            "lowercase": operand.str.to_lowercase,
            "uppercase": operand.str.to_uppercase,
            "year": operand.dt.year,
            "month": operand.dt.month,
            "day": operand.dt.day,
            "sum": operand.sum,
            "mean": operand.mean,
            "min": operand.min,
            "max": operand.max,
            "count": operand.count,
            "n_unique": operand.n_unique,
        }
        return operations[specification.op]()
    if isinstance(specification, StringExpression):
        operand = _compile_expression(specification.operand, columns).cast(pl.String)
        if specification.op == "contains":
            return operand.str.contains(
                specification.value,
                literal=specification.literal,
            )
        if specification.op == "starts_with":
            return operand.str.starts_with(specification.value)
        return operand.str.ends_with(specification.value)
    if isinstance(specification, CastExpression):
        data_type = {
            "string": pl.String,
            "integer": pl.Int64,
            "float": pl.Float64,
            "boolean": pl.Boolean,
            "datetime": pl.Datetime,
            "date": pl.Date,
        }[specification.dtype]
        return _compile_expression(specification.operand, columns).cast(
            data_type,
            strict=specification.strict,
        )
    if isinstance(specification, RoundExpression):
        return _compile_expression(specification.operand, columns).round(
            specification.decimals
        )
    if isinstance(specification, ConcatStringExpression):
        return pl.concat_str(
            [
                _compile_expression(operand, columns)
                for operand in specification.operands
            ],
            separator=specification.separator,
        )
    raise InvalidInputError("Unsupported expression operation")


def _compile_item(item: ExpressionItem, columns: set[str]) -> pl.Expr:
    expression = _compile_expression(item.expression, columns)
    return expression.alias(item.alias) if item.alias is not None else expression


def _apply_expression(
    lazyframe: pl.LazyFrame,
    request: ExpressionDerivation,
) -> pl.LazyFrame:
    columns = set(lazyframe.collect_schema().names())
    if request.context == "filter":
        return lazyframe.filter(_compile_item(request.expressions[0], columns))
    if request.context == "with_columns":
        return lazyframe.with_columns(
            _compile_item(item, columns) for item in request.expressions
        )
    if request.context == "select":
        return lazyframe.select(
            _compile_item(item, columns) for item in request.expressions
        )
    if request.context == "sort":
        pairs = [
            (_compile_item(item, columns), item.descending)
            for item in request.expressions
        ]
        # Missing values sort last in both directions, as in every table (issue 317).
        return lazyframe.sort(
            [expression for expression, _ in pairs],
            descending=[descending for _, descending in pairs],
            nulls_last=True,
        )
    keys = [_compile_item(item, columns) for item in request.group_by]
    aggregations = [_compile_item(item, columns) for item in request.expressions]
    return lazyframe.group_by(keys).agg(aggregations)


_LEFT_ROW = "__wordflow_join_left_row"
_RIGHT_ROW = "__wordflow_join_right_row"


def ordered_join(
    left: pl.LazyFrame,
    right: pl.LazyFrame,
    *,
    how: str,
    left_on: JoinKey | None,
    right_on: JoinKey | None,
    suffix: str,
) -> pl.LazyFrame:
    """Join with one row order in every Polars engine (issue 319).

    ``left_on`` and ``right_on`` are one column each or lists paired by
    position (issue 541).

    Polars does not fix a join's row order: the in-memory and streaming
    engines returned the rows of the same Join Data Block in different orders,
    so anything that maps rows back by position (Topic Modelling's Add to
    Project, cell edits) put values on the wrong rows. Rows are numbered on
    each side and sorted afterwards: left order first, then right order (right
    order first for a right join). Unmatched rows of a full join follow the
    left rows, in right order.
    """

    numbered_left = left.with_row_index(_LEFT_ROW)
    numbered_right = right.with_row_index(_RIGHT_ROW)
    if how == "cross":
        joined = numbered_left.join(numbered_right, how="cross", suffix=suffix)
    else:
        joined = numbered_left.join(
            numbered_right,
            left_on=join_key_columns(left_on),
            right_on=join_key_columns(right_on),
            how=cast(Any, how),
            suffix=suffix,
        )
    columns = joined.collect_schema().names()
    order = [_RIGHT_ROW, _LEFT_ROW] if how == "right" else [_LEFT_ROW, _RIGHT_ROW]
    order = [column for column in order if column in columns]
    return joined.sort(order, nulls_last=True).drop(order)


def _aligned_concat_frames(nodes: list[Node]) -> list[pl.LazyFrame]:
    base_schema = nodes[0].data.collect_schema()
    base_names = base_schema.names()
    frames = [nodes[0].data.select(base_names)]
    for node in nodes[1:]:
        schema = node.data.collect_schema()
        missing = sorted(set(base_names) - set(schema.names()))
        extra = sorted(set(schema.names()) - set(base_names))
        # Category columns stack whatever their orders (issue 318); the orders
        # are combined below.
        mismatched = sorted(
            name
            for name in base_names
            if name in schema
            and schema[name] != base_schema[name]
            and not (
                is_category_dtype(schema[name]) and is_category_dtype(base_schema[name])
            )
        )
        if missing or extra or mismatched:
            raise InvalidInputError(
                "Concatenation sources must have identical columns and data types",
                details=cast(
                    dict[str, JsonData],
                    {
                        "node_id": node.id,
                        "missing": missing,
                        "extra": extra,
                        "mismatched": mismatched,
                    },
                ),
            )
        frames.append(node.data.select(base_names))
    return _with_stacked_category_orders(frames, base_names)


def _with_stacked_category_orders(
    frames: list[pl.LazyFrame], names: list[str]
) -> list[pl.LazyFrame]:
    """Give each category column one order across the stacked Data Blocks.

    Ordered categories keep their combined order where they agree, otherwise
    A to Z. Values only found in unordered categories follow in A to Z order.
    Columns whose types already match are left alone.
    """

    schemas = [frame.collect_schema() for frame in frames]
    for name in names:
        dtypes = [schema[name] for schema in schemas]
        if not is_category_dtype(dtypes[0]) or all(d == dtypes[0] for d in dtypes):
            continue
        ordered = [d.categories.to_list() for d in dtypes if isinstance(d, pl.Enum)]
        unordered: set[str] = set()
        for frame, dtype in zip(frames, dtypes, strict=True):
            if not isinstance(dtype, pl.Enum):
                unordered.update(
                    frame.select(pl.col(name).cast(pl.String).drop_nulls().unique())
                    .collect()[name]
                    .to_list()
                )
        order, _kept = stacked_category_order(ordered, unordered)
        target = pl.Enum(order)
        frames = [
            frame.with_columns(pl.col(name).cast(pl.String).cast(target))
            for frame in frames
        ]
    return frames


def _parse_temporal(value: object) -> object:
    if isinstance(value, str) and _DATE_PATTERN.fullmatch(value):
        # A calendar date, as the Filter sends for Date columns (issue 187).
        try:
            return datetime.fromisoformat(value)
        except ValueError:
            return value
    if not isinstance(value, str) or _ISO_PATTERN.fullmatch(value) is None:
        return value
    normalized = value[:-1] + "+00:00" if value.endswith("Z") else value
    if re.search(r"([+\-]\d{2})(\d{2})$", normalized):
        normalized = re.sub(r"([+\-]\d{2})(\d{2})$", r"\1:\2", normalized)
    try:
        return datetime.fromisoformat(normalized)
    except ValueError:
        return value


def _whole_day_upper_bound(value: object, dtype: pl.DataType) -> pl.Expr | None:
    """The start of the next day, for a calendar-date upper bound on a datetime.

    Ranges include both ends. On a date-and-time column, ``<= 2020-12-31``
    compares with midnight and so drops the rest of that day; the inclusive
    reading is ``< 2021-01-01`` (issue 311). Returns None for anything else:
    an exact date-time, a Date column, or a non-date value.
    """

    if not isinstance(dtype, pl.Datetime) or not isinstance(value, str):
        return None
    text = value.strip()
    if not _DATE_PATTERN.fullmatch(text):
        return None
    try:
        day = datetime.fromisoformat(text)
    except ValueError:
        return None
    return _temporal_literal(day + timedelta(days=1), dtype)


def _range_edge(value: object, dtype: pl.DataType) -> pl.Expr | None:
    """One end of a between range as a literal, or None when left open.

    Edges arrive as text from the Filter. ``is_between`` reads a bare string
    as an expression, so an edge the coercion could not parse (``1e3``, an
    empty box) was looked up as a column name and failed with a generic
    error (issue 289). Numbers and dates become literals; anything else on a
    number or date column is refused in plain words.
    """

    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    if isinstance(dtype, pl.Duration):
        return pl.lit(_elapsed_value(value), dtype=dtype)
    parsed = _coerce_scalar(_parse_temporal(value))
    if isinstance(parsed, datetime):
        if dtype.is_numeric():
            raise InvalidInputError(
                f"'{value}' is not a number. Enter a number for each end of the range."
            )
        return _temporal_literal(parsed, dtype)
    if isinstance(parsed, str) and dtype.is_numeric():
        try:
            parsed = float(parsed)
        except ValueError:
            raise InvalidInputError(
                f"'{parsed}' is not a number. Enter a number for each end of the range."
            ) from None
    if isinstance(parsed, str) and dtype.is_temporal():
        raise InvalidInputError(
            f"'{parsed}' is not a date. Enter a date for each end of the range."
        )
    return pl.lit(parsed)


def _elapsed_value(value: object) -> timedelta:
    """A typed elapsed time, or a plain refusal (issue 324)."""

    parsed = parse_elapsed(value)
    if parsed is None:
        raise InvalidInputError(
            f"'{value}' is not an elapsed time. Type it like 7:58, 7:58.5 or 1:23:20."
        )
    return parsed


def _coerce_scalar(value: object) -> object:
    if not isinstance(value, str):
        return value
    lowered = value.casefold()
    if lowered in {"true", "false"}:
        return lowered == "true"
    try:
        return float(value) if "." in value else int(value)
    except ValueError:
        return value


def _temporal_literal(value: datetime, dtype: pl.DataType) -> pl.Expr:
    if isinstance(dtype, pl.Datetime):
        timezone_name = dtype.time_zone
        if timezone_name is None and value.tzinfo is not None:
            value = value.replace(tzinfo=None)
        elif timezone_name is not None and value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return pl.lit(value).cast(dtype)
    if dtype == pl.Date:
        return pl.lit(value.date()).cast(dtype)
    return pl.lit(value)


def _propagated_document(parents: list[Node], lazyframe: pl.LazyFrame) -> str | None:
    columns = set(lazyframe.collect_schema().names())
    values = {parent.document for parent in parents if parent.document in columns}
    return next(iter(values)) if len(values) == 1 else None


__all__ = [
    "empty_value_expression",
    "build_derived_lazyframe",
    "build_derived_node",
    "build_edited_lazyframe",
]
