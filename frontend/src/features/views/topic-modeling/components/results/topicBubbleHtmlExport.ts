import type { TopicModelingTopic } from '@/api';
import { matchChecklistOption } from '@/features/views/common/checklistSearch';
import { chartPageColours } from '@/lib/chartHtml/chartHtmlExport';
import { escapeHtml, jsonForScript, scriptSafe } from '@/lib/chartHtml/htmlText';
import {
  toChartFilename,
  type ChartExportHeaderItem,
  type ChartExportLegendItem,
} from '@/lib/chartExport';
import { saveBlob } from '@/lib/download';
import { interpolateColor, matchTopicWords, topicSearchTerms } from '../../topicModelingAdapters';
import { topicNameDisplay, type TopicNames } from '../../topicNames';
import { isUngrouped } from '../../ungrouped';
import {
  colourTopicByGroups,
  resolveTopicCorpusColor,
  TOPIC_COLOUR_LEVELS,
} from './topicModelingGraph';
import { runTopicBubbleHtml, type TopicBubbleHtmlPayload } from './topicBubbleHtmlRuntime';
import { topicSizeChips, type TopicCorpusPresentation } from './topicSizeChips';

/**
 * Topic Modelling interactive HTML download (issue 279). What you see is what
 * you get: the file shows the same bubble picture as the image download
 * (positions, colours, selection rings, faded topics) and adds a filter box
 * with the app's matching rules, a hover card with each topic's words sized
 * by count and its sizes, and pan and zoom. With bubbles coloured by a
 * column, a click on a legend value leaves it out of the colouring or brings
 * it back, by the app's own rule (Chao, 9 Dec 2026). No chart library is needed.
 */

/** The topics as drawn, with the words the app shows (stop words removed). */
export function buildTopicBubblePayload(
  topics: readonly TopicModelingTopic[],
  presentation: TopicCorpusPresentation,
  nodeNames: readonly string[],
  query: string,
  width: number,
  height: number,
  names: TopicNames = {},
): TopicBubbleHtmlPayload {
  const scheme = presentation.corpusCount === 1 ? (presentation.colorScheme ?? null) : null;
  return {
    // What the legend needs to colour the bubbles again when a value is clicked.
    ...(scheme
      ? {
          colouring: {
            groups: scheme.groups.map((group) => ({
              label: group.label,
              color: group.color,
              documentCount: group.documentCount,
              excluded: group.excluded,
            })),
            // Ungrouped stays grey, so it has no counts here.
            counts: Object.fromEntries(
              topics
                .filter((topic) => !isUngrouped(topic.id))
                .map((topic) => [String(topic.id), scheme.topicCounts[topic.id] ?? []]),
            ),
            fallback: resolveTopicCorpusColor(
              0,
              presentation.defaultPalette[0] ?? '#2563eb',
              presentation.panelNodeIds,
              presentation.nodeColors,
              presentation.defaultPalette,
            ),
          },
        }
      : {}),
    topics: topics.map((topic) => {
      const sizes = topicSizeChips({
        ...presentation,
        sizes: topic.size,
        total: topic.total_size,
        topicId: topic.id,
        showLabels: true,
      });
      return {
        id: topic.id,
        ...topicNameDisplay(topic, names),
        words: topic.representative_words.map((term) => ({
          word: term.word,
          count: term.occurrence_count,
        })),
        // Data Block chips carry no label in the app; name them on hover here.
        sizes: sizes && {
          ...sizes,
          chips: sizes.chips.map((chip, index) =>
            sizes.kind === 'corpora' && nodeNames[index]
              ? { ...chip, title: `${nodeNames[index]}: ${chip.title ?? chip.text}` }
              : chip,
          ),
        },
      };
    }),
    query,
    width,
    height,
  };
}

/** The bubble picture, visible and sized, from the image download's hidden SVG. */
const visibleSvgMarkup = (svg: SVGSVGElement, width: number, height: number): string => {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.removeAttribute('style');
  copy.removeAttribute('aria-hidden');
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  copy.setAttribute('role', 'img');
  return new XMLSerializer().serializeToString(copy);
};

interface TopicBubbleHtmlDocumentOptions {
  title: string;
  header: ChartExportHeaderItem[];
  legend: ChartExportLegendItem[];
  background: string;
  foreground: string;
  generatedAt: string;
}

/** The complete, self-contained HTML document for the bubble chart. */
export function buildTopicBubbleHtmlDocument(
  svg: SVGSVGElement,
  payload: TopicBubbleHtmlPayload,
  options: TopicBubbleHtmlDocumentOptions,
): string {
  const items = options.header
    .map(
      (item) => `<div><dt>${escapeHtml(item.label)}</dt><dd>${escapeHtml(item.value)}</dd></div>`,
    )
    .join('');
  // Coloured by a column, each legend value is a button, in the values' order.
  const interactive = Boolean(payload.colouring);
  const legend = options.legend
    .map((item, index) =>
      interactive
        ? `<button type="button" class="chip" data-colour-group="${String(index)}" aria-pressed="${item.hidden ? 'false' : 'true'}" style="--c:${escapeHtml(item.color)}"><i></i>${escapeHtml(item.label)}</button>`
        : `<span class="chip" style="--c:${escapeHtml(item.color)}"><i></i>${escapeHtml(item.label)}</span>`,
    )
    .join('');
  const colour = `(groups, counts) => (${colourTopicByGroups.toString()})(groups, counts, ${jsonForScript(TOPIC_COLOUR_LEVELS)}, (${interpolateColor.toString()}))`;
  const run = `(${runTopicBubbleHtml.toString()})(${jsonForScript(payload)}, (words, query) => (${matchTopicWords.toString()})(words, query, (${matchChecklistOption.toString()}), (${topicSearchTerms.toString()})), ${colour});`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(options.title)}</title>
<style>
body{margin:0;padding:24px;background:${escapeHtml(options.background)};color:${escapeHtml(options.foreground)};font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
h1{font-size:18px;margin:0 0 8px}
dl{display:flex;flex-wrap:wrap;gap:4px 20px;margin:0 0 12px}
dl div{display:flex;gap:6px}
dt{opacity:.7}
dd{margin:0}
.tools{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:0 0 12px}
.tools input{font:inherit;padding:4px 8px;min-width:16rem;border:1px solid currentColor;border-radius:4px;background:transparent;color:inherit}
.tools button{font:inherit;padding:4px 10px;border:1px solid currentColor;border-radius:4px;background:transparent;color:inherit;cursor:pointer}
.tools .zoom{display:inline-flex;gap:4px}
.tools .zoom button{min-width:2rem;padding:4px 6px}
footer a{color:inherit}
.legend{display:flex;flex-wrap:wrap;gap:6px 14px;margin:0 0 12px}
.chip{display:inline-flex;align-items:center;gap:6px}
.chip i{display:inline-block;box-sizing:border-box;width:12px;height:12px;border-radius:50%;background:var(--c)}
button.chip{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer}
button.chip:hover{text-decoration:underline}
button.chip[aria-pressed="false"]{opacity:.6;text-decoration:line-through}
button.chip[aria-pressed="false"] i{background:transparent;border:1.5px solid var(--c)}
#chart{max-width:100%;overflow:hidden;touch-action:none}
#chart svg{display:block;max-width:100%;height:auto;cursor:grab;user-select:none}
#card{position:fixed;z-index:10;max-width:18rem;padding:10px 12px;border-radius:6px;background:#fff;color:#1e293b;box-shadow:0 4px 16px rgba(0,0,0,.18);pointer-events:none}
.card-title{font-weight:600;margin-bottom:4px}
.card-short{font-weight:400;font-size:12px;opacity:.7}
.card-hint{font-size:12px;font-style:italic;opacity:.7;margin:-2px 0 4px}
.card-words{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px;line-height:1.2}
.card-sizes{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:8px;font-size:12px}
.card-chip{border-radius:3px;padding:1px 6px;font-weight:500;font-variant-numeric:tabular-nums}
.card-chip-muted{padding:0 5px;border:1px solid currentColor;opacity:.6}
.card-sum{opacity:.7}
footer{margin-top:12px;font-size:12px;opacity:.7}
</style>
</head>
<body>
<h1>${escapeHtml(options.title)}</h1>
<dl>${items}</dl>
${legend ? `<div class="legend">${legend}</div>` : ''}
<div class="tools">
<label for="filter">Highlight terms</label>
<input id="filter" type="search" placeholder="Words, * and ? wildcards" autocomplete="off">
<span id="filter-status" aria-live="polite"></span>
<span class="zoom" role="group" aria-label="Zoom the chart"><button id="zoom-in" type="button" aria-label="Zoom in" title="Zoom in">+</button><button id="zoom-out" type="button" aria-label="Zoom out" title="Zoom out">−</button></span>
<button id="reset" type="button">Reset view</button>
</div>
<div id="chart">${visibleSvgMarkup(svg, payload.width, payload.height)}</div>
<div id="card" hidden></div>
<footer>Made with <a href="https://australian-text-analytics-platform.github.io/LDaCa_Text_Analytics_Tools/" target="_blank" rel="noopener">Wordflow</a> on ${escapeHtml(options.generatedAt)}. Hover a bubble for its words and sizes, type in Highlight terms to highlight matching topics, ${interactive ? 'click a value in the legend to leave it out of the colouring or bring it back, ' : ''}use + and − or hold Command (Mac) or Control (Windows) while scrolling to zoom, and drag to move a zoomed chart.</footer>
<script>${scriptSafe(run)}</script>
</body>
</html>
`;
}

interface DownloadTopicBubbleHtmlOptions {
  nodeName: string;
  title: string;
  header: ChartExportHeaderItem[];
  legend: ChartExportLegendItem[];
  topics: readonly TopicModelingTopic[];
  presentation: TopicCorpusPresentation;
  nodeNames: readonly string[];
  query: string;
  names?: TopicNames;
}

/**
 * Saves the bubble chart as an interactive HTML file (issue 279).
 * Used by: TopicModelingBubbleChartSection's download dialog.
 */
export async function downloadTopicBubbleHtml(
  svg: SVGSVGElement,
  options: DownloadTopicBubbleHtmlOptions,
): Promise<void> {
  const width = Number(svg.getAttribute('width')) || 960;
  const height = Number(svg.getAttribute('height')) || 600;
  const payload = buildTopicBubblePayload(
    options.topics,
    options.presentation,
    options.nodeNames,
    options.query,
    width,
    height,
    options.names,
  );
  const html = buildTopicBubbleHtmlDocument(svg, payload, {
    title: options.title,
    header: options.header,
    legend: options.legend,
    ...chartPageColours(svg.parentElement ?? document.body),
    generatedAt: new Date().toLocaleString(),
  });
  await saveBlob(
    new Blob([html], { type: 'text/html' }),
    toChartFilename(options.nodeName, 'tm', 'html'),
  );
}
