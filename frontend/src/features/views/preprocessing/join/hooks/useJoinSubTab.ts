import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { previewNodeCreationTable, queryWorkspaceSqlTable } from '@/api';
import type { SearchableSelectOption } from '@/components/ui/searchable-select';
import { columnOption } from '@/features/workspace/common/columnTypeOptions';
import type { WorkspaceNodeMetadata } from '@/features/workspace/common/workspaceNodeMetadata';
import type { ColumnInfo } from '@/features/workspace/data-view/utils/columnTypes';
import { arrowTypeDisplayName } from '@/lib/arrow/arrowTable';
import { queryKeys } from '@/lib/queryKeys';
import { usePreprocessingPreview } from '../../hooks/usePreprocessingPreview';
import type {
  JoinPreviewRequestPayload,
  JoinType,
  PreviewPagination,
  PreviewRow,
} from '../../types';
import { dedupeNodeIds } from '@/features/workspace/common/utils/selectionUtils';
import { isSupportedColumnField } from '@/lib/arrow/semanticTypes';
import { toast } from 'sonner';
import { createdBlockName } from '../../builder/createdBlockName';
import {
  type JoinColumn,
  type JoinPair,
  type JoinSide,
  joinTypeMultipliesRows,
  matchSummarySentences,
  matchSummarySql,
  multiplyNote,
  nextPair,
  nothingMatches,
  pairColumnOptions,
  pairsComplete,
  pairTypeMismatch,
  readMatchSummary,
} from '../joinPairs';

export interface JoinSubTabProps {
  selectedNodeIds: string[];
  /** The first pair's column of each Data Block, kept with the Data Builder's inputs. */
  selectedNodeColumns: Record<string, string>;
  setSelectedNodeColumns: (columns: Record<string, string>) => void;
  currentWorkspaceId: string | null;
  workspaceNodes: WorkspaceNodeMetadata[];
  getColumnInfos: (node: WorkspaceNodeMetadata) => ColumnInfo[];
  joinNodes: (
    leftNodeId: string,
    rightNodeId: string,
    joinType: JoinType,
    leftColumns: string[],
    rightColumns: string[],
    newNodeName?: string,
  ) => Promise<unknown>;
  isLoading: {
    operations: boolean;
  };
  onPreviewSuccess?: () => void;
  /** A toast; pass the error to show its reason and Details (issue 205). */
  onAlert: (message: string, cause?: unknown) => void;
}

/** One row of the Join card: a pair of columns, what each picker offers, and what is wrong with it. */
export interface JoinPairRow {
  left: string;
  right: string;
  leftOptions: SearchableSelectOption[];
  rightOptions: SearchableSelectOption[];
  /** Why these two columns cannot match, or null. */
  mismatch: string | null;
  /** Every pair past the first can be removed. */
  removable: boolean;
}

interface JoinPairsConfig {
  /** False until two different Data Blocks are chosen; the rows are then empty. */
  available: boolean;
  leftName: string;
  rightName: string;
  rows: JoinPairRow[];
  setColumn: (row: number, side: JoinSide, column: string) => void;
  /** Adds a pair, filled with the next column name both Data Blocks share. */
  add: () => void;
  remove: (row: number) => void;
  /** Says that the join will multiply rows, or null. */
  multiplyNote: string | null;
}

/**
 * The match summary above the preview (issue 542): nothing to say yet, the
 * counts on their way, the sentences, or a count that could not be made.
 */
export type JoinMatchSummary =
  | { status: 'none' }
  | { status: 'counting' }
  | { status: 'failed' }
  | {
      status: 'ready';
      sentences: string[];
      /** No left row found a match, which usually means the wrong columns. */
      nothingMatches: boolean;
    };

interface JoinPreviewConfig {
  columns: string[];
  data: PreviewRow[];
  pagination: PreviewPagination | null;
  loading: boolean;
  error: string | null;
  ready: boolean;
  readyMessage: string;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}

interface JoinApplyState {
  run: () => Promise<void>;
  disabled: boolean;
  disabledReason: string | undefined;
  isBusy: boolean;
}

export interface UseJoinSubTabResult {
  joinType: JoinType;
  setJoinType: (value: JoinType) => void;
  joinNewNodeName: string;
  setJoinNewNodeName: (value: string) => void;
  joinNamePlaceholder: string;
  pairs: JoinPairsConfig;
  matchSummary: JoinMatchSummary;
  preview: JoinPreviewConfig;
  apply: JoinApplyState;
  showActivityTag: boolean;
}

/** Names the two Data Blocks and their columns, so pairs added for one schema are not kept for another. */
const columnsKey = (columns: string[]): string => columns.join('\0');

/** One column of a join key is sent as its name, several as a list, the shapes the server saves. */
const joinKey = (columns: string[]): string | string[] =>
  columns.length === 1 ? (columns[0] ?? '') : columns;

/**
 * Owns Join sub-tab state. The component consumes this hook for the pairs of
 * columns to match, the join type, preview fetching, and apply controls.
 * Used by `JoinSubTab`.
 *
 * Rows match on pairs of columns (issue 541). The first pair is kept with the
 * Data Builder's inputs, as the single pair always was, so it survives a
 * reload; pairs added after it live here and go when the Data Blocks or
 * their columns change.
 */
export const useJoinSubTab = (props: JoinSubTabProps): UseJoinSubTabResult => {
  const {
    selectedNodeIds,
    selectedNodeColumns,
    setSelectedNodeColumns,
    currentWorkspaceId,
    workspaceNodes,
    getColumnInfos,
    joinNodes,
    isLoading,
    onPreviewSuccess,
    onAlert,
  } = props;

  const [addedPairs, setAddedPairs] = useState<{ signature: string; pairs: JoinPair[] }>({
    signature: '',
    pairs: [],
  });
  const [joinType, setJoinType] = useState<JoinType>('left');
  const [joinNewNodeName, setJoinNewNodeName] = useState('');
  const [isJoining, setIsJoining] = useState(false);

  const workspaceNodeMap = new Map(workspaceNodes.map((node) => [node.id, node]));

  const joinNodeIds = dedupeNodeIds(selectedNodeIds);
  const joinLeftNodeId = joinNodeIds[0] ?? '';
  const joinRightNodeId = joinNodeIds[1] ?? '';
  const leftName = workspaceNodeMap.get(joinLeftNodeId)?.name ?? '';
  const rightName = workspaceNodeMap.get(joinRightNodeId)?.name ?? '';

  /** The columns of one Data Block that a join key can use, with their types. */
  const joinColumnInfos = (nodeId: string): ColumnInfo[] => {
    const node = workspaceNodeMap.get(nodeId);
    return node
      ? getColumnInfos(node).filter((column) => isSupportedColumnField(column.field))
      : [];
  };
  const leftInfos = joinLeftNodeId ? joinColumnInfos(joinLeftNodeId) : [];
  const rightInfos = joinRightNodeId ? joinColumnInfos(joinRightNodeId) : [];
  const toJoinColumn = (column: ColumnInfo): JoinColumn => ({
    name: column.name,
    typeLabel: arrowTypeDisplayName(column.field),
  });
  const leftJoinColumns = leftInfos.map(toJoinColumn);
  const rightJoinColumns = rightInfos.map(toJoinColumn);
  const leftColumns = leftInfos.map((column) => column.name);
  const rightColumns = rightInfos.map((column) => column.name);

  const sharedColumns = (() => {
    if (!joinLeftNodeId || !joinRightNodeId) return [] as string[];
    return leftColumns.filter((column) => rightColumns.includes(column));
  })();

  const preferredJoinColumn = sharedColumns[0];
  const joinPairSignature =
    joinLeftNodeId && joinRightNodeId && leftColumns.length > 0 && rightColumns.length > 0
      ? [joinLeftNodeId, joinRightNodeId, columnsKey(leftColumns), columnsKey(rightColumns)].join(
          '\0',
        )
      : '';
  const initializedJoinPairRef = useRef<string | null>(null);
  const selectedLeftColumn = selectedNodeColumns[joinLeftNodeId] ?? '';
  const selectedRightColumn = selectedNodeColumns[joinRightNodeId] ?? '';
  const defaultLeftColumn = leftColumns[0] ?? '';
  const defaultRightColumn = rightColumns[0] ?? '';

  // The first pair starts as the first column name both Data Blocks share,
  // unless a column was already chosen for either.
  useEffect(() => {
    if (!joinPairSignature) {
      initializedJoinPairRef.current = null;
      return;
    }
    if (initializedJoinPairRef.current === joinPairSignature) return;
    initializedJoinPairRef.current = joinPairSignature;
    if (!preferredJoinColumn) return;

    const alreadyUsesFirstShared =
      selectedLeftColumn === preferredJoinColumn && selectedRightColumn === preferredJoinColumn;
    const stillUsesInitialDefaults =
      (!selectedLeftColumn || selectedLeftColumn === defaultLeftColumn) &&
      (!selectedRightColumn || selectedRightColumn === defaultRightColumn);
    if (alreadyUsesFirstShared || !stillUsesInitialDefaults) return;

    setSelectedNodeColumns({
      [joinLeftNodeId]: preferredJoinColumn,
      [joinRightNodeId]: preferredJoinColumn,
    });
  }, [
    defaultLeftColumn,
    defaultRightColumn,
    joinLeftNodeId,
    joinPairSignature,
    joinRightNodeId,
    preferredJoinColumn,
    selectedLeftColumn,
    selectedRightColumn,
    setSelectedNodeColumns,
  ]);

  const twoDataBlocks = Boolean(
    joinLeftNodeId && joinRightNodeId && joinLeftNodeId !== joinRightNodeId,
  );
  const firstPair: JoinPair = {
    left: leftColumns.includes(selectedLeftColumn)
      ? selectedLeftColumn
      : (preferredJoinColumn ?? defaultLeftColumn),
    right: rightColumns.includes(selectedRightColumn)
      ? selectedRightColumn
      : (preferredJoinColumn ?? defaultRightColumn),
  };
  // Pairs added for other Data Blocks or other columns are not kept.
  const laterPairs = addedPairs.signature === joinPairSignature ? addedPairs.pairs : [];
  const pairs: JoinPair[] = twoDataBlocks ? [firstPair, ...laterPairs] : [];
  const setLaterPairs = (next: JoinPair[]) => {
    setAddedPairs({ signature: joinPairSignature, pairs: next });
  };

  const fieldOf = (infos: ColumnInfo[], name: string) =>
    infos.find((column) => column.name === name)?.field;
  const pairRows: JoinPairRow[] = pairs.map((pair, row) => ({
    left: pair.left,
    right: pair.right,
    leftOptions: pairColumnOptions(leftJoinColumns, pairs, 'left', row).map((column) =>
      columnOption(column.name, fieldOf(leftInfos, column.name)),
    ),
    rightOptions: pairColumnOptions(rightJoinColumns, pairs, 'right', row).map((column) =>
      columnOption(column.name, fieldOf(rightInfos, column.name)),
    ),
    mismatch: pairTypeMismatch(pair, leftJoinColumns, rightJoinColumns),
    removable: row > 0,
  }));
  const firstMismatch = pairRows.find((row) => row.mismatch)?.mismatch ?? null;

  const handlePairColumnChange = (row: number, side: JoinSide, column: string) => {
    if (row === 0) {
      setSelectedNodeColumns({ [side === 'left' ? joinLeftNodeId : joinRightNodeId]: column });
      return;
    }
    setLaterPairs(
      laterPairs.map((pair, index) => (index === row - 1 ? { ...pair, [side]: column } : pair)),
    );
  };
  const handleAddPair = () => {
    setLaterPairs([...laterPairs, nextPair(leftJoinColumns, rightJoinColumns, pairs)]);
  };
  const handleRemovePair = (row: number) => {
    if (row === 0) return;
    setLaterPairs(laterPairs.filter((_, index) => index !== row - 1));
  };

  const joinConfigReady = twoDataBlocks && pairsComplete(pairs) && firstMismatch === null;

  const joinConfigIssues = (() => {
    if (!joinLeftNodeId || !joinRightNodeId) {
      return 'Pick two Data Blocks to configure a join.';
    }
    if (joinLeftNodeId === joinRightNodeId) {
      return 'Select two different Data Blocks to join. Joining a Data Block to itself is not supported yet.';
    }
    if (!pairsComplete(pairs)) {
      return pairs.length > 1
        ? 'Choose a column on both sides of every pair, or remove the pair that is not needed.'
        : 'Choose the columns that should match between the two Data Blocks.';
    }
    return firstMismatch ?? '';
  })();

  const pairLeftColumns = pairs.map((pair) => pair.left);
  const pairRightColumns = pairs.map((pair) => pair.right);

  const autoJoinName = (() => {
    if (!twoDataBlocks) return '';
    if (!leftName || !rightName) return '';
    const how =
      joinType === 'semi' ? 'matching' : joinType === 'anti' ? 'not_matching' : `${joinType}_join`;
    return `${leftName}_${how}_${rightName}`.replace(/\s+/g, '_');
  })();

  const joinPreviewRequest: JoinPreviewRequestPayload | null = (() => {
    if (!currentWorkspaceId || !joinConfigReady) return null;
    return {
      workspaceId: currentWorkspaceId,
      leftNodeId: joinLeftNodeId,
      rightNodeId: joinRightNodeId,
      leftOn: pairLeftColumns,
      rightOn: pairRightColumns,
      joinType,
    };
  })();

  /**
   * Adapts the generated join preview endpoint to the shared preprocessing
   * preview hook result shape.
   * Passed to `usePreprocessingPreviewState` as its request fetcher.
   * Steps: translate the request into generated-client query params, call the preview API,
   * and normalize rows/columns/pagination for the shared preview table.
   */
  const joinPreviewFetcher = async ({
    request,
    page,
    pageSize,
    signal,
  }: {
    request: JoinPreviewRequestPayload;
    page: number;
    pageSize: number;
    signal: AbortSignal;
  }) => {
    const response = await previewNodeCreationTable({
      path: { workspace_id: request.workspaceId },
      body: {
        kind: 'join',
        left_node_id: request.leftNodeId,
        right_node_id: request.rightNodeId,
        left_on: joinKey(request.leftOn),
        right_on: joinKey(request.rightOn),
        how: request.joinType,
      },
      query: {
        page,
        page_size: pageSize,
      },
      signal,
    });
    onPreviewSuccess?.();
    return {
      data: response.rows as PreviewRow[],
      columns: response.columns,
      pagination: {
        page,
        page_size: pageSize,
        has_next: response.hasNext,
      },
    };
  };

  const {
    data: joinPreviewData,
    columns: joinPreviewColumns,
    pagination: joinPreviewPagination,
    loading: joinPreviewLoading,
    error: joinPreviewError,
    ready: joinPreviewReady,
    page: joinPreviewPage,
    pageSize: joinPreviewPageSize,
    setPage: setJoinPreviewPage,
    setPageSize: setJoinPreviewPageSize,
  } = usePreprocessingPreview<JoinPreviewRequestPayload>({
    request: joinPreviewRequest,
    identity: joinPreviewRequest
      ? {
          workspaceId: joinPreviewRequest.workspaceId,
          operation: 'join',
          nodeIds: [joinPreviewRequest.leftNodeId, joinPreviewRequest.rightNodeId],
        }
      : null,
    fetcher: joinPreviewFetcher,
  });

  // How well the two Data Blocks match (issue 542), and whether the join will
  // multiply rows (issue 541): one count over all rows of both. It starts
  // once the preview page has arrived, so it never holds the preview up, and
  // it does not depend on the join type, so changing the type recounts nothing.
  const summarySql = joinConfigReady
    ? matchSummarySql(joinLeftNodeId, joinRightNodeId, pairs)
    : null;
  // The pairs whose preview has arrived. Remembered, so a later preview of
  // the same pairs (another join type, another page) does not count again.
  const [previewedSql, setPreviewedSql] = useState<string | null>(null);
  if (
    summarySql &&
    summarySql !== previewedSql &&
    joinPreviewReady &&
    !joinPreviewLoading &&
    !joinPreviewError
  ) {
    setPreviewedSql(summarySql);
  }
  const matchCounts = useQuery({
    queryKey: queryKeys.workspaceSql(
      currentWorkspaceId ?? '',
      [joinLeftNodeId, joinRightNodeId],
      summarySql ?? '',
      1,
      1,
    ),
    enabled: Boolean(currentWorkspaceId && summarySql && summarySql === previewedSql),
    retry: false,
    queryFn: async ({ signal }) => {
      if (!currentWorkspaceId || !summarySql) throw new Error('Missing query identity');
      const page = await queryWorkspaceSqlTable({
        path: { workspace_id: currentWorkspaceId },
        body: {
          mode: 'query',
          node_ids: [joinLeftNodeId, joinRightNodeId],
          sql: summarySql,
          page: 1,
          page_size: 1,
        },
        signal,
      });
      return readMatchSummary(page.rows[0]);
    },
  });
  const summary = summarySql ? (matchCounts.data ?? null) : null;
  const matchSummary: JoinMatchSummary = (() => {
    if (!summarySql || !currentWorkspaceId || joinPreviewError) return { status: 'none' };
    if (summary) {
      return {
        status: 'ready',
        sentences: matchSummarySentences(summary, joinType, leftName, rightName),
        nothingMatches: nothingMatches(summary),
      };
    }
    // The counts came back unreadable, or the query failed: say so quietly.
    if (matchCounts.isError || matchCounts.isSuccess) return { status: 'failed' };
    return { status: 'counting' };
  })();
  const rowsWillMultiply =
    summary !== null && summary.repeatedKeys > 0 && joinTypeMultipliesRows(joinType);

  /**
   * Updates preview rows-per-page for the join preview table.
   * Returned as `preview.onPageSizeChange`.
   */
  const handleJoinPreviewPageSizeChange = (size: number) => {
    setJoinPreviewPageSize(size);
  };

  // A pair that cannot match says why beside itself; the preview only points there.
  const readyMessage = firstMismatch
    ? 'Choose columns of the same type in the pair marked above to see a preview.'
    : joinConfigIssues || 'Select two Data Blocks and configure the join to view a preview.';

  /**
   * Applies the join with the current node pair, join type, pairs of columns,
   * and optional output name.
   * Returned as `apply.run` for `JoinSubTab`.
   */
  const handleApplyJoin = async () => {
    if (!joinConfigReady) {
      onAlert(joinConfigIssues || 'Choose two different Data Blocks and the columns to match.');
      return;
    }
    const requestedName = joinNewNodeName.trim() || autoJoinName || undefined;
    try {
      setIsJoining(true);
      const created: unknown = await joinNodes(
        joinLeftNodeId,
        joinRightNodeId,
        joinType,
        pairLeftColumns,
        pairRightColumns,
        requestedName,
      );
      toast.success(`Added ${createdBlockName(created, requestedName)} to the Project.`);
    } catch (error) {
      onAlert("Couldn't create the Data Block.", error);
    } finally {
      setIsJoining(false);
    }
  };

  const previewIsEmpty =
    joinConfigReady &&
    joinPreviewReady &&
    !joinPreviewLoading &&
    !joinPreviewError &&
    joinPreviewData.length === 0;

  const applyDisabled =
    !joinConfigReady ||
    !currentWorkspaceId ||
    isJoining ||
    isLoading.operations ||
    previewIsEmpty ||
    !!joinPreviewError;

  const applyDisabledReason: string | undefined = (() => {
    if (isJoining || isLoading.operations) return undefined;
    if (!joinConfigReady) return joinConfigIssues || 'Configure the join first';
    if (joinPreviewError)
      return 'Fix the error shown in Preview join output before adding to Project';
    if (previewIsEmpty)
      return 'The current join produces no matching rows — adjust the join type or key columns';
    return undefined;
  })();

  /**
   * Wraps join type state so the return object exposes a named setter.
   * Returned to `JoinSubTab` as `setJoinType`.
   */
  const handleSetJoinType = (value: JoinType) => {
    setJoinType(value);
  };

  return {
    joinType,
    setJoinType: handleSetJoinType,
    joinNewNodeName,
    setJoinNewNodeName,
    joinNamePlaceholder: autoJoinName || 'Joined Data Block',
    pairs: {
      available: twoDataBlocks,
      leftName,
      rightName,
      rows: pairRows,
      setColumn: handlePairColumnChange,
      add: handleAddPair,
      remove: handleRemovePair,
      multiplyNote: rowsWillMultiply ? multiplyNote(pairs, leftName, rightName) : null,
    },
    matchSummary,
    preview: {
      columns: joinPreviewColumns,
      data: joinPreviewData,
      pagination: joinPreviewPagination,
      loading: joinPreviewLoading,
      error: joinPreviewError,
      ready: joinPreviewReady,
      readyMessage,
      page: joinPreviewPage,
      pageSize: joinPreviewPageSize,
      onPageChange: setJoinPreviewPage,
      onPageSizeChange: handleJoinPreviewPageSizeChange,
    },
    apply: {
      run: handleApplyJoin,
      disabled: applyDisabled,
      disabledReason: applyDisabledReason,
      isBusy: isJoining,
    },
    showActivityTag: isJoining || isLoading.operations,
  };
};
