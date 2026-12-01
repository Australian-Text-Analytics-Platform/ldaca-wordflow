import InfoIcon from '@/components/help/InfoIcon';
import { EditorTabs } from '@/components/tabs';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import type { ProjectNode } from '@/features/project/api';
import { querySql } from '@/features/project/api';
import { suggestDataBlockName, type DataBlockOperation } from '@/features/project/automaticNames';
import { mapArrowColumnsToInfo } from '@/features/project/data-view/utils/columnTypes';
import { OperationError } from '@/features/project/OperationError';
import { schemaQuery } from '@/features/project/projectQueries';
import { NodeInputsPanel } from '@/features/tools/common/components/NodeInputsPanel';
import type { NodeMetadata } from '@/features/tools/common/nodeInputs/nodeMetadata';
import {
  useNodeInputs,
  type UseNodeInputsResult,
} from '@/features/tools/common/nodeInputs/useNodeInputs';
import { useIsMutating, useMutation, useQueries } from '@tanstack/react-query';
import {
  Calculator,
  Code2,
  Filter,
  Layers,
  Merge,
  Shuffle,
  Group,
  Sigma,
  CopyCheck,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { BuildSubTab } from './build/BuildSubTab';
import { buildExpression, type BuildColumnRequest } from './build/hooks/buildExpressionModel';
import { ConcatSubTab } from './concat/ConcatSubTab';
import { FilterSubTab } from './filter/FilterSubTab';
import { usePreprocessingInputs } from './inputState';
import { JoinSubTab } from './join/JoinSubTab';
import { joinColumnMappings } from './join/columnMappings';
import {
  applyTransformation,
  previewSql,
  resultSelect,
  type ColumnMapping,
  type Transformation,
} from './projectPreprocessing';
import { SliceSubTab } from './slice/SliceSubTab';
import { GroupTool, AggregateTool, DeduplicateTool } from './grouping/GroupingTools';
import {
  bindInput,
  columnSelect,
  filterSelect,
  joinSelect,
  resolveColumnName,
  sampleSelect,
  stackSelect,
} from './sql';
import type { FilterRequest } from './types';
const SqlSubTab = lazy(() =>
  import('./sql/SqlSubTab').then((module) => ({ default: module.SqlSubTab })),
);

const TOOLS = [
  {
    id: 'filter',
    title: 'Filter',
    Icon: Filter,
    tooltip: 'Keep only rows that match your conditions',
  },
  { id: 'group', title: 'Group', Icon: Group, tooltip: 'Split rows into one Data Block per group' },
  {
    id: 'join',
    title: 'Join',
    Icon: Merge,
    tooltip: 'Combine Data Blocks by matching a shared column',
  },
  {
    id: 'aggregate',
    title: 'Aggregate',
    Icon: Sigma,
    tooltip: 'Summarise rows by group, such as by speaker',
  },
  { id: 'slice', title: 'Sample', Icon: Shuffle, tooltip: 'Pick rows at random or take a range' },
  {
    id: 'deduplicate',
    title: 'Deduplicate',
    Icon: CopyCheck,
    tooltip: 'Find repeated rows and keep one of each',
  },
  {
    id: 'concat',
    title: 'Stack',
    Icon: Layers,
    tooltip: 'Stack Data Blocks with matching columns',
  },
  {
    id: 'build',
    title: 'Build',
    Icon: Calculator,
    tooltip: 'Create or change columns with expressions',
  },
  {
    id: 'sql',
    title: 'SQL',
    Icon: Code2,
    tooltip: 'Write SQL to query and transform project data',
  },
] as const;
type Tool = (typeof TOOLS)[number]['id'];
const EMPTY_INPUTS: [] = [];

export interface DataPreprocessingProps {
  base: string;
  nodes: ProjectNode[];
  active: boolean;
  editing?: boolean;
}

/** Retained forms, with project-owned inputs and DuckDB execution. No server providers mount here. */
export default function DataPreprocessingFeature(props: DataPreprocessingProps) {
  const tool = usePreprocessingInputs((state) => state.activeTool) as Tool;
  const activate = usePreprocessingInputs((state) => state.activate);
  const [visited, setVisited] = useState<Tool[]>([tool]);
  const setTool = (value: string) => {
    const next = TOOLS.find(({ id }) => id === value)?.id;
    if (next) {
      activate(next);
      setVisited((current) => (current.includes(next) ? current : [...current, next]));
    }
  };
  return (
    <div className="@container/preprocessing w-full min-w-0 space-y-4">
      <div className="flex items-center gap-2">
        <h1 className="text-heading-1 font-semibold">Data Builder</h1>
        <InfoIcon targetKey="preprocessing.overview" label="About Data Builder" />
      </div>
      {tool !== 'sql' && (
        <p className="text-body text-description">
          Create live Views that follow their inputs. Input Data Blocks stay unchanged.
        </p>
      )}
      <Tabs
        value={tool}
        onValueChange={(value) => {
          setTool(value);
        }}
      >
        <EditorTabs
          aria-label="Data Builder tools"
          activeTabId={tool}
          onActivate={(value) => {
            setTool(value);
          }}
          tabs={TOOLS.map(({ id, title, Icon, tooltip }) => ({
            id,
            title,
            tooltip,
            icon: <Icon className="size-4" />,
            tabDomId: `preprocessing-tab-${id}`,
            panelDomId: `preprocessing-panel-${id}`,
          }))}
        />
        {TOOLS.map(({ id }) => (
          <TabsContent
            key={id}
            forceMount
            value={id}
            id={`preprocessing-panel-${id}`}
            aria-labelledby={`preprocessing-tab-${id}`}
            hidden={id !== tool}
            className="pt-4 data-[state=inactive]:hidden"
          >
            {visited.includes(id) && (
              <Suspense fallback={<p>Loading preprocessing…</p>}>
                {id === 'sql' ? (
                  <SqlSubTab
                    base={props.base}
                    active={props.active && id === tool}
                    editing={props.editing ?? false}
                  />
                ) : (
                  <ToolPane {...props} tool={id} active={props.active && id === tool} />
                )}
              </Suspense>
            )}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}

function ToolPane({
  base,
  nodes,
  active,
  tool,
}: DataPreprocessingProps & { tool: Exclude<Tool, 'sql'> }) {
  const storedInputs = usePreprocessingInputs((state) => state.byTool[tool] ?? EMPTY_INPUTS);
  const join = usePreprocessingInputs((state) => state.join);
  const setJoin = usePreprocessingInputs((state) => state.setJoin);
  const inputs =
    tool === 'join' ? [join.left, join.right].filter((input) => input !== null) : storedInputs;
  const schemaNames = [...new Set(inputs.map((input) => input.node_id))];
  const setInputs = usePreprocessingInputs((state) => state.set);
  const [name, setName] = useState('');
  const [operationError, setOperationError] = useState<unknown>();
  const mutationKey = ['native', base, 'preprocessing-apply', tool];
  const pending = useIsMutating({ mutationKey });
  const projectNodes: NodeMetadata[] = nodes.map((node) => ({
    id: node.table_name,
    name: node.table_name,
    color: node.color,
    document: node.document_column,

    tokenizerModel: null,
  }));
  const schemas = useQueries({
    queries: schemaNames.map((node_id) => ({
      ...schemaQuery(base, node_id, true),
      enabled: active,
      meta: { reportError: false },
    })),
  });
  const columns = (node: Pick<NodeMetadata, 'id'>) =>
    mapArrowColumnsToInfo(schemas[schemaNames.indexOf(node.id)]?.data ?? []);
  const maxNodes = tool === 'join' ? 2 : tool === 'concat' ? 6 : 1;
  const picker = useNodeInputs({
    value: inputs,
    onChange: (next) => {
      setInputs(tool, next);
    },
    allNodes: projectNodes,
    getColumnInfos: columns,
    constraints: { maxNodes },
  });
  const initializedJoinPair = useRef<string | null>(null);
  const leftPicker = useNodeInputs({
    value: join.left ? [join.left] : EMPTY_INPUTS,
    onChange: (next) => {
      if (next[0]?.node_id !== join.left?.node_id) {
        initializedJoinPair.current = null;
      }
      setJoin('left', next[0] ?? null);
    },
    allNodes: projectNodes,
    getColumnInfos: columns,
    constraints: { maxNodes: 1 },
  });
  const rightPicker = useNodeInputs({
    value: join.right ? [join.right] : EMPTY_INPUTS,
    onChange: (next) => {
      if (next[0]?.node_id !== join.right?.node_id) {
        initializedJoinPair.current = null;
      }
      setJoin('right', next[0] ?? null);
    },
    allNodes: projectNodes,
    getColumnInfos: columns,
    constraints: { maxNodes: 1 },
  });
  const leftJoinSchema = schemas[schemaNames.indexOf(join.left?.node_id ?? '')]?.data;
  const rightJoinSchema = schemas[schemaNames.indexOf(join.right?.node_id ?? '')]?.data;
  useEffect(() => {
    if (tool !== 'join' || !active || !join.left || !join.right) return;
    const leftColumns = (leftJoinSchema ?? []).map((column) => column.name);
    const rightColumns = (rightJoinSchema ?? []).map((column) => column.name);
    if (!leftColumns.length || !rightColumns.length) return;
    const signature = JSON.stringify([
      join.left.node_id,
      join.right.node_id,
      leftColumns,
      rightColumns,
    ]);
    if (initializedJoinPair.current === signature) return;
    initializedJoinPair.current = signature;
    if (join.left.columnManuallySelected || join.right.columnManuallySelected) return;
    const shared = leftColumns.find((column) => rightColumns.includes(column));
    if (!shared || (join.left.column === shared && join.right.column === shared)) return;
    usePreprocessingInputs.setState({
      join: {
        left: { ...join.left, column: shared },
        right: { ...join.right, column: shared },
      },
    });
  }, [tool, active, join, leftJoinSchema, rightJoinSchema]);
  const first = picker.selectedNodes[0] ?? null;
  const id = first?.id ?? null;
  const selected = picker.selectedNodes.map((node) => node.id);
  const isLoading = { operations: pending > 0 };
  const onAlert = (message: string) => {
    setOperationError(message);
  };
  const inputPanel = () =>
    tool === 'join' ? (
      <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
        <JoinInputPanel
          base={base}
          active={active}
          role="Left"
          picker={leftPicker}
          onColumnChange={(nodeId, column) => {
            setJoin('left', { node_id: nodeId, column, columnManuallySelected: true });
          }}
        />
        <JoinInputPanel
          base={base}
          active={active}
          role="Right"
          picker={rightPicker}
          onColumnChange={(nodeId, column) => {
            setJoin('right', { node_id: nodeId, column, columnManuallySelected: true });
          }}
        />
      </div>
    ) : (
      <NodeInputsPanel
        disabled={!active}
        resolvedNodes={picker.resolvedNodes}
        availableNodes={picker.availableNodes}
        canAddMore={picker.canAddMore}
        maxNodes={maxNodes}
        onAddNodes={picker.addNodes}
        onRemoveNode={picker.removeNode}
        onClear={picker.clear}
        onColumnChange={picker.setColumn}
        showColumnPicker={false}
        columnLabel="Text column:"
        title="Data Builder inputs"
      />
    );
  const existingNames = nodes.map((node) => node.table_name);
  const operation: Record<Exclude<Tool, 'sql'>, DataBlockOperation> = {
    filter: 'flt',
    slice: 'slc',
    join: 'join',
    concat: 'stk',
    build: 'bld',
    group: 'grp',
    aggregate: 'agg',
    deduplicate: 'ddp',
  };
  const suggestedName = suggestDataBlockName(selected, operation[tool], existingNames);
  const baseProps = {
    existingNames,
    projectBase: base,
    isLoading,
    onAlert,
    renderNodeInputsPanel: inputPanel,
    previewEnabled: active,
  };
  const outputNameInput = (
    <Input
      aria-label="New Data Block name"
      placeholder={suggestedName}
      value={name}
      onChange={(event) => {
        setName(event.target.value);
      }}
      className="min-w-32 flex-1"
    />
  );
  const unchanged = (source: string, exclude?: string): ColumnMapping[] =>
    columns(
      projectNodes.find((node) => node.id === source) ?? {
        id: source,
        name: source,
        color: null,
        document: null,
        tokenizerModel: null,
      },
    )
      .filter((column) => column.name !== exclude)
      .map((column) => ({ source, column: column.name, output: column.name }));
  const single = (source: string, select: string, exclude?: string): Transformation => ({
    select,
    currentInput: source,
    mappings: unchanged(source),
    computedColumns: exclude ? [exclude] : [],
  });
  const filter = (source: string, request: FilterRequest): Transformation =>
    single(source, filterSelect(request));
  const build = (source: string, request: BuildColumnRequest): Transformation => {
    const column = resolveColumnName(
      request.column,
      unchanged(source).map((mapping) => mapping.column),
    );
    return single(
      source,
      columnSelect(
        column,
        buildExpression(request.definition, columns({ id: source })),
        unchanged(source).map((mapping) => mapping.column),
      ),
      column,
    );
  };
  const { mutateAsync: submit } = useMutation({
    mutationKey,
    meta: { reportError: false },
    mutationFn: async ({
      operation,
      outputName,
    }: {
      operation: Transformation | (() => Promise<Transformation>);
      outputName: string;
    }) =>
      applyTransformation(
        base,
        typeof operation === 'function' ? await operation() : operation,
        outputName,
      ),
  });
  function apply(
    operation: Transformation | (() => Promise<Transformation>),
    requestedName?: string,
  ) {
    setOperationError(undefined);
    const outputName = [requestedName?.trim(), name.trim()].find(Boolean) ?? suggestedName;
    return submit({ operation, outputName });
  }
  const renderTool = () => {
    if (tool === 'group' || tool === 'aggregate' || tool === 'deduplicate') {
      const Component =
        tool === 'group' ? GroupTool : tool === 'aggregate' ? AggregateTool : DeduplicateTool;
      return id ? (
        <Component
          key={id}
          base={base}
          source={id}
          columns={schemas[schemaNames.indexOf(id)]?.data ?? []}
          existingNames={existingNames}
          active={active}
          inputs={inputPanel()}
          suggested={suggestedName}
          documentColumn={first?.document ?? undefined}
        />
      ) : (
        inputPanel()
      );
    }
    if (tool === 'filter')
      return (
        <FilterSubTab
          {...baseProps}
          selectedNodeId={id}
          selectedNode={first}
          columnOptions={first ? columns(first) : []}
          filterNode={(source, request) => apply(filter(source, request), request.name)}
          filterPreview={({ nodeId, payload, page, pageSize, signal }) =>
            previewSql(base, resultSelect(filter(nodeId, payload)), page, pageSize, signal)
          }
        />
      );
    if (tool === 'slice')
      return (
        <SliceSubTab
          {...baseProps}
          selectedNodeId={id}
          selectedNode={first}
          sliceNode={(source, request) =>
            apply(single(source, sampleSelect(request)), request.name)
          }
          slicePreview={({ nodeId, payload, page, pageSize, signal }) =>
            previewSql(base, bindInput(sampleSelect(payload), nodeId), page, pageSize, signal)
          }
        />
      );
    if (tool === 'join')
      return (
        <JoinSubTab
          {...baseProps}
          leftColumns={
            join.left ? columns({ id: join.left.node_id }).map((column) => column.name) : undefined
          }
          rightColumns={
            join.right
              ? columns({ id: join.right.node_id }).map((column) => column.name)
              : undefined
          }
          left={
            leftPicker.resolvedNodes[0]
              ? {
                  node_id: leftPicker.resolvedNodes[0].id,
                  column: leftPicker.resolvedNodes[0].column,
                }
              : null
          }
          right={
            rightPicker.resolvedNodes[0]
              ? {
                  node_id: rightPicker.resolvedNodes[0].id,
                  column: rightPicker.resolvedNodes[0].column,
                }
              : null
          }
          joinNodes={(left, right, joinKind, leftKeys, rightKeys, newName) => {
            const leftColumns = unchanged(left);
            const rightColumns = unchanged(right);
            const select = joinSelect(
              left,
              right,
              joinKind,
              leftKeys[0],
              rightKeys[0],
              leftColumns.map((column) => column.column),
              rightColumns.map((column) => column.column),
            );
            return apply(async () => {
              const result = await querySql(base, [{ sql: `DESCRIBE SELECT * FROM (${select})` }]);
              return {
                select,
                mappings: joinColumnMappings(
                  leftColumns,
                  rightColumns,
                  joinKind,
                  leftKeys[0],
                  rightKeys[0],
                  Array.from(result, (row: Record<string, unknown>) => String(row.column_name)),
                ),
              };
            }, newName);
          }}
        />
      );
    if (tool === 'concat')
      return (
        <ConcatSubTab
          {...baseProps}
          selectedNodeIds={selected}
          projectNodes={projectNodes}
          getColumnInfos={columns}
          concatPreview={({ nodeIds, deduplicate, page, pageSize, signal }) =>
            previewSql(base, stackSelect(nodeIds, deduplicate), page, pageSize, signal)
          }
          concatNodes={(names, newName, deduplicate = false) =>
            apply(
              {
                select: stackSelect(names, deduplicate),
                mappings: names.flatMap((source) => unchanged(source)),
              },
              newName,
            )
          }
        />
      );
    return (
      <BuildSubTab
        {...baseProps}
        selectedNodes={picker.selectedNodes}
        getColumnInfos={columns}
        outputNameInput={outputNameInput}
        buildColumnApply={(source, request) => apply(build(source, request))}
        buildColumnPreview={({ nodeId, payload, page, pageSize, signal }) =>
          previewSql(base, resultSelect(build(nodeId, payload)), page, pageSize, signal)
        }
      />
    );
  };
  return (
    <>
      {operationError != null && (
        <OperationError title="Couldn't apply Builder operation" error={operationError} />
      )}
      {schemas.map((schema, index) =>
        schema.error ? (
          <OperationError
            key={schemaNames[index]}
            title="Couldn't load input columns"
            error={schema.error}
            onRetry={() => {
              void schema.refetch();
            }}
          />
        ) : null,
      )}
      {renderTool()}
    </>
  );
}

/** Each join role registers its own labelled input destination. */
function JoinInputPanel({
  role,
  picker,
  active,
  onColumnChange,
}: {
  base: string;
  active: boolean;
  role: 'Left' | 'Right';
  picker: UseNodeInputsResult;
  onColumnChange: UseNodeInputsResult['setColumn'];
}) {
  return (
    <NodeInputsPanel
      disabled={!active}
      title={`${role} input`}
      resolvedNodes={picker.resolvedNodes}
      availableNodes={picker.availableNodes}
      canAddMore={picker.canAddMore}
      maxNodes={1}
      onAddNodes={picker.addNodes}
      onRemoveNode={picker.removeNode}
      onClear={picker.clear}
      onColumnChange={onColumnChange}
      columnLabel={`${role} column:`}
    />
  );
}
