import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { OperationError } from '@/features/project/OperationError';
import { TopicAdjustments } from './TopicAdjustments';
import { Checkbox } from '@/components/ui/checkbox';
import * as projectApi from '@/features/project/api';
import { suggestDataBlockName, suggestDataBlockNames } from '@/features/project/automaticNames';
import * as filesApi from '@/features/project/filesApi';
import * as objectsApi from '@/features/project/objects';
import { objectDependencies } from '@/features/project/projectChanges';
import * as analysesApi from '@/features/tools/common/analysisApi';
import * as topicApi from '@/features/tools/topic-modeling/api';
import { saveGeneratedExport } from '@/lib/download';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { buildChartExport, CHART_FORMATS, type ChartExportFormat } from '../common/chartExport';
import { AnalysisNumberInput } from '../common/components/AnalysisNumberInput';
import { AnalysisProgress } from '../common/components/AnalysisProgress';
import { DownloadButton, DownloadDialog } from '../common/components/DownloadControl';
import HelpIcon from '@/components/help/HelpIcon';
import { StopwordControl } from '../common/stopwords/StopwordControl';
import {
  completeStopwordSource,
  stopwordSource as decodeStopwordSource,
} from '../common/stopwords/stopwordData';
import { useStopwords } from '../common/stopwords/useStopwords';
import { GREY, VIZ_PALETTE, interpolateVizColor } from '../common/vizPalette';
import { TopicDocuments } from './TopicDocuments';
import { TopicSizeComposition, topicGroupLabel } from './TopicSizeComposition';
import { TopicModelingFlowChart } from './TopicModelingFlowChart';
import { TopicPublishDialog } from './TopicPublishDialog';
import { TopicSelectionPanel } from './TopicSelectionPanel';
import { topicEligibility } from './topicSearch';
import { topicDownload } from './topicExport';
import { buildTopicBubbleModels } from './topicModelingGraph';
import type { TopicModelingTopic } from './topicPresentation';

export function TopicResults({
  base,
  tab,
  owner,
  summary,
  onAdjusted,
  request,
  settings,
  onSettings,
  nodes,
  active,
  editing,
  outdated,
}: {
  base: string;
  tab: analysesApi.Tab;
  owner: { analysis: string } | { tab: string; preview: string };
  summary: topicApi.TopicSummary;
  onAdjusted: (next: {
    summary: topicApi.TopicSummary;
    analysis?: topicApi.TopicAnalysisResult;
  }) => void;
  request: topicApi.TopicRequest;
  settings: Record<string, unknown>;
  onSettings: (patch: Record<string, unknown>) => void;
  nodes: projectApi.ProjectNode[];
  active: boolean;
  editing: boolean;
  outdated: boolean;
}) {
  const isSaved = 'analysis' in owner;
  const modelId = isSaved ? owner.analysis : owner.preview;
  const preference = settings.topic_projection as
    | { analysis?: string; topic_count?: number; top_n?: number }
    | undefined;
  const [count, setCount] = useState(() =>
    isSaved && preference?.analysis === modelId && typeof preference.topic_count === 'number'
      ? preference.topic_count
      : (request.requested_topic_count ?? summary.natural_topic_count),
  );
  const [sliderValue, setSliderValue] = useState<number | null>(null);
  const [topN, setTopN] = useState(() =>
    isSaved && preference?.analysis === modelId && typeof preference.top_n === 'number'
      ? Math.max(count ? 1 : 0, Math.min(count, preference.top_n))
      : Math.min(2, count),
  );
  const wordLimit =
    typeof settings.topic_word_limit === 'number'
      ? Math.min(100, Math.max(3, settings.topic_word_limit))
      : 15;
  const stopwordSource = decodeStopwordSource(settings.stopword_source);
  const stopwordsEnabled = settings.stopwords_enabled === true;
  const appliedStopwords = stopwordsEnabled ? completeStopwordSource(stopwordSource) : null;
  const selectStopwords = (selected: filesApi.StopwordSource | null) => {
    onSettings({
      stopword_source: selected,
      stopwords_enabled: selected !== null || stopwordsEnabled,
    });
    return Promise.resolve();
  };
  const stopwords = useStopwords({
    base,
    selected: stopwordSource,
    inputs: summary.sources.map((s) => s.input),
    active,
    onSelect: selectStopwords,
  });
  const colourBy = typeof settings.topic_colour_by === 'string' ? settings.topic_colour_by : null;
  const [revision, setRevision] = useState(summary.natural_projection);
  const root = isSaved
    ? ['native', base, 'analyses', modelId, 'topic-modeling']
    : ['native', base, 'analysis-preview', tab.id, modelId];
  const map = useQuery({
    queryKey: [...root, 'map', base, owner, summary.natural_projection, count, colourBy],
    queryFn: ({ signal }) =>
      topicApi.queryTopicModel(
        base,
        owner,
        { projection: 'map', topic_count: count, colour_by: colourBy },
        signal,
        summary.natural_projection,
      ),
    enabled: active,
    meta: {
      ...objectDependencies(...request.inputs.map((input) => input.source)),
      reportError: false,
    },
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
  const words = useQuery({
    queryKey: [...root, 'words', base, owner, summary.natural_projection, count, appliedStopwords],
    queryFn: ({ signal }) =>
      topicApi.queryTopicModel(
        base,
        owner,
        {
          projection: 'words',
          topic_count: count,
          stopword_source: appliedStopwords,
        },
        signal,
        summary.natural_projection,
      ),
    enabled: active,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    meta: {
      ...objectDependencies(...(appliedStopwords ? [appliedStopwords.source] : [])),
      reportError: false,
    },
  });
  const [applied, setApplied] = useState<{
    count: number;
    basis: topicApi.TopicBasis;
    words: topicApi.TopicWords;
  } | null>(null);
  if (
    map.data?.projection === 'map' &&
    words.data?.projection === 'words' &&
    !map.isPlaceholderData &&
    !words.isPlaceholderData &&
    !map.isFetching &&
    !words.isFetching &&
    map.data.natural_projection === summary.natural_projection &&
    words.data.natural_projection === summary.natural_projection &&
    (applied?.basis !== map.data || applied.words !== words.data)
  )
    setApplied({ count, basis: map.data, words: words.data });
  if (applied && topN > applied.basis.topics.length) setTopN(applied.basis.topics.length);
  const [inspectedTopic, setInspectedTopic] = useState<number | null>(null);
  const [selection, setSelection] = useState(new Set<number>());
  const [lasso, setLasso] = useState(new Set<number>());
  const [lassoMode, setLassoMode] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [csv, setCsv] = useState(true);
  const [publication, setPublication] = useState<topicApi.TopicPublish | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  if (revision !== summary.natural_projection) {
    setRevision(summary.natural_projection);
    setInspectedTopic(null);
    setSelection(new Set());
    setLasso(new Set());
    setTopN((old) => Math.min(summary.natural_topic_count, old));
  }
  const sources = summary.sources.map((source, index) => ({
    ...source,
    document_count: applied?.basis.document_counts?.[index] ?? source.document_count,
    columns: applied?.basis.source_columns?.[index] ?? source.columns,
    input: applied?.basis.source_inputs?.[index] ?? source.input,
  }));
  const colors = (settings.colors ?? {}) as Record<string, string>;
  const sourceIds = sources.map((s) => objectsApi.targetKey(s.input.source));
  const nodeColors = Object.fromEntries(
    sources.map((s, i) => [
      sourceIds[i] ?? '',
      nodes.find((node) => node.table_name === s.input.source.name)?.color ??
        colors[objectsApi.targetKey(s.input.source)] ??
        VIZ_PALETTE[i] ??
        GREY,
    ]),
  );
  const colourField = applied?.basis.colour_fields.find((field) => field.column === colourBy);
  const colourGroups = colourField?.groups.map((group, index) => ({
    ...group,
    color: group.missing ? GREY : (VIZ_PALETTE[index % VIZ_PALETTE.length] ?? GREY),
  }));
  const corpusPresentation = {
    corpusCount: colourGroups?.length ?? sources.length,
    denominators:
      colourGroups?.map((group) => group.count) ?? sources.map((source) => source.document_count),
    labels:
      colourGroups?.map((group) => topicGroupLabel(group.label)) ??
      sources.map((source) => source.input.source.name),
    groupColors: colourGroups?.map((group) => group.color),
    panelNodeIds: sourceIds,
    nodeColors,
    defaultPalette: VIZ_PALETTE,
  };
  const outlierCounts = colourGroups
    ? (applied?.basis.outlier_colour_counts ?? [])
    : (applied?.basis.outlier_counts ?? []);
  const memberships = new Map<number, number[]>();
  for (const [source, topic, rank, rows] of applied?.basis.activations ?? []) {
    if (rank > topN) continue;
    const counts = memberships.get(topic) ?? sources.map(() => 0);
    counts[source] = (counts[source] ?? 0) + rows;
    memberships.set(topic, counts);
  }
  const allTopics: TopicModelingTopic[] = (applied?.basis.topics ?? []).map((topic) => {
    const size = memberships.get(topic.id) ?? sources.map(() => 0);
    return {
      ...topic,
      representative_words: applied?.words.words[topic.id] ?? [],
      size,
      dominantCounts: applied?.basis.dominant_counts[topic.id],
      colourCounts: colourGroups ? applied?.basis.colour_counts?.[topic.id] : undefined,
      total_size: size.reduce((a, b) => a + b, 0),
    };
  });
  const topics = allTopics.map((topic) => ({
    ...topic,
    representative_words: topic.representative_words.slice(0, wordLimit),
  }));
  const eligibility = topicEligibility(topics, search, lasso, searchDraft);
  const bubbles = buildTopicBubbleModels({
    eligibility,
    topics,
    corpusSizes: sources.map((s) => s.document_count),
    ...corpusPresentation,
    selectedTopicIds: selection,
    lassoTopicIds: lasso,
    hoveredTopicId: hover,
    topicSearchQuery: search,
    colorScheme:
      colourGroups && applied?.basis.colour_counts
        ? { groups: colourGroups, topicCounts: applied.basis.colour_counts }
        : null,
  });
  const failed = map.isError || words.isError;
  const unresolved =
    outdated ||
    failed ||
    map.isFetching ||
    words.isFetching ||
    map.isPlaceholderData ||
    words.isPlaceholderData ||
    !applied;
  const scope = isSaved
    ? 'Full data'
    : `Sampled Preview · ${sources.map((s) => `${s.document_count.toLocaleString()} of ${s.total_count.toLocaleString()} ${s.input.source.name}`).join(' · ')}`;
  const download = useMutation({
    mutationFn: async (format: ChartExportFormat) => {
      let svg = frame.current?.querySelector<SVGSVGElement>(
        'svg[data-topic-modeling-export="true"]',
      );
      if (!svg && applied?.basis.topics.length === 0) {
        svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('width', '800');
        svg.setAttribute('height', '120');
        const label = document.createElementNS(svg.namespaceURI, 'text');
        label.setAttribute('x', '24');
        label.setAttribute('y', '60');
        label.setAttribute('fill', 'currentColor');
        label.textContent = 'No topics were found.';
        svg.append(label);
      }
      if (!svg || unresolved) throw new Error('The displayed model is not ready to download.');
      const snapshot = topicDownload(svg, {
        scope,
        sources: sources.map((s) => s.input.source.name),
        model: request.embedding_model,
        count: applied.count,
        topN,
        seed: request.seed,
        wordLimit,
        search,
        lasso: [...lasso],
        documentCounts: sources.map((s) => s.document_count),
        colourGroups,
        topics: allTopics,
        selected: selection,
        colors: sources.map((s) => nodeColors[objectsApi.targetKey(s.input.source)] ?? GREY),
      });
      const image = await buildChartExport(snapshot.svg, format);
      const stem = `${tab.name}${isSaved ? '' : '_sample'}`;
      if (!csv) return saveGeneratedExport(image, `${stem}.${format}`);
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      zip.file(`${stem}.${format}`, await image.arrayBuffer());
      zip.file(`${stem}_topics.csv`, snapshot.csv);
      return saveGeneratedExport(await zip.generateAsync({ type: 'blob' }), `${stem}.zip`);
    },
  });
  const toggle = (id: number) => {
    setSelection((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const [displayExpanded, setDisplayExpanded] = useState(true);
  const displayId = useId();
  const changeCount = (next: number) => {
    if (next === count) return;
    setCount(next);
    setInspectedTopic(null);
    setSelection(new Set());
    setLasso(new Set());
    setHover(null);
    setLassoMode(false);
    if (isSaved)
      onSettings({
        topic_projection: { analysis: modelId, topic_count: next, top_n: topN },
      });
  };
  if (!applied && failed)
    return (
      <OperationError
        title="Couldn't load Topic results"
        error={map.error ?? words.error}
        onRetry={() => {
          void map.refetch();
          void words.refetch();
        }}
      />
    );
  if (!applied)
    return (
      <AnalysisProgress
        name={tab.name}
        message={failed ? 'Could not load the model projection.' : 'Loading results…'}
        error={failed}
        onRetry={
          failed
            ? () => {
                void map.refetch();
                void words.refetch();
              }
            : undefined
        }
      />
    );
  return (
    <section
      aria-label="Topic Modelling results"
      className="@container/topic-results space-y-3 rounded-lg border border-surface-border p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{isSaved ? 'Results' : 'Preview'}</h2>
        <div className="flex items-center gap-2">
          {isSaved && (
            <Button
              variant="outline"
              disabled={editing || unresolved}
              onClick={() => {
                const existingNames = nodes.map((node) => node.table_name);
                const outputs = suggestDataBlockNames(
                  sources.map((s, i) => ({
                    sources: [s.input.source.name],
                    operation: 'tm',
                    source: i,
                    columns: [s.input.column],
                    coverage: true,
                  })),
                  existingNames,
                );
                setPublication({
                  expected_projection: summary.natural_projection,
                  topic_count: applied.count,
                  top_n: topN,
                  selected_topics: [...selection],
                  sources: outputs.map(({ name, source, columns, coverage }) => ({
                    name,
                    source,
                    columns,
                    coverage,
                  })),
                  dictionary_name: suggestDataBlockName(
                    sources.map((s) => s.input.source.name),
                    'tm_dict',
                    [...existingNames, ...outputs.map((output) => output.name)],
                  ),
                  words: allTopics.map((topic) =>
                    topic.representative_words.map((word) => word.word),
                  ),
                });
              }}
            >
              Add to Project
            </Button>
          )}
          <DownloadButton
            disabled={unresolved || download.isPending}
            onClick={() => {
              setDownloadOpen(true);
            }}
          />
        </div>
      </div>
      <p className="text-description text-label-secondary">
        {scope} · {summary.segment_count.toLocaleString()} passages.{' '}
        {isSaved
          ? sources.some((source) => source.processed_column != null)
            ? 'Fitted outputs stay fixed; matching source rows and metadata are live.'
            : 'Historical result retains its saved source snapshot.'
          : 'Sample topics may differ from a full Run.'}
      </p>
      <TopicAdjustments
        base={base}
        owner={owner}
        summary={summary}
        request={request}
        disabled={editing || outdated || !active}
        onAdjusted={onAdjusted}
      />
      {failed && (
        <OperationError
          title="Couldn’t refresh Topic results"
          error={map.error ?? words.error}
          onRetry={() => {
            void map.refetch();
            void words.refetch();
          }}
        />
      )}
      {unresolved && (
        <div role="status" className="flex flex-wrap items-center gap-2 text-description">
          <span>
            {outdated
              ? 'This Preview is outdated. Click Preview to fit a fresh sample.'
              : failed
                ? 'Could not refresh the projection. The displayed chart is outdated.'
                : 'Updating projection…'}
          </span>
          {failed && (
            <Button
              variant="outline"
              onClick={() => {
                void map.refetch();
                void words.refetch();
              }}
            >
              Retry
            </Button>
          )}
        </div>
      )}
      <div className="grid min-w-0 gap-3 @min-[780px]/topic-results:grid-cols-[minmax(0,1fr)_minmax(280px,340px)]">
        <div className="min-w-0 space-y-2 @min-[780px]/topic-results:col-start-2 @min-[780px]/topic-results:row-start-1 @min-[780px]/topic-results:max-h-[440px] @min-[780px]/topic-results:overflow-y-auto">
          <div className="flex flex-wrap gap-3">
            {sources.map((source, i) => (
              <span key={i} className="inline-flex min-w-0 items-center gap-2 break-words">
                <span
                  className="size-3 shrink-0 rounded-full"
                  style={{ background: nodeColors[sourceIds[i] ?? ''] }}
                />
                {source.input.source.name} · {source.document_count.toLocaleString()} documents
              </span>
            ))}
          </div>
          {sources.length === 2 && (
            <p className="flex flex-wrap items-center gap-2 text-description">
              <span
                className="size-3 rounded-full"
                style={{
                  background: interpolateVizColor(
                    nodeColors[sourceIds[0] ?? ''] ?? GREY,
                    nodeColors[sourceIds[1] ?? ''] ?? GREY,
                    0.5,
                  ),
                }}
              />
              In between: shared by both, by share of each Data Block.
            </p>
          )}
          <div className="rounded-md border border-surface-border p-2">
            <Button
              type="button"
              variant="ghost"
              className="h-auto w-full justify-start whitespace-normal text-left"
              aria-expanded={displayExpanded}
              aria-controls={displayId}
              onClick={() => setDisplayExpanded((open) => !open)}
            >
              Display options
            </Button>
            {!displayExpanded && (
              <p className="px-2 text-description text-label-secondary">
                {topN} topics per document · {wordLimit} words per topic ·{' '}
                {colourBy || 'Data Block'} · Stop words {stopwordsEnabled ? 'on' : 'off'}
              </p>
            )}
            <div id={displayId} hidden={!displayExpanded} className="space-y-2 p-2">
              {
                <label className="flex max-w-sm flex-wrap items-center gap-2">
                  <span>Colour by</span>
                  <Select
                    value={colourField ? (colourBy ?? '__source') : '__source'}
                    disabled={
                      sources.length !== 1 || applied.basis.colour_fields.length === 0 || failed
                    }
                    onValueChange={(value) => {
                      const next = value === '__source' ? null : value;
                      onSettings({ topic_colour_by: next });
                    }}
                  >
                    <SelectTrigger aria-label="Colour by">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__source">Data Block</SelectItem>
                      {applied.basis.colour_fields.map((field) => (
                        <SelectItem key={field.column} value={field.column}>
                          {field.column}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {(sources.length !== 1 || applied.basis.colour_fields.length === 0 || failed) && (
                    <p className="text-description text-label-secondary">
                      {sources.length !== 1
                        ? 'Colour by is available with one Data Block.'
                        : failed
                          ? 'Could not refresh Topic results. Retry the result refresh.'
                          : 'No current field has 2–8 nonmissing groups.'}
                    </p>
                  )}
                </label>
              }
              {colourGroups && (
                <div aria-label="Metadata colour legend" className="flex flex-wrap gap-3">
                  {colourGroups.map((group, index) => (
                    <span key={index} className="inline-flex items-center gap-1 text-description">
                      <span className="size-3 rounded-full" style={{ background: group.color }} />
                      {topicGroupLabel(group.label)} · {group.count.toLocaleString()} documents
                    </span>
                  ))}
                </div>
              )}
              <p className="text-description text-label-secondary">
                Counts show each topic’s dominant documents and their share of each Data Block or
                metadata group. Bubble area uses the selected Top topics per document; blended
                colours use each group’s own population.
              </p>
              <div className="space-y-2">
                <div className="space-y-2">
                  <label className="flex items-center justify-between gap-2">
                    Requested number of Topics
                    <AnalysisNumberInput
                      aria-label="Requested number of Topics"
                      className="w-24"
                      value={count}
                      min={summary.natural_topic_count ? 1 : 0}
                      max={Number.MAX_SAFE_INTEGER}
                      disabled={summary.natural_topic_count === 0}
                      onCommit={changeCount}
                    />
                  </label>
                  {applied.basis.topics.length !== applied.count && (
                    <p role="status" className="text-description">
                      Achieved {applied.basis.topics.length} Topics; requested {applied.count}. The
                      retained hierarchy cannot reach this target while respecting the maximum topic
                      size.
                    </p>
                  )}
                  <input
                    type="range"
                    aria-label="Number of topics slider"
                    className="w-full accent-primary"
                    min={1}
                    max={Math.max(1, summary.natural_topic_count)}
                    value={sliderValue ?? Math.min(count, summary.natural_topic_count)}
                    disabled={summary.natural_topic_count < 2}
                    onChange={(event) => {
                      setSliderValue(Number(event.target.value));
                    }}
                    onPointerUp={(event) => {
                      changeCount(Number(event.currentTarget.value));
                      setSliderValue(null);
                    }}
                    onKeyUp={(event) => {
                      changeCount(Number(event.currentTarget.value));
                      setSliderValue(null);
                    }}
                  />
                </div>
                <label className="flex flex-wrap items-center justify-between gap-2">
                  <span>Top topics per document</span>
                  <AnalysisNumberInput
                    aria-label="Top topics per document"
                    value={topN}
                    min={applied.basis.topics.length ? 1 : 0}
                    max={applied.basis.topics.length}
                    disabled={applied.basis.topics.length < 2}
                    onCommit={(value) => {
                      setTopN(value);
                      if (isSaved)
                        onSettings({
                          topic_projection: { analysis: modelId, topic_count: count, top_n: value },
                        });
                    }}
                  />
                </label>
                <label className="flex flex-wrap items-center justify-between gap-2">
                  <span>Words per topic</span>
                  <AnalysisNumberInput
                    aria-label="Words per topic"
                    value={wordLimit}
                    min={3}
                    max={100}
                    onCommit={(value) => {
                      onSettings({ topic_word_limit: value });
                    }}
                  />
                </label>
              </div>
              <StopwordControl
                active={active}
                base={base}
                nodes={nodes}
                selected={stopwordSource}
                enabled={stopwordsEnabled}
                disabled={editing}
                compact
                help={
                  <HelpIcon
                    targetKey="analysis.topic-modeling.words-per-topic"
                    label="About topic stopwords"
                  />
                }
                appliedWords={
                  !appliedStopwords
                    ? []
                    : !stopwords.words.isFetching &&
                        !stopwords.words.isPlaceholderData &&
                        !words.isFetching &&
                        !words.isPlaceholderData &&
                        applied?.words === words.data
                      ? stopwords.words.data
                      : undefined
                }
                controller={stopwords}
                onSelect={selectStopwords}
                onEnabledChange={(enabled) => {
                  onSettings({ stopwords_enabled: enabled });
                }}
              />
            </div>
          </div>
        </div>
        {applied.basis.topics.length > 0 && (
          <div className="min-w-0 @min-[780px]/topic-results:col-start-1 @min-[780px]/topic-results:row-start-1">
            <div
              ref={frame}
              className="relative h-[440px] min-h-[300px] overflow-hidden rounded-md border border-surface-border"
            >
              <TopicModelingFlowChart
                bubbles={bubbles}
                corpusPresentation={corpusPresentation}
                projectionKey={`${modelId}-${String(applied.count)}`}
                lassoMode={lassoMode}
                lassoFilterActive={lasso.size > 0}
                onToggleLassoMode={() => {
                  setLassoMode((old) => !old);
                }}
                onClearLassoFilter={() => {
                  setLasso(new Set());
                }}
                onAddLassoTopics={(ids) => {
                  setLasso((old) => new Set([...old, ...ids]));
                }}
                onViewReady={() => undefined}
                onToggleTopicSelection={toggle}
              />
            </div>
          </div>
        )}
      </div>
      {applied.basis.topics.length === 0 ? (
        <p>
          No topics were found. The model may have insufficient usable text or all passages may be
          assigned to No topic.
        </p>
      ) : (
        <>
          <TopicSelectionPanel
            eligibility={eligibility}
            canPublish={isSaved}
            onInspect={setInspectedTopic}
            inspectionDisabled={unresolved}
            topics={topics}
            selectedTopicIds={selection}
            onToggleTopicSelection={toggle}
            onClearSelection={() => {
              setSelection(new Set());
            }}
            topicSearchQuery={search}
            topicSearchDraft={searchDraft}
            onTopicSearchQueryChange={(query) => {
              setSearchDraft(query);
              if (!query.trim()) setSearch('');
            }}
            onApplyTopicSearch={() => setSearch(searchDraft.trim())}
            lassoTopicIds={lasso}
            corpusPresentation={corpusPresentation}
            hoveredTopicId={hover}
            onHoveredTopicChange={setHover}
          />
        </>
      )}
      {applied.basis.has_outlier && (
        <section
          aria-label="Topic outliers"
          className="space-y-2 rounded border border-surface-border bg-surface p-3"
        >
          <h4 className="font-medium text-label-secondary">Outliers</h4>
          <TopicSizeComposition
            sizes={outlierCounts}
            {...corpusPresentation}
            groupColors={corpusPresentation.denominators.map(() => GREY)}
          />
          <p className="text-description text-label-secondary">
            Dominant outlier documents. Processed empty texts are excluded; outliers have no map
            coordinates and do not count as Topics.
          </p>
          <Button
            variant="outline"
            disabled={unresolved || !applied.basis.outlier_counts.some((count) => count > 0)}
            onClick={() => setInspectedTopic(-1)}
          >
            View outlier documents
          </Button>
        </section>
      )}
      {inspectedTopic !== null && (
        <TopicDocuments
          key={`${modelId}-${String(applied.count)}-${String(topN)}`}
          base={base}
          owner={owner}
          summary={{ ...summary, sources }}
          topic={inspectedTopic}
          count={applied.count}
          topN={topN}
          topicCounts={
            inspectedTopic === -1
              ? outlierCounts
              : (allTopics.find((item) => item.id === inspectedTopic)?.colourCounts ??
                allTopics.find((item) => item.id === inspectedTopic)?.dominantCounts)
          }
          corpusPresentation={corpusPresentation}
          onClose={() => {
            setInspectedTopic(null);
          }}
        />
      )}
      <DownloadDialog
        open={downloadOpen}
        onOpenChange={setDownloadOpen}
        title="Download Topic Modelling"
        description="Includes the displayed map, source counts and model settings. CSV includes every topic and up to 100 filtered representative words."
        formats={CHART_FORMATS}
        defaultFormat="png"
        disabled={unresolved}
        onExport={download.mutateAsync}
      >
        {(pending) => (
          <label className="flex items-center gap-2">
            <Checkbox
              checked={csv}
              disabled={pending}
              onCheckedChange={(value) => {
                setCsv(value === true);
              }}
            />
            Include representative words (CSV ZIP)
          </label>
        )}
      </DownloadDialog>
      {publication && isSaved && (
        <TopicPublishDialog
          base={base}
          id={owner.analysis}
          summary={summary}
          initial={publication}
          onClose={() => {
            setPublication(null);
          }}
        />
      )}
    </section>
  );
}
