import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import type {
  NodeResultView,
  TokenFrequencyStatisticsEntry,
} from '@/features/views/token-frequency/tokenFrequencyAdapters';
import { TokenFrequencySingleTokenSection } from '../TokenFrequencySingleTokenSection';
import { TokenFrequencyUnifiedTokenSection } from '../TokenFrequencyUnifiedTokenSection';

vi.mock('@/components/help/HelpIcon', () => ({
  default: () => <span data-testid="help-icon" />,
}));

vi.mock('@/components/help/InfoIcon', () => ({
  default: () => <span data-testid="info-icon" />,
}));

vi.mock('@/features/views/common/components/ResponsiveWordCloud', () => ({
  ResponsiveWordCloud: ({
    words,
    color = 'currentColor',
    svgRef,
    onWordClick,
    onWordContextMenu,
  }: {
    words: { text: string; value: number; color?: string }[];
    color?: string;
    svgRef?: (element: SVGSVGElement | null) => void;
    onWordClick?: (word: string) => void;
    onWordContextMenu?: (word: string) => void;
  }) => (
    <svg
      ref={svgRef}
      data-testid="mock-wordcloud"
      aria-label={words.map((word) => `${word.text}: ${String(word.value)}`).join(', ')}
    >
      {words.map((word) => (
        <text
          key={word.text}
          fill={word.color ?? color}
          onClick={() => {
            onWordClick?.(word.text);
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            onWordContextMenu?.(word.text);
          }}
        >
          {word.text}
        </text>
      ))}
    </svg>
  ),
}));

const buildNodeResult = (overrides: Partial<NodeResultView> = {}): NodeResultView => ({
  nodeId: overrides.nodeId ?? 'node-1',
  displayName: overrides.displayName ?? 'Node 1',
  rows: overrides.rows ?? [{ token: 'alpha', frequency: 12 }],
  metadata: overrides.metadata ?? {},
  filteredRows: overrides.filteredRows ?? [{ token: 'alpha', frequency: 12 }],
  displayRows: overrides.displayRows ?? [{ token: 'alpha', frequency: 12 }],
  filteredOutCount: overrides.filteredOutCount ?? 0,
  appliedDisplayLimit: overrides.appliedDisplayLimit ?? 30,
  maxFrequency: overrides.maxFrequency ?? 12,
  totalTokens:
    overrides.totalTokens ??
    (overrides.rows ?? [{ token: 'alpha', frequency: 12 }]).reduce(
      (total, row) => total + row.frequency,
      0,
    ),
});

const baseSingleSectionProps = {
  getColorForNode: () => '#3b82f6',
  onTokenClick: vi.fn(),
  onTokenRightClick: vi.fn(),
  onDownloadWordCloud: vi.fn(),
  onDownloadFrequencyCsv: vi.fn(),
  registerWordCloudRef: vi.fn(),
  view: 'cloud' as const,
};

const buildStatistic = (
  overrides: Partial<TokenFrequencyStatisticsEntry> = {},
): TokenFrequencyStatisticsEntry => ({
  token: overrides.token ?? 'alpha',
  freq_reference: overrides.freq_reference ?? 18,
  percent_reference: overrides.percent_reference ?? 0.6,
  freq_study: overrides.freq_study ?? 12,
  percent_study: overrides.percent_study ?? 0.4,
  log_likelihood_llv: overrides.log_likelihood_llv ?? 3.1,
  percent_diff: overrides.percent_diff ?? 0.2,
  expected_reference: overrides.expected_reference ?? 15,
  expected_study: overrides.expected_study ?? 15,
  reference_total: overrides.reference_total ?? 30,
  study_total: overrides.study_total ?? 30,
  bayes_factor_bic: overrides.bayes_factor_bic ?? 1.4,
  effect_size_ell: overrides.effect_size_ell ?? 0.8,
  relative_risk: overrides.relative_risk ?? 1.2,
  log_ratio: overrides.log_ratio ?? 0.3,
  odds_ratio: overrides.odds_ratio ?? 1.1,
  significance: overrides.significance ?? '**',
});

const baseUnifiedSectionProps = {
  normalizedNodeResults: [buildNodeResult()],
  nodeDisplayResults: [buildNodeResult()],
  lastCompareNodeIds: [] as string[],
  statistics: [] as TokenFrequencyStatisticsEntry[],
  appliedStopSet: new Set<string>(),
  effectiveTokenLimit: 25,
  defaultTokenLimit: 25,
  computeDisplayName: (nodeId: string) => nodeId,
  getColorForNode: () => '#3b82f6',
  onDownloadWordCloud: vi.fn(),
  onTokenClick: vi.fn(),
  onTokenRightClick: vi.fn(),
  registerWordCloudRef: vi.fn(),
  onDownloadFrequencyCsv: vi.fn(),
  view: 'cloud' as const,
  tokenFilter: '',
};

/** Supplies the layout boundary that JSDOM omits so TanStack Virtual can determine a visible range. */
const mockVirtualListViewport = () => {
  const offsetHeight = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);
  const offsetWidth = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);

  return () => {
    offsetHeight.mockRestore();
    offsetWidth.mockRestore();
  };
};

describe('Token frequency result layouts', () => {
  it('renders all configured tokens instead of truncating after thirty', () => {
    const displayRows = Array.from({ length: 50 }, (_, index) => ({
      token: `token-${String(index + 1)}`,
      frequency: 50 - index,
    }));

    render(
      <TokenFrequencySingleTokenSection
        {...baseSingleSectionProps}
        nodeDisplayResults={[
          buildNodeResult({
            displayRows,
            filteredRows: displayRows,
            rows: displayRows,
          }),
        ]}
      />,
    );

    expect(screen.getAllByText('token-1').length).toBeGreaterThan(0);
    expect(screen.getAllByText('token-50').length).toBeGreaterThan(0);
  });

  it('does not mount list rows while the cloud view is active', () => {
    const displayRows = Array.from({ length: 50 }, (_, index) => ({
      token: `token-${String(index + 1)}`,
      frequency: 50 - index,
    }));

    render(
      <TokenFrequencySingleTokenSection
        {...baseSingleSectionProps}
        nodeDisplayResults={[
          buildNodeResult({
            displayRows,
            filteredRows: displayRows,
            rows: displayRows,
          }),
        ]}
      />,
    );

    expect(
      screen.queryAllByTitle('Click to open in Concordance. Right-click to add to stop words.'),
    ).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Download word cloud' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download frequencies' })).not.toBeInTheDocument();
  });

  it('keeps full-vocabulary list DOM bounded to the visible window', async () => {
    const restoreViewport = mockVirtualListViewport();
    const fullVocabulary = Array.from({ length: 5_068 }, (_, index) => ({
      token: `token-${String(index + 1)}`,
      frequency: 5_068 - index,
    }));
    const cloudRows = fullVocabulary.slice(0, 25);

    try {
      render(
        <TokenFrequencySingleTokenSection
          {...baseSingleSectionProps}
          view="list"
          listLimit={5_068}
          nodeDisplayResults={[
            buildNodeResult({
              nodeId: 'node-a',
              displayName: 'Data Block A',
              rows: fullVocabulary,
              filteredRows: fullVocabulary,
              displayRows: cloudRows,
            }),
            buildNodeResult({
              nodeId: 'node-b',
              displayName: 'Data Block B',
              rows: fullVocabulary,
              filteredRows: fullVocabulary,
              displayRows: cloudRows,
            }),
          ]}
        />,
      );

      const mountedTokenRows = await screen.findAllByTitle(
        'Click to open in Concordance. Right-click to add to stop words.',
      );
      expect(mountedTokenRows.length).toBeGreaterThan(0);
      expect(mountedTokenRows.length).toBeLessThan(100);
      expect(screen.queryByText('token-5068')).not.toBeInTheDocument();
    } finally {
      restoreViewport();
    }
  });

  it('scrolls to the final token and keeps paired full-vocabulary lists aligned', async () => {
    const restoreViewport = mockVirtualListViewport();
    const fullVocabulary = Array.from({ length: 5_068 }, (_, index) => ({
      token: `token-${String(index + 1)}`,
      frequency: 5_068 - index,
    }));

    try {
      render(
        <TokenFrequencySingleTokenSection
          {...baseSingleSectionProps}
          view="list"
          listLimit={5_068}
          nodeDisplayResults={[
            buildNodeResult({
              nodeId: 'node-a',
              displayName: 'Data Block A',
              rows: fullVocabulary,
              filteredRows: fullVocabulary,
              displayRows: fullVocabulary.slice(0, 25),
            }),
            buildNodeResult({
              nodeId: 'node-b',
              displayName: 'Data Block B',
              rows: fullVocabulary,
              filteredRows: fullVocabulary,
              displayRows: fullVocabulary.slice(0, 25),
            }),
          ]}
        />,
      );

      const lists = screen.getAllByRole('list');
      const bottomOffset = 5_068 * 40 - 400;
      lists[0].scrollTop = bottomOffset;
      fireEvent.scroll(lists[0]);

      await waitFor(() => {
        expect(screen.getAllByText('token-5068').length).toBeGreaterThan(0);
      });
      expect(lists[1].scrollTop).toBe(bottomOffset);
    } finally {
      restoreViewport();
    }
  });

  it('preserves actions and full CSV exports on virtualized rows', async () => {
    const restoreViewport = mockVirtualListViewport();
    const user = userEvent.setup();
    const onTokenClick = vi.fn();
    const onTokenRightClick = vi.fn();
    const onDownloadFrequencyCsv = vi.fn();
    const fullVocabulary = Array.from({ length: 100 }, (_, index) => ({
      token: `token-${String(index + 1)}`,
      frequency: 100 - index,
    }));

    try {
      render(
        <TokenFrequencySingleTokenSection
          {...baseSingleSectionProps}
          view="list"
          listLimit={100}
          nodeDisplayResults={[
            buildNodeResult({
              rows: fullVocabulary,
              filteredRows: fullVocabulary,
              displayRows: fullVocabulary.slice(0, 25),
            }),
          ]}
          onTokenClick={onTokenClick}
          onTokenRightClick={onTokenRightClick}
          onDownloadFrequencyCsv={onDownloadFrequencyCsv}
        />,
      );

      const firstToken = await screen.findByText('token-1');
      await user.click(firstToken);
      fireEvent.contextMenu(firstToken);
      await user.click(screen.getByRole('button', { name: 'Download frequencies' }));

      expect(onTokenClick).toHaveBeenCalledWith('token-1');
      expect(onTokenRightClick).toHaveBeenCalledWith('token-1');
      const vocabularyTotal = fullVocabulary.reduce((total, row) => total + row.frequency, 0);
      expect(onDownloadFrequencyCsv).toHaveBeenCalledWith(
        'Node 1',
        fullVocabulary.map((row) => ({
          ...row,
          per_million: Math.round((row.frequency / vocabularyTotal) * 1_000_000),
        })),
      );
    } finally {
      restoreViewport();
    }
  });

  it('preserves cloud downloads and SVG ref registration across view toggles', async () => {
    const user = userEvent.setup();
    const onDownloadWordCloud = vi.fn();
    const registerWordCloudRef = vi.fn();
    const nodeDisplayResults = [buildNodeResult()];
    const { rerender } = render(
      <TokenFrequencySingleTokenSection
        {...baseSingleSectionProps}
        nodeDisplayResults={nodeDisplayResults}
        onDownloadWordCloud={onDownloadWordCloud}
        registerWordCloudRef={registerWordCloudRef}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Download word cloud' }));
    expect(onDownloadWordCloud).toHaveBeenCalledWith('node-1', 'Node 1');
    expect(registerWordCloudRef).toHaveBeenCalledWith('node-1', expect.any(SVGSVGElement));

    rerender(
      <TokenFrequencySingleTokenSection
        {...baseSingleSectionProps}
        view="list"
        nodeDisplayResults={nodeDisplayResults}
        onDownloadWordCloud={onDownloadWordCloud}
        registerWordCloudRef={registerWordCloudRef}
      />,
    );

    expect(registerWordCloudRef).toHaveBeenCalledWith('node-1', null);
    expect(screen.queryByRole('button', { name: 'Download word cloud' })).not.toBeInTheDocument();
  });

  it('keeps original ranks and resets scrolling when the list filter changes', async () => {
    const restoreViewport = mockVirtualListViewport();
    const fullVocabulary = Array.from({ length: 100 }, (_, index) => ({
      token: `token-${String(index + 1)}`,
      frequency: 100 - index,
    }));
    const nodeDisplayResults = [
      buildNodeResult({
        rows: fullVocabulary,
        filteredRows: fullVocabulary,
        displayRows: fullVocabulary.slice(0, 25),
      }),
    ];

    try {
      const { rerender } = render(
        <TokenFrequencySingleTokenSection
          {...baseSingleSectionProps}
          view="list"
          listLimit={100}
          nodeDisplayResults={nodeDisplayResults}
        />,
      );
      const list = screen.getByRole('list');
      list.scrollTop = 660;
      fireEvent.scroll(list);

      rerender(
        <TokenFrequencySingleTokenSection
          {...baseSingleSectionProps}
          view="list"
          listLimit={100}
          tokenFilter="token-50"
          nodeDisplayResults={nodeDisplayResults}
        />,
      );

      await waitFor(() => {
        expect(list.scrollTop).toBe(0);
        expect(screen.getByText('token-50')).toBeInTheDocument();
      });
      expect(screen.getByText('50.')).toBeInTheDocument();
    } finally {
      restoreViewport();
    }
  });

  it('retains the shared list offset across Cloud and List toggles', async () => {
    const restoreViewport = mockVirtualListViewport();
    const fullVocabulary = Array.from({ length: 100 }, (_, index) => ({
      token: `token-${String(index + 1)}`,
      frequency: 100 - index,
    }));
    const nodeDisplayResults = [
      buildNodeResult({
        rows: fullVocabulary,
        filteredRows: fullVocabulary,
        displayRows: fullVocabulary.slice(0, 25),
      }),
    ];

    try {
      const { rerender } = render(
        <TokenFrequencySingleTokenSection
          {...baseSingleSectionProps}
          view="list"
          listLimit={100}
          nodeDisplayResults={nodeDisplayResults}
        />,
      );
      const list = screen.getByRole('list');
      list.scrollTop = 660;
      fireEvent.scroll(list);

      rerender(
        <TokenFrequencySingleTokenSection
          {...baseSingleSectionProps}
          view="cloud"
          listLimit={100}
          nodeDisplayResults={nodeDisplayResults}
        />,
      );
      expect(screen.queryByRole('list')).not.toBeInTheDocument();

      rerender(
        <TokenFrequencySingleTokenSection
          {...baseSingleSectionProps}
          view="list"
          listLimit={100}
          nodeDisplayResults={nodeDisplayResults}
        />,
      );

      await waitFor(() => {
        expect(screen.getByRole('list').scrollTop).toBe(660);
      });
    } finally {
      restoreViewport();
    }
  });

  it('shows the unified card only when two node results are available', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<TokenFrequencyUnifiedTokenSection {...baseUnifiedSectionProps} />);

    expect(screen.queryByText('Juxtorpus')).not.toBeInTheDocument();

    const nodeA = buildNodeResult({ nodeId: 'node-a', displayName: 'Reference Data Block' });
    const nodeB = buildNodeResult({ nodeId: 'node-b', displayName: 'Study Data Block' });
    const statistics = [buildStatistic()];

    rerender(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[nodeA, nodeB]}
        nodeDisplayResults={[nodeA, nodeB]}
        lastCompareNodeIds={['node-a', 'node-b']}
        statistics={statistics}
        computeDisplayName={(nodeId) =>
          nodeId === 'node-a' ? 'Reference Data Block' : 'Study Data Block'
        }
        getColorForNode={(_nodeId, index) => (index === 0 ? '#2563eb' : '#dc2626')}
      />,
    );

    expect(screen.getByText('Juxtorpus')).toBeInTheDocument();
    // The scale names both Data Blocks on screen, not only on hover (issue 281).
    const colorScale = within(screen.getByLabelText('Reference to Study colour scale'));
    expect(colorScale.getByText('Reference: Reference Data Block')).toBeInTheDocument();
    expect(colorScale.getByText('Study: Study Data Block')).toBeInTheDocument();

    const referenceTrigger = colorScale.getByLabelText('Reference: Reference Data Block');
    const studyTrigger = colorScale.getByLabelText('Study: Study Data Block');

    expect(referenceTrigger).toHaveTextContent('Reference: Reference Data Block');
    expect(studyTrigger).toHaveTextContent('Study: Study Data Block');

    await user.hover(referenceTrigger);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Reference Data Block');
  });

  it('mounts only the active Juxtorpus or statistics surface', () => {
    const nodeA = buildNodeResult({ nodeId: 'node-a', displayName: 'Reference Data Block' });
    const nodeB = buildNodeResult({ nodeId: 'node-b', displayName: 'Study Data Block' });
    const comparativeProps = {
      ...baseUnifiedSectionProps,
      normalizedNodeResults: [nodeA, nodeB],
      nodeDisplayResults: [nodeA, nodeB],
      lastCompareNodeIds: ['node-a', 'node-b'],
      statistics: [buildStatistic()],
    };
    const { rerender } = render(
      <TokenFrequencyUnifiedTokenSection {...comparativeProps} view="list" />,
    );

    expect(screen.getByRole('region', { name: 'Keyword Analysis statistics' })).toBeInTheDocument();
    expect(screen.queryByText('Juxtorpus')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mock-wordcloud')).not.toBeInTheDocument();

    rerender(<TokenFrequencyUnifiedTokenSection {...comparativeProps} view="cloud" />);

    expect(screen.getByText('Juxtorpus')).toBeInTheDocument();
    expect(screen.getByTestId('mock-wordcloud')).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Keyword Analysis statistics' }),
    ).not.toBeInTheDocument();
  });

  it('shows the Study Data Block name from the combined Study legend trigger', async () => {
    const user = userEvent.setup();
    const nodeA = buildNodeResult({ nodeId: 'node-a', displayName: 'Reference Data Block' });
    const nodeB = buildNodeResult({ nodeId: 'node-b', displayName: 'Study Data Block' });

    render(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[nodeA, nodeB]}
        nodeDisplayResults={[nodeA, nodeB]}
        lastCompareNodeIds={['node-a', 'node-b']}
        statistics={[buildStatistic()]}
      />,
    );

    const colorScale = within(screen.getByLabelText('Reference to Study colour scale'));
    const studyTrigger = colorScale.getByLabelText('Study: Study Data Block');

    expect(studyTrigger).toHaveTextContent('Study');
    await user.hover(studyTrigger);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Study Data Block');
  });

  it('keeps comparison roles tied to result identity when panel order is reversed', () => {
    const reference = buildNodeResult({
      nodeId: 'reference-node',
      displayName: 'Reference Data Block',
    });
    const study = buildNodeResult({ nodeId: 'study-node', displayName: 'Study Data Block' });

    render(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[study, reference]}
        nodeDisplayResults={[study, reference]}
        lastCompareNodeIds={['reference-node', 'study-node']}
        statistics={[buildStatistic()]}
      />,
    );

    const colorScale = within(screen.getByLabelText('Reference to Study colour scale'));
    expect(colorScale.getByLabelText('Reference: Reference Data Block')).toBeInTheDocument();
    expect(colorScale.getByLabelText('Study: Study Data Block')).toBeInTheDocument();
  });

  it('keeps the compact corpus legend in the statistics card without duplicating the filter', async () => {
    const user = userEvent.setup();
    const nodeA = buildNodeResult({ nodeId: 'node-a', displayName: 'Reference Data Block' });
    const nodeB = buildNodeResult({ nodeId: 'node-b', displayName: 'Study Data Block' });

    render(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[nodeA, nodeB]}
        nodeDisplayResults={[nodeA, nodeB]}
        lastCompareNodeIds={['node-a', 'node-b']}
        statistics={[buildStatistic()]}
        computeDisplayName={(nodeId) =>
          nodeId === 'node-a' ? 'Reference Data Block' : 'Study Data Block'
        }
        view="list"
      />,
    );

    const statisticsCard = screen.getByRole('region', {
      name: 'Keyword Analysis statistics',
    });

    expect(within(statisticsCard).queryByText('Filter tokens')).not.toBeInTheDocument();
    expect(
      within(statisticsCard).getByLabelText('Reference: Reference Data Block'),
    ).toBeInTheDocument();
    expect(within(statisticsCard).getByLabelText('Study: Study Data Block')).toBeInTheDocument();
    expect(within(statisticsCard).queryByText(/Reference corpus:/)).toBeNull();

    await user.hover(within(statisticsCard).getByLabelText('Reference: Reference Data Block'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Reference Data Block');

    expect(within(statisticsCard).getByLabelText('Study: Study Data Block')).toBeInTheDocument();
  });

  it('filters the full vocabulary before list and cloud limits and exports every match', async () => {
    const restoreViewport = mockVirtualListViewport();
    const user = userEvent.setup();
    const onDownloadFrequencyCsv = vi.fn();
    const rows = [
      { token: 'first', frequency: 50 },
      { token: 'second', frequency: 40 },
      { token: 'target-tail', frequency: 30 },
      { token: 'target-last', frequency: 20 },
    ];
    const result = buildNodeResult({
      rows,
      filteredRows: rows,
      displayRows: rows.slice(0, 2),
      appliedDisplayLimit: 2,
    });

    try {
      const { rerender } = render(
        <TokenFrequencySingleTokenSection
          {...baseSingleSectionProps}
          nodeDisplayResults={[result]}
          view="list"
          tokenFilter="target*"
          listLimit={1}
          onDownloadFrequencyCsv={onDownloadFrequencyCsv}
        />,
      );

      expect(await screen.findByRole('button', { name: 'target-tail' })).toBeInTheDocument();
      expect(screen.getByText('3.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'target-last' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Download frequencies' }));
      // Per million uses the whole block (140 tokens), not just the matches (issue 172).
      expect(onDownloadFrequencyCsv).toHaveBeenCalledWith('Node 1', [
        { ...rows[2], per_million: Math.round((30 / 140) * 1_000_000) },
        { ...rows[3], per_million: Math.round((20 / 140) * 1_000_000) },
      ]);

      rerender(
        <TokenFrequencySingleTokenSection
          {...baseSingleSectionProps}
          nodeDisplayResults={[result]}
          tokenFilter="target*"
        />,
      );

      expect(screen.getByLabelText('target-tail: 30, target-last: 20')).toBeInTheDocument();
      expect(screen.queryByLabelText(/first: 50/)).not.toBeInTheDocument();
    } finally {
      restoreViewport();
    }
  });

  it('exports filtered Keyword Analysis rows in the order the table shows (issue 275)', async () => {
    const user = userEvent.setup();
    const onDownloadFrequencyCsv = vi.fn();
    const nodeA = buildNodeResult({ nodeId: 'node-a', displayName: 'Reference Data Block' });
    const nodeB = buildNodeResult({ nodeId: 'node-b', displayName: 'Study Data Block' });
    render(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[nodeA, nodeB]}
        nodeDisplayResults={[nodeA, nodeB]}
        lastCompareNodeIds={['node-a', 'node-b']}
        statistics={[
          buildStatistic({ token: 'keep-low', log_likelihood_llv: 1 }),
          buildStatistic({ token: 'drop-top', log_likelihood_llv: 9 }),
          buildStatistic({ token: 'keep-high', log_likelihood_llv: 5 }),
        ]}
        tokenFilter="keep*"
        onDownloadFrequencyCsv={onDownloadFrequencyCsv}
        view="list"
      />,
    );

    const statisticsCard = screen.getByRole('region', { name: 'Keyword Analysis statistics' });
    await user.click(within(statisticsCard).getByRole('button', { name: 'Download frequencies' }));

    // The table sorts by log-likelihood, highest first, after filtering.
    const exported = onDownloadFrequencyCsv.mock.calls.at(-1)?.[1] as { token: string }[];
    expect(exported.map((row) => row.token)).toEqual(['keep-high', 'keep-low']);
  });

  it('keeps N/A statistics last whichever way a column is sorted (issue 317)', async () => {
    const user = userEvent.setup();
    const onDownloadFrequencyCsv = vi.fn();
    const nodeA = buildNodeResult({ nodeId: 'node-a', displayName: 'Reference Data Block' });
    const nodeB = buildNodeResult({ nodeId: 'node-b', displayName: 'Study Data Block' });
    render(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[nodeA, nodeB]}
        nodeDisplayResults={[nodeA, nodeB]}
        lastCompareNodeIds={['node-a', 'node-b']}
        statistics={[
          buildStatistic({ token: 'study-only', freq_reference: 0, percent_reference: 0 }),
          buildStatistic({ token: 'low', percent_diff: -10 }),
          buildStatistic({ token: 'high', percent_diff: 40 }),
        ]}
        onDownloadFrequencyCsv={onDownloadFrequencyCsv}
        view="list"
      />,
    );

    const statisticsCard = within(
      screen.getByRole('region', { name: 'Keyword Analysis statistics' }),
    );
    const exportedTokens = async () => {
      await user.click(statisticsCard.getByRole('button', { name: 'Download frequencies' }));
      const rows = onDownloadFrequencyCsv.mock.calls.at(-1)?.[1] as { token: string }[];
      return rows.map((row) => row.token);
    };
    const percentDiffHeader = statisticsCard.getByRole('button', { name: /%DIFF/ });

    await user.click(percentDiffHeader);
    const first = await exportedTokens();
    await user.click(percentDiffHeader);
    const second = await exportedTokens();

    expect([first, second]).toEqual(
      expect.arrayContaining([
        ['low', 'high', 'study-only'],
        ['high', 'low', 'study-only'],
      ]),
    );
  });

  it('sorts Overuse by strength, the most overused in Study first (issue 454)', async () => {
    const user = userEvent.setup();
    const onDownloadFrequencyCsv = vi.fn();
    const nodeA = buildNodeResult({ nodeId: 'node-a', displayName: 'Reference Data Block' });
    const nodeB = buildNodeResult({ nodeId: 'node-b', displayName: 'Study Data Block' });
    const study = { percent_study: 0.6, percent_reference: 0.4 };
    const reference = { percent_study: 0.4, percent_reference: 0.6 };
    render(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[nodeA, nodeB]}
        nodeDisplayResults={[nodeA, nodeB]}
        lastCompareNodeIds={['node-a', 'node-b']}
        // In the result's own order, which is alphabetical.
        statistics={[
          buildStatistic({ token: 'a-study-weak', log_likelihood_llv: 2, ...study }),
          buildStatistic({ token: 'b-reference-strong', log_likelihood_llv: 30, ...reference }),
          buildStatistic({ token: 'c-study-strong', log_likelihood_llv: 20, ...study }),
          buildStatistic({ token: 'd-reference-weak', log_likelihood_llv: 4, ...reference }),
        ]}
        onDownloadFrequencyCsv={onDownloadFrequencyCsv}
        view="list"
      />,
    );

    const statisticsCard = within(
      screen.getByRole('region', { name: 'Keyword Analysis statistics' }),
    );
    const exportedTokens = async () => {
      await user.click(statisticsCard.getByRole('button', { name: 'Download frequencies' }));
      const rows = onDownloadFrequencyCsv.mock.calls.at(-1)?.[1] as { token: string }[];
      return rows.map((row) => row.token);
    };
    const overuseHeader = statisticsCard.getByRole('button', { name: /^Overuse/ });

    await user.click(overuseHeader);
    expect(await exportedTokens()).toEqual([
      'c-study-strong',
      'a-study-weak',
      'd-reference-weak',
      'b-reference-strong',
    ]);
    await user.click(overuseHeader);
    expect(await exportedTokens()).toEqual([
      'b-reference-strong',
      'd-reference-weak',
      'a-study-weak',
      'c-study-strong',
    ]);
  });

  it('filters the Juxtorpus cloud and Keyword Analysis CSV from one shared value', async () => {
    const user = userEvent.setup();
    const onDownloadFrequencyCsv = vi.fn();
    const nodeA = buildNodeResult({ nodeId: 'node-a', displayName: 'Reference Data Block' });
    const nodeB = buildNodeResult({ nodeId: 'node-b', displayName: 'Study Data Block' });
    const statistics = [
      buildStatistic({ token: 'keep-token', freq_reference: 20, freq_study: 12 }),
      buildStatistic({ token: 'drop-token', freq_reference: 18, freq_study: 14 }),
    ];

    const { rerender } = render(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[nodeA, nodeB]}
        nodeDisplayResults={[nodeA, nodeB]}
        lastCompareNodeIds={['node-a', 'node-b']}
        statistics={statistics}
        tokenFilter="keep*"
        getColorForNode={(nodeId) => (nodeId === 'node-a' ? '#ff0000' : '#0000ff')}
        onDownloadFrequencyCsv={onDownloadFrequencyCsv}
      />,
    );

    const cloud = screen.getByTestId('mock-wordcloud');
    expect(within(cloud).getByText('keep-token')).toHaveAttribute('fill', '#990066');
    expect(within(cloud).queryByText('drop-token')).not.toBeInTheDocument();

    rerender(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[nodeA, nodeB]}
        nodeDisplayResults={[nodeA, nodeB]}
        lastCompareNodeIds={['node-a', 'node-b']}
        statistics={statistics}
        tokenFilter="keep*"
        onDownloadFrequencyCsv={onDownloadFrequencyCsv}
        view="list"
      />,
    );

    const statisticsCard = screen.getByRole('region', { name: 'Keyword Analysis statistics' });
    expect(within(statisticsCard).getByText('1 match of 2')).toBeInTheDocument();
    expect(within(statisticsCard).getByText('keep-token')).toBeInTheDocument();
    expect(within(statisticsCard).queryByText('drop-token')).not.toBeInTheDocument();

    await user.click(within(statisticsCard).getByRole('button', { name: 'Download frequencies' }));
    expect(onDownloadFrequencyCsv).toHaveBeenCalledWith(
      'token-keyness',
      expect.arrayContaining([expect.objectContaining({ token: 'keep-token' })]),
    );
    expect(onDownloadFrequencyCsv.mock.calls.at(-1)?.[1]).toHaveLength(1);

    rerender(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[nodeA, nodeB]}
        nodeDisplayResults={[nodeA, nodeB]}
        lastCompareNodeIds={['node-a', 'node-b']}
        statistics={statistics}
        tokenFilter="missing*"
      />,
    );
    expect(screen.queryByTestId('mock-wordcloud')).not.toBeInTheDocument();
    expect(screen.getByText('No tokens match the active filter.')).toBeInTheDocument();

    rerender(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[nodeA, nodeB]}
        nodeDisplayResults={[nodeA, nodeB]}
        lastCompareNodeIds={['node-a', 'node-b']}
        statistics={statistics}
        tokenFilter="missing*"
        view="list"
      />,
    );
    expect(screen.getByText('0 matches of 2')).toBeInTheDocument();
    expect(screen.queryByText('keep-token')).not.toBeInTheDocument();
    expect(screen.queryByText('drop-token')).not.toBeInTheDocument();
  });

  it.each([
    ['Token', 'The word (token) being compared.'],
    ['OR', 'OR: how many times the token occurs in the Reference corpus.'],
    ['%R', "%R: the token's share of all tokens in the Reference corpus."],
    ['OS', 'OS: how many times the token occurs in the Study corpus.'],
    ['%S', "%S: the token's share of all tokens in the Study corpus."],
    ['LL', 'LL (log-likelihood): how sure we can be that the difference is real.'],
    ['Overuse', 'Overuse: which corpus uses the token more, for its size: Study or Reference.'],
    ['Signed LL', 'Signed LL: LL with a sign'],
    ['%DIFF', '%DIFF: how much more (or less) frequent the token is in Study than in Reference'],
    ['Bayes', 'Bayes (Bayes factor, BIC): how strong the evidence for a difference is.'],
    ['ELL', 'ELL (effect size for log-likelihood): how big the difference is'],
    ['RRisk', 'RRisk (relative risk): Study relative frequency divided by Reference.'],
    ['LogRatio', 'LogRatio: RRisk on a log2 scale.'],
    ['OddsRatio', 'OddsRatio: the odds of the token in Study divided by its odds in Reference.'],
    ['Significance', 'Significance, from LL: **** p < 0.0001'],
  ])('immediately explains the %s statistics header', async (header, explanation) => {
    const user = userEvent.setup();
    const nodeA = buildNodeResult({ nodeId: 'node-a', displayName: 'Reference Data Block' });
    const nodeB = buildNodeResult({ nodeId: 'node-b', displayName: 'Study Data Block' });

    render(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[nodeA, nodeB]}
        nodeDisplayResults={[nodeA, nodeB]}
        lastCompareNodeIds={['node-a', 'node-b']}
        statistics={[buildStatistic()]}
        view="list"
      />,
    );

    const statisticsCard = screen.getByRole('region', {
      name: 'Keyword Analysis statistics',
    });
    await user.hover(within(statisticsCard).getByRole('button', { name: header }));

    expect(screen.getByRole('tooltip')).toHaveTextContent(explanation);
  });

  it('shows %DIFF as a percentage and N/A without Reference hits (issue 197)', () => {
    const nodeA = buildNodeResult({ nodeId: 'node-a', displayName: 'Reference Data Block' });
    const nodeB = buildNodeResult({ nodeId: 'node-b', displayName: 'Study Data Block' });

    render(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[nodeA, nodeB]}
        nodeDisplayResults={[nodeA, nodeB]}
        lastCompareNodeIds={['node-a', 'node-b']}
        statistics={[
          buildStatistic({ token: 'shared-token', percent_diff: -32.399 }),
          buildStatistic({
            token: 'study-only-token',
            freq_reference: 0,
            percent_reference: 0,
            percent_diff: 2.8197e16,
          }),
        ]}
        getColorForNode={() => '#2563eb'}
        view="list"
      />,
    );

    const statisticsCard = within(
      screen.getByRole('region', { name: 'Keyword Analysis statistics' }),
    );
    expect(
      within(statisticsCard.getByRole('row', { name: /shared-token/ })).getByText('-32.40%'),
    ).toBeInTheDocument();
    const studyOnly = within(statisticsCard.getByRole('row', { name: /study-only-token/ }));
    expect(studyOnly.getAllByText('N/A').length).toBeGreaterThan(0);
    expect(studyOnly.queryByText(/2819/)).not.toBeInTheDocument();
  });

  it('labels frequency direction by relative frequency, not raw counts (issue 168)', () => {
    const nodeA = buildNodeResult({ nodeId: 'node-a', displayName: 'Reference Data Block' });
    const nodeB = buildNodeResult({ nodeId: 'node-b', displayName: 'Study Data Block' });

    render(
      <TokenFrequencyUnifiedTokenSection
        {...baseUnifiedSectionProps}
        normalizedNodeResults={[nodeA, nodeB]}
        nodeDisplayResults={[nodeA, nodeB]}
        lastCompareNodeIds={['node-a', 'node-b']}
        statistics={[
          buildStatistic({
            token: 'reference-token',
            freq_reference: '59',
            percent_reference: '5.9',
            freq_study: '8',
            percent_study: '0.8',
          }),
          // More raw hits in the larger Reference block, but relatively more
          // frequent in Study.
          buildStatistic({
            token: 'study-token',
            freq_reference: '80',
            percent_reference: '0.8',
            freq_study: '59',
            percent_study: '5.9',
          }),
        ]}
        getColorForNode={(_nodeId, index) => (index === 0 ? '#2563eb' : '#dc2626')}
        view="list"
      />,
    );

    const statisticsCard = within(
      screen.getByRole('region', {
        name: 'Keyword Analysis statistics',
      }),
    );
    const referenceBadge = within(
      statisticsCard.getByRole('row', { name: /reference-token/ }),
    ).getByText('Reference');
    const studyBadge = within(statisticsCard.getByRole('row', { name: /study-token/ })).getByText(
      'Study',
    );

    expect(referenceBadge).toHaveStyle({ backgroundColor: '#2563eb' });
    expect(studyBadge).toHaveStyle({ backgroundColor: '#dc2626' });
  });
  describe('Juxtorpus minimum uses (issue 565)', () => {
    const nodeA = buildNodeResult({ nodeId: 'node-a', displayName: 'Letters' });
    const nodeB = buildNodeResult({ nodeId: 'node-b', displayName: 'Speeches' });
    /**
     * No word reaches the old limit of 11 uses. 30 words are used 4 times,
     * mostly in Reference; 30 mostly in Study; 100 once in Reference.
     */
    const pairStatistics = (referenceTotal: number, studyTotal: number) => [
      ...Array.from({ length: 30 }, (_, i) =>
        buildStatistic({
          token: `ref${String(i)}`,
          freq_reference: 4,
          freq_study: 1,
          log_ratio: -(i + 1) / 10,
          reference_total: referenceTotal,
          study_total: studyTotal,
        }),
      ),
      ...Array.from({ length: 30 }, (_, i) =>
        buildStatistic({
          token: `study${String(i)}`,
          freq_reference: 1,
          freq_study: 4,
          log_ratio: (i + 1) / 10,
          reference_total: referenceTotal,
          study_total: studyTotal,
        }),
      ),
      ...Array.from({ length: 100 }, (_, i) =>
        buildStatistic({
          token: `once${String(i)}`,
          freq_reference: 1,
          freq_study: 0,
          log_ratio: -1,
          reference_total: referenceTotal,
          study_total: studyTotal,
        }),
      ),
    ];
    const comparativeProps = {
      ...baseUnifiedSectionProps,
      normalizedNodeResults: [nodeA, nodeB],
      nodeDisplayResults: [nodeA, nodeB],
      lastCompareNodeIds: ['node-a', 'node-b'],
      getColorForNode: (_nodeId: string, index?: number) => (index === 0 ? '#7c3aed' : '#92400e'),
      statistics: pairStatistics(10_000, 10_000),
      // A 20-word cloud: ten words at each end.
      effectiveTokenLimit: 10,
    };

    it('places a small pair’s words automatically and says what each end needs', async () => {
      const user = userEvent.setup();
      render(<TokenFrequencyUnifiedTokenSection {...comparativeProps} />);

      expect(screen.getByRole('group', { name: 'Show words used at least' })).toBeInTheDocument();
      // Each box is labelled with its Data Block's name, in its colour.
      expect(screen.getByTitle('Letters')).toHaveStyle({ color: '#7c3aed' });
      expect(screen.getByTitle('Speeches')).toHaveStyle({ color: '#92400e' });
      const reference = screen.getByLabelText('times in Letters');
      expect(reference).toHaveValue(null);
      expect(reference).toHaveAttribute('placeholder', '4');
      expect(screen.getByLabelText('times in Speeches')).toHaveAttribute('placeholder', '4');
      expect(reference).toHaveAccessibleDescription(
        'Words used relatively more in Letters show only if used at least 4 times in it (400 per million words). 30 of the 130 such words reach this. Chosen automatically for the sizes of the two Data Blocks.',
      );
      expect(screen.getByLabelText('times in Speeches')).toHaveAccessibleDescription(
        /^Words used relatively more in Speeches show only if used at least 4 times/,
      );
      await user.hover(reference);
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'Words used relatively more in Letters show only if used at least 4 times in it',
      );
      const cloud = screen.getByTestId('mock-wordcloud');
      expect(within(cloud).getAllByText(/^ref/)).toHaveLength(10);
      expect(within(cloud).getAllByText(/^study/)).toHaveLength(10);
      expect(within(cloud).queryByText(/^once/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Automatic' })).not.toBeInTheDocument();
    });

    it('orders the boxes like the Data Block cards above', async () => {
      const user = userEvent.setup();
      const onDownloadWordCloud = vi.fn();
      render(
        <TokenFrequencyUnifiedTokenSection
          {...comparativeProps}
          nodeDisplayResults={[nodeB, nodeA]}
          onDownloadWordCloud={onDownloadWordCloud}
        />,
      );

      const group = screen.getByRole('group', { name: 'Show words used at least' });
      expect(
        within(group)
          .getAllByRole('spinbutton')
          .map((box) => box.id),
      ).toEqual(['juxtorpus-min-uses-study', 'juxtorpus-min-uses-reference']);
      expect(
        within(group)
          .getAllByTitle(/^(Letters|Speeches)$/)
          .map((name) => name.textContent),
      ).toEqual(['Speeches', 'Letters']);
      await user.click(screen.getByRole('button', { name: 'Download word cloud' }));
      expect(onDownloadWordCloud.mock.calls.at(-1)?.[2]?.header).toContainEqual({
        label: 'Show words used at least',
        value: '4 times in Speeches (automatic), 4 times in Letters (automatic)',
      });
    });

    it('suggests checking low minimums and outlines their boxes', () => {
      render(<TokenFrequencyUnifiedTokenSection {...comparativeProps} />);

      const card = screen.getByRole('status');
      expect(card).toHaveTextContent('Few uses can be chance.');
      expect(card).toHaveTextContent('Words at both ends need only 4 uses.');
      expect(screen.getByLabelText('times in Letters')).toHaveAttribute(
        'data-nudge-target',
        'juxtorpus-min-uses-reference',
      );
    });

    it('names both sizes when one Data Block is much larger', () => {
      render(
        <TokenFrequencyUnifiedTokenSection
          {...comparativeProps}
          statistics={pairStatistics(5_000, 1_000_000)}
        />,
      );

      const card = screen.getByRole('status');
      expect(card).toHaveTextContent('The Data Blocks differ greatly in size.');
      expect(card).toHaveTextContent(
        'Speeches has 1,000,000 words, 200 times the 5,000 in Letters.',
      );
    });

    it('applies a typed minimum to its end on Enter, and Automatic goes back', async () => {
      const user = userEvent.setup();
      render(<TokenFrequencyUnifiedTokenSection {...comparativeProps} />);

      const reference = screen.getByLabelText('times in Letters');
      await user.type(reference, '1{Enter}');
      expect(reference).toHaveAccessibleDescription(
        'Words used relatively more in Letters show only if used at least once in it (100 per million words). 130 of the 130 such words reach this. Set by hand; automatic would be 4.',
      );
      expect(screen.getByLabelText('times in Speeches')).toHaveAccessibleDescription(
        /at least 4 times in it.*Chosen automatically/,
      );

      await user.clear(reference);
      await user.type(reference, '5');
      await user.tab();
      expect(
        within(screen.getByTestId('mock-wordcloud')).queryByText(/^ref/),
      ).not.toBeInTheDocument();
      await user.type(screen.getByLabelText('times in Speeches'), '5{Enter}');
      expect(screen.getByText(/No word is used often enough at either end/)).toBeInTheDocument();
      expect(screen.queryByTestId('mock-wordcloud')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Automatic' }));
      expect(reference).toHaveValue(null);
      expect(screen.getByLabelText('times in Speeches')).toHaveValue(null);
      expect(screen.getByTestId('mock-wordcloud')).toBeInTheDocument();
    });

    it('refuses a minimum that is not a whole number of 1 or more', async () => {
      const user = userEvent.setup();
      render(<TokenFrequencyUnifiedTokenSection {...comparativeProps} />);

      await user.type(screen.getByLabelText('times in Speeches'), '0{Enter}');
      expect(
        screen.getByText(
          'Enter a whole number of 1 or more, or leave the box empty for automatic.',
        ),
      ).toBeInTheDocument();
      expect(screen.getByLabelText('times in Speeches')).toHaveAccessibleDescription(
        /at least 4 times in it.*Chosen automatically/,
      );
    });

    it('names both minimums in the downloaded cloud', async () => {
      const user = userEvent.setup();
      const onDownloadWordCloud = vi.fn();
      render(
        <TokenFrequencyUnifiedTokenSection
          {...comparativeProps}
          onDownloadWordCloud={onDownloadWordCloud}
        />,
      );

      await user.click(screen.getByRole('button', { name: 'Download word cloud' }));
      expect(onDownloadWordCloud.mock.calls.at(-1)?.[2]?.header).toContainEqual({
        label: 'Show words used at least',
        value: '4 times in Letters (automatic), 4 times in Speeches (automatic)',
      });
    });
  });
});
