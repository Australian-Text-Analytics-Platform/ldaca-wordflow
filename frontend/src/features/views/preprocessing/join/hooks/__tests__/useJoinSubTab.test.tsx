import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Field, Int64, Utf8 } from 'apache-arrow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const previewNodeCreationTableMock = vi.hoisted(() => vi.fn());
const queryWorkspaceSqlTableMock = vi.hoisted(() => vi.fn());

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  previewNodeCreationTable: previewNodeCreationTableMock,
  queryWorkspaceSqlTable: queryWorkspaceSqlTableMock,
}));

import { useJoinSubTab } from '../useJoinSubTab';
import { projectWorkspaceNodeMetadata } from '@/features/workspace/common/workspaceNodeMetadata';

const createWrapper = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
};

describe('useJoinSubTab preview adapter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    previewNodeCreationTableMock.mockReset();
    queryWorkspaceSqlTableMock.mockReset();
    queryWorkspaceSqlTableMock.mockResolvedValue({ rows: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses request-owned projects and aborts the exact SDK signal on project switch', async () => {
    let resolveFirst: ((value: unknown) => void) | null = null;
    const firstResponse = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    previewNodeCreationTableMock
      .mockImplementationOnce(() => firstResponse)
      .mockResolvedValueOnce({
        rows: [{ id: 2 }],
        columns: ['id'],
        hasNext: false,
      });

    const workspaceNodes = [
      projectWorkspaceNodeMetadata({ id: 'left', name: 'Left' }),
      projectWorkspaceNodeMetadata({ id: 'right', name: 'Right' }),
    ];
    const { rerender } = renderHook(
      ({ workspaceId }) =>
        useJoinSubTab({
          selectedNodeIds: ['left', 'right'],
          selectedNodeColumns: {},
          setSelectedNodeColumns: vi.fn(),
          currentWorkspaceId: workspaceId,
          workspaceNodes,
          getColumnInfos: () => [
            { name: 'id', typeName: 'Utf8', field: new Field('id', new Utf8()) },
          ],
          joinNodes: vi.fn(),
          isLoading: { operations: false },
          onAlert: vi.fn(),
        }),
      { initialProps: { workspaceId: 'workspace-request-1' }, wrapper: createWrapper() },
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    const firstOptions = previewNodeCreationTableMock.mock.calls[0]?.[0] as {
      path: { workspace_id: string };
      body: Record<string, unknown>;
      signal: AbortSignal;
    };
    expect(firstOptions.path).toEqual({ workspace_id: 'workspace-request-1' });
    expect(firstOptions.body).toMatchObject({
      kind: 'join',
      left_node_id: 'left',
      right_node_id: 'right',
      left_on: 'id',
      right_on: 'id',
      how: 'left',
    });
    expect(firstOptions.signal.aborted).toBe(false);

    rerender({ workspaceId: 'workspace-request-2' });
    expect(firstOptions.signal.aborted).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    const secondOptions = previewNodeCreationTableMock.mock.calls[1]?.[0] as {
      path: { workspace_id: string };
      signal: AbortSignal;
    };
    expect(secondOptions.path).toEqual({ workspace_id: 'workspace-request-2' });
    expect(secondOptions.signal).not.toBe(firstOptions.signal);
    expect(secondOptions.signal.aborted).toBe(false);

    await act(async () => {
      resolveFirst?.({
        rows: [{ id: 1 }],
        columns: ['id'],
        hasNext: false,
      });
      await firstResponse;
    });
  });

  it('selects the first shared column when both nodes still use their defaults', () => {
    const setSelectedNodeColumns = vi.fn();
    const workspaceNodes = [
      projectWorkspaceNodeMetadata({ id: 'left', name: 'Tweets' }),
      projectWorkspaceNodeMetadata({ id: 'right', name: 'Candidates' }),
    ];

    renderHook(
      () =>
        useJoinSubTab({
          selectedNodeIds: ['left', 'right'],
          selectedNodeColumns: {
            left: 'tweet_id',
            right: 'party',
          },
          setSelectedNodeColumns,
          currentWorkspaceId: null,
          workspaceNodes,
          getColumnInfos: (node) =>
            node.id === 'left'
              ? [
                  {
                    name: 'tweet_id',
                    typeName: 'Utf8',
                    field: new Field('tweet_id', new Utf8()),
                  },
                  {
                    name: 'username',
                    typeName: 'Utf8',
                    field: new Field('username', new Utf8()),
                  },
                ]
              : [
                  { name: 'party', typeName: 'Utf8', field: new Field('party', new Utf8()) },
                  {
                    name: 'username',
                    typeName: 'Utf8',
                    field: new Field('username', new Utf8()),
                  },
                ],
          joinNodes: vi.fn(),
          isLoading: { operations: false },
          onAlert: vi.fn(),
        }),
      { wrapper: createWrapper() },
    );

    expect(setSelectedNodeColumns).toHaveBeenCalledOnce();
    expect(setSelectedNodeColumns).toHaveBeenCalledWith({
      left: 'username',
      right: 'username',
    });
  });

  // The tables of issue 541: a speaker code is unique within a file only.
  const turnsAndSpeakers = () => {
    const text = (name: string) => ({ name, typeName: 'Utf8', field: new Field(name, new Utf8()) });
    const whole = (name: string) => ({
      name,
      typeName: 'Int64',
      field: new Field(name, new Int64()),
    });
    const workspaceNodes = [
      projectWorkspaceNodeMetadata({ id: 'left', name: 'turns' }),
      projectWorkspaceNodeMetadata({ id: 'right', name: 'speakers' }),
    ];
    const joinNodes = vi.fn().mockResolvedValue({ name: 'joined' });
    const view = renderHook(
      ({ columns }: { columns: Record<string, string> }) =>
        useJoinSubTab({
          selectedNodeIds: ['left', 'right'],
          selectedNodeColumns: columns,
          setSelectedNodeColumns: vi.fn(),
          currentWorkspaceId: 'workspace-1',
          workspaceNodes,
          getColumnInfos: (node) =>
            node.id === 'left'
              ? [text('source_file'), whole('turn_number'), text('speaker_code'), text('text')]
              : [text('source_file'), text('speaker_code'), text('speaker'), whole('born')],
          joinNodes,
          isLoading: { operations: false },
          onAlert: vi.fn(),
        }),
      {
        initialProps: { columns: { left: 'source_file', right: 'source_file' } },
        wrapper: createWrapper(),
      },
    );
    return { ...view, joinNodes };
  };
  // The preview arrives after its delay; the match counts are asked for once
  // it has, and arrive in a second round.
  const settle = async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
  };
  const lastPreviewBody = () =>
    (previewNodeCreationTableMock.mock.calls.at(-1)?.[0] as { body: Record<string, unknown> }).body;

  it('opens with one pair and sends it as two column names', async () => {
    previewNodeCreationTableMock.mockResolvedValue({
      rows: [{ a: 1 }],
      columns: ['a'],
      hasNext: false,
    });
    const { result } = turnsAndSpeakers();
    await settle();

    expect(result.current.pairs.rows).toHaveLength(1);
    expect(result.current.pairs.rows[0]).toMatchObject({
      left: 'source_file',
      right: 'source_file',
      removable: false,
      mismatch: null,
    });
    expect(lastPreviewBody()).toMatchObject({ left_on: 'source_file', right_on: 'source_file' });
  });

  it('adds a pair filled with the next shared column and sends both pairs as lists', async () => {
    previewNodeCreationTableMock.mockResolvedValue({
      rows: [{ a: 1 }],
      columns: ['a'],
      hasNext: false,
    });
    const { result, joinNodes } = turnsAndSpeakers();
    await settle();

    act(() => {
      result.current.pairs.add();
    });
    await settle();

    expect(result.current.pairs.rows.map((row) => [row.left, row.right])).toEqual([
      ['source_file', 'source_file'],
      ['speaker_code', 'speaker_code'],
    ]);
    expect(result.current.pairs.rows[1]?.removable).toBe(true);
    // A column in one pair is not offered to the other pair on that side.
    expect(result.current.pairs.rows[0]?.leftOptions.map((option) => option.value)).toEqual([
      'source_file',
      'turn_number',
      'text',
    ]);
    expect(lastPreviewBody()).toMatchObject({
      left_on: ['source_file', 'speaker_code'],
      right_on: ['source_file', 'speaker_code'],
    });

    await act(async () => {
      await result.current.apply.run();
    });
    expect(joinNodes).toHaveBeenCalledWith(
      'left',
      'right',
      'left',
      ['source_file', 'speaker_code'],
      ['source_file', 'speaker_code'],
      'turns_left_join_speakers',
    );

    act(() => {
      result.current.pairs.remove(1);
    });
    expect(result.current.pairs.rows).toHaveLength(1);
  });

  it('waits for an added pair to be completed, and says why two columns cannot match', async () => {
    previewNodeCreationTableMock.mockResolvedValue({
      rows: [{ a: 1 }],
      columns: ['a'],
      hasNext: false,
    });
    const { result } = turnsAndSpeakers();
    await settle();
    act(() => {
      result.current.pairs.add();
    });
    act(() => {
      result.current.pairs.add();
    });
    await settle();
    const callsBefore = previewNodeCreationTableMock.mock.calls.length;

    // The third pair has no shared column left, so it starts empty.
    expect(result.current.pairs.rows[2]).toMatchObject({ left: '', right: '' });
    expect(result.current.apply.disabled).toBe(true);
    expect(result.current.apply.disabledReason).toBe(
      'Choose a column on both sides of every pair, or remove the pair that is not needed.',
    );

    act(() => {
      result.current.pairs.setColumn(2, 'left', 'text');
    });
    act(() => {
      result.current.pairs.setColumn(2, 'right', 'born');
    });
    await settle();

    expect(result.current.pairs.rows[2]?.mismatch).toContain(
      '"text" (text) and "born" (whole number) are different types',
    );
    expect(result.current.apply.disabledReason).toContain('are different types');
    // Neither the unfinished pair nor the mismatched one asked for a preview.
    expect(previewNodeCreationTableMock.mock.calls).toHaveLength(callsBefore);
  });

  const counts = (overrides: Record<string, number> = {}) => ({
    rows: [
      {
        left_rows: 37,
        right_rows: 7,
        left_matched: 36,
        right_matched: 6,
        matched_pairs: 36,
        repeated_keys: 0,
        ...overrides,
      },
    ],
  });

  it('notes when the chosen columns repeat in both Data Blocks, except for Keep matches', async () => {
    previewNodeCreationTableMock.mockResolvedValue({
      rows: [{ a: 1 }],
      columns: ['a'],
      hasNext: false,
    });
    queryWorkspaceSqlTableMock.mockResolvedValue(counts({ matched_pairs: 84, repeated_keys: 3 }));
    const { result } = turnsAndSpeakers();
    await settle();

    expect(result.current.pairs.multiplyNote).toBe(
      'Both Data Blocks have several rows with the same "source_file", so each of those rows in turns is paired with every one of them in speakers. If rows should match on more columns, add another pair of columns.',
    );
    const options = queryWorkspaceSqlTableMock.mock.calls[0]?.[0] as {
      body: { node_ids: string[]; sql: string };
    };
    expect(options.body.node_ids).toEqual(['left', 'right']);
    expect(options.body.sql).toContain('AS repeated_keys');

    act(() => {
      result.current.setJoinType('semi');
    });
    await settle();
    expect(result.current.pairs.multiplyNote).toBeNull();
    // The counts do not depend on the join type, so nothing was counted again.
    expect(queryWorkspaceSqlTableMock).toHaveBeenCalledOnce();
  });

  it('shows no note when the key is unique in either Data Block', async () => {
    previewNodeCreationTableMock.mockResolvedValue({
      rows: [{ a: 1 }],
      columns: ['a'],
      hasNext: false,
    });
    queryWorkspaceSqlTableMock.mockResolvedValue(counts());
    const { result } = turnsAndSpeakers();
    await settle();

    expect(queryWorkspaceSqlTableMock).toHaveBeenCalled();
    expect(result.current.pairs.multiplyNote).toBeNull();
  });

  it('summarises the matches above the preview, and follows the join type', async () => {
    previewNodeCreationTableMock.mockResolvedValue({
      rows: [{ a: 1 }],
      columns: ['a'],
      hasNext: false,
    });
    queryWorkspaceSqlTableMock.mockResolvedValue(counts());
    const { result } = turnsAndSpeakers();
    await settle();

    expect(result.current.matchSummary).toEqual({
      status: 'ready',
      sentences: [
        '36 of 37 rows of turns have a match in speakers; 1 does not.',
        '1 of 7 rows of speakers matches nothing in turns.',
        'The result will have 37 rows.',
      ],
      nothingMatches: false,
    });

    act(() => {
      result.current.setJoinType('inner');
    });
    expect(result.current.matchSummary).toMatchObject({
      sentences: expect.arrayContaining(['The result will have 36 rows.']),
    });
  });

  it('counts only after the preview page has arrived, and says it is counting', async () => {
    let arrive: ((value: unknown) => void) | null = null;
    previewNodeCreationTableMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          arrive = resolve;
        }),
    );
    let finish: ((value: unknown) => void) | null = null;
    queryWorkspaceSqlTableMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { result } = turnsAndSpeakers();
    await settle();

    expect(queryWorkspaceSqlTableMock).not.toHaveBeenCalled();
    expect(result.current.matchSummary).toEqual({ status: 'counting' });

    await act(async () => {
      arrive?.({ rows: [{ a: 1 }], columns: ['a'], hasNext: false });
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(queryWorkspaceSqlTableMock).toHaveBeenCalledOnce();
    expect(result.current.matchSummary).toEqual({ status: 'counting' });

    await act(async () => {
      finish?.(counts({ left_matched: 0, right_matched: 0, matched_pairs: 0 }));
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(result.current.matchSummary).toMatchObject({ status: 'ready', nothingMatches: true });
  });

  it('says quietly when the matches could not be counted, and nothing while a pair is unfinished', async () => {
    previewNodeCreationTableMock.mockResolvedValue({
      rows: [{ a: 1 }],
      columns: ['a'],
      hasNext: false,
    });
    queryWorkspaceSqlTableMock.mockRejectedValue(new Error('no'));
    const { result } = turnsAndSpeakers();
    await settle();

    expect(result.current.matchSummary).toEqual({ status: 'failed' });
    expect(result.current.pairs.multiplyNote).toBeNull();

    act(() => {
      result.current.pairs.add();
    });
    act(() => {
      result.current.pairs.add();
    });
    expect(result.current.matchSummary).toEqual({ status: 'none' });
  });
});
