import { describe, expect, it } from 'vitest';

import type { TopicModelingTopic } from '@/api';
import { matchChecklistOption } from '@/features/views/common/checklistSearch';
import {
  interpolateColor,
  matchTopicWords,
  topicSearchTerms,
} from '../../../topicModelingAdapters';
import { buildTopicBubbleHtmlDocument, buildTopicBubblePayload } from '../topicBubbleHtmlExport';
import { runTopicBubbleHtml } from '../topicBubbleHtmlRuntime';
import { colourTopicByGroups, TOPIC_COLOUR_LEVELS, topicColouring } from '../topicModelingGraph';

const standalone = <T>(fn: (...args: never[]) => unknown): T =>
  new Function(`return (${fn.toString()});`)() as T;

const topic = (id: number, words: [string, number][], size: number[]) =>
  ({
    id,
    representative_words: words.map(([word, occurrence_count]) => ({ word, occurrence_count })),
    size,
    total_size: size.reduce((sum, value) => sum + value, 0),
  }) as unknown as TopicModelingTopic;

const presentation = {
  corpusCount: 2,
  panelNodeIds: ['n1', 'n2'],
  nodeColors: { n1: '#2563eb', n2: '#dc2626' },
  defaultPalette: ['#2563eb', '#dc2626'],
  colorScheme: null,
};

const topics = [
  topic(
    0,
    [
      ['climate', 100],
      ['policy', 25],
      ['tax', 4],
    ],
    [10, 5],
  ),
  topic(
    1,
    [
      ['housing', 9],
      ['rent', 1],
    ],
    [3, 7],
  ),
];

const exportSvg = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '400');
  svg.setAttribute('height', '300');
  svg.setAttribute('style', 'position: absolute; width: 0px; height: 0px;');
  for (const id of [0, 1]) {
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    group.setAttribute('data-topic-id', String(id));
    group.append(document.createElementNS('http://www.w3.org/2000/svg', 'circle'));
    svg.append(group);
  }
  return svg;
};

describe('topic bubble interactive HTML (issue 279)', () => {
  it('embeds functions that run without the app', () => {
    const option = standalone<typeof matchChecklistOption>(matchChecklistOption);
    const topicMatch = standalone<typeof matchTopicWords>(matchTopicWords);
    const terms = standalone<typeof topicSearchTerms>(topicSearchTerms);
    const match = (words: string[], query: string) => topicMatch(words, query, option, terms);
    expect(match(['climate', 'policy'], 'POL')).toBe(true);
    expect(match(['climate', 'policy'], 'clim*')).toBe(true);
    expect(match(['housing', 'rent'], 'clim*')).toBe(false);
    // Any one term (issue 434).
    expect(match(['housing', 'rent'], 'clim* rent')).toBe(true);
    expect(standalone(runTopicBubbleHtml)).toBeTypeOf('function');
  });

  it('matches wildcards against any one word, as in the app (issue 280)', () => {
    const words = ['government', 'gst', 'tax'];
    expect(matchTopicWords(words, 'gst', matchChecklistOption, topicSearchTerms)).toBe(true);
    expect(matchTopicWords(words, 'gs*', matchChecklistOption, topicSearchTerms)).toBe(true);
    expect(matchTopicWords(words, 'gs?', matchChecklistOption, topicSearchTerms)).toBe(true);
    expect(matchTopicWords(words, 'govern*, gst*', matchChecklistOption, topicSearchTerms)).toBe(
      true,
    );
    expect(matchTopicWords(words, 'gs??', matchChecklistOption, topicSearchTerms)).toBe(false);
    expect(matchTopicWords(words, '', matchChecklistOption, topicSearchTerms)).toBe(true);
    expect(matchTopicWords(words, 'housing, tax', matchChecklistOption, topicSearchTerms)).toBe(
      true,
    );
    expect(matchTopicWords(words, 'housing rent', matchChecklistOption, topicSearchTerms)).toBe(
      false,
    );
  });

  it('writes the bubble picture, header and filter into one document', () => {
    const payload = buildTopicBubblePayload(
      topics,
      presentation,
      ['Senate', 'House'],
      'clim*',
      400,
      300,
    );
    expect(payload.topics[1]?.sizes).toEqual({
      kind: 'corpora',
      total: 10,
      chips: [
        { text: '3', color: '#2563eb', textColor: '#ffffff', title: 'Senate: 3' },
        { text: '7', color: '#dc2626', textColor: '#ffffff', title: 'House: 7' },
      ],
    });
    const html = buildTopicBubbleHtmlDocument(exportSvg(), payload, {
      title: 'Topic Modelling: <Senate>',
      header: [{ label: 'Number of topics', value: '2' }],
      legend: [{ label: 'Labor', color: '#d33' }],
      background: '#fff',
      foreground: '#000',
      generatedAt: 'now',
    });
    expect(html).toContain('<title>Topic Modelling: &lt;Senate&gt;</title>');
    expect(html).toContain('data-topic-id="1"');
    expect(html).not.toContain('width: 0px');
    expect(html).toContain('Labor');
    expect(html).toContain(
      'href="https://australian-text-analytics-platform.github.io/LDaCa_Text_Analytics_Tools/"',
    );
    expect(html.match(/<\/script>/g)).toHaveLength(1);
  });

  it('filters with wildcards, fades the rest, shows sized words, and pans', () => {
    document.body.innerHTML =
      '<input id="filter"><span id="filter-status"></span><button id="zoom-in"></button><button id="zoom-out"></button><button id="reset"></button><div id="chart"></div><div id="card" hidden></div>';
    document.querySelector('#chart')?.append(exportSvg());
    const run = standalone<typeof runTopicBubbleHtml>(runTopicBubbleHtml);
    const option = standalone<typeof matchChecklistOption>(matchChecklistOption);
    const topicMatch = standalone<typeof matchTopicWords>(matchTopicWords);
    run(
      buildTopicBubblePayload(topics, presentation, ['Senate', 'House'], 'clim*', 400, 300),
      (words, query) =>
        topicMatch(words, query, option, standalone<typeof topicSearchTerms>(topicSearchTerms)),
    );

    const group = (id: number) => document.querySelector(`[data-topic-id="${String(id)}"]`);
    expect(group(0)?.getAttribute('opacity')).toBeNull();
    expect(group(1)?.getAttribute('opacity')).toBe('0.18');
    // A faded topic ignores the pointer (issue 314).
    expect(group(1)?.style.pointerEvents).toBe('none');
    expect(group(0)?.style.pointerEvents).toBe('');
    expect(document.querySelector('#filter-status')?.textContent).toBe('1 of 2 topics match');

    const input = document.querySelector<HTMLInputElement>('#filter');
    if (input) {
      input.value = 'rent';
      input.dispatchEvent(new Event('input'));
    }
    expect(group(0)?.getAttribute('opacity')).toBe('0.18');
    expect(group(1)?.getAttribute('opacity')).toBeNull();

    group(0)?.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 10 }));
    const card = document.querySelector<HTMLElement>('#card');
    expect(card?.hidden).toBe(false);
    expect(card?.textContent).toContain('Topic 0');
    const chips = Array.from(card?.querySelectorAll<HTMLElement>('.card-chip') ?? []);
    expect(chips.map((chip) => [chip.textContent, chip.style.background])).toEqual([
      ['10', 'rgb(37, 99, 235)'],
      ['5', 'rgb(220, 38, 38)'],
    ]);
    expect(card?.querySelector('.card-sizes')?.textContent).toBe('10+5= 15');
    const sizes = Array.from(card?.querySelectorAll<HTMLElement>('.card-words span') ?? []).map(
      (span) => span.style.fontSize,
    );
    // Font size is linear in the square root of the count: 100 → 22px, 4 → 11px, and 25 sits 3/8 of the way.
    expect(sizes).toEqual(['22px', '15px', '11px']);

    const svg = document.querySelector('#chart svg');
    // A plain wheel at full view leaves the chart alone, so the page scrolls (issue 303).
    svg?.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -100, clientX: 0, clientY: 0, cancelable: true }),
    );
    expect(svg?.getAttribute('viewBox')).toBe('0 0 400 300');
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
    svg?.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -100,
        clientX: 0,
        clientY: 0,
        cancelable: true,
        metaKey: isMac,
        ctrlKey: !isMac,
      }),
    );
    expect(svg?.getAttribute('viewBox')).not.toBe('0 0 400 300');
    // Zoomed in, a plain wheel pans instead.
    const before = svg?.getAttribute('viewBox');
    svg?.dispatchEvent(
      new WheelEvent('wheel', { deltaY: 40, deltaX: 0, clientX: 0, clientY: 0, cancelable: true }),
    );
    expect(svg?.getAttribute('viewBox')).not.toBe(before);
    document.querySelector<HTMLButtonElement>('#reset')?.click();
    expect(svg?.getAttribute('viewBox')).toBe('0 0 400 300');

    // The zoom buttons zoom about the middle (issue 556).
    document.querySelector<HTMLButtonElement>('#zoom-in')?.click();
    expect(svg?.getAttribute('viewBox')).toBe('40 30 320 240');
    // A drag cannot take the chart past its edges. (jsdom has no pointer capture.)
    if (svg && !('setPointerCapture' in svg)) {
      Object.assign(svg, { setPointerCapture: () => undefined });
    }
    svg?.dispatchEvent(new PointerEvent('pointerdown', { clientX: 0, clientY: 0, pointerId: 1 }));
    svg?.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 5000, clientY: 5000, pointerId: 1 }),
    );
    svg?.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
    expect(svg?.getAttribute('viewBox')).toBe('0 0 320 240');
    document.querySelector<HTMLButtonElement>('#zoom-out')?.click();
    expect(svg?.getAttribute('viewBox')).toBe('0 0 400 300');
  });

  it("leaves a value out of the colouring from the legend, by the app's rule (Chao, 9 Dec 2026)", () => {
    const value = (label: string, color: string, excluded: boolean) => ({
      key: `value:${label}`,
      label,
      color,
      documentCount: 10,
      missing: false,
      excluded,
    });
    const scheme = {
      column: 'party',
      groups: [value('Labor', '#ff0000', false), value('Greens', '#0000ff', false)],
      // Topic 0 has both values, Topic 1 only Greens.
      topicCounts: [
        [6, 2],
        [0, 4],
      ],
    };
    const coloured = {
      corpusCount: 1,
      panelNodeIds: ['n1'],
      nodeColors: { n1: '#999999' },
      defaultPalette: ['#999999'],
      colorScheme: scheme,
    };
    const payload = buildTopicBubblePayload(topics, coloured, ['Senate'], '', 400, 300);
    expect(payload.colouring).toEqual({
      groups: [
        { label: 'Labor', color: '#ff0000', documentCount: 10, excluded: false },
        { label: 'Greens', color: '#0000ff', documentCount: 10, excluded: false },
      ],
      counts: { 0: [6, 2], 1: [0, 4] },
      fallback: '#999999',
    });
    // Two Data Blocks have no column colouring, so no legend to click.
    expect(
      buildTopicBubblePayload(topics, presentation, ['Senate', 'House'], '', 400, 300).colouring,
    ).toBeUndefined();

    const svg = exportSvg();
    svg.querySelectorAll('circle').forEach((circle) => {
      circle.setAttribute('data-topic-fill', 'true');
    });
    const html = buildTopicBubbleHtmlDocument(svg, payload, {
      title: 'Topic Modelling',
      header: [],
      legend: [
        { label: 'Labor', color: '#ff0000' },
        { label: 'Greens', color: '#0000ff', hidden: true },
      ],
      background: '#fff',
      foreground: '#000',
      generatedAt: 'now',
    });
    expect(html).toContain('data-colour-group="0" aria-pressed="true"');
    expect(html).toContain('data-colour-group="1" aria-pressed="false"');
    expect(html).toContain('click a value in the legend');
    expect(html.match(/<\/script>/g)).toHaveLength(1);

    document.body.innerHTML =
      '<button data-colour-group="0"></button><button data-colour-group="1"></button><input id="filter"><span id="filter-status"></span><button id="reset"></button><div id="chart"></div><div id="card" hidden></div>';
    document.querySelector('#chart')?.append(svg);
    // The embedded rule and colour mixing run without the app.
    const rule = standalone<typeof colourTopicByGroups>(colourTopicByGroups);
    const mix = standalone<typeof interpolateColor>(interpolateColor);
    standalone<typeof runTopicBubbleHtml>(runTopicBubbleHtml)(
      payload,
      () => true,
      (groups, counts) => rule(groups, counts, TOPIC_COLOUR_LEVELS, mix),
    );
    const legend = (index: number) =>
      document.querySelector<HTMLElement>(`[data-colour-group="${String(index)}"]`);
    const circle = (id: number) =>
      document.querySelector(`[data-topic-id="${String(id)}"] [data-topic-fill]`);
    expect(legend(0)?.title).toBe('Leave Labor out of the colouring');
    // Nothing is recoloured until a value is clicked.
    expect(circle(0)?.getAttribute('fill')).toBeNull();

    // Labor left out: Topic 0 takes Greens' colour, as in the app.
    legend(0)?.click();
    expect(legend(0)?.getAttribute('aria-pressed')).toBe('false');
    expect(legend(0)?.title).toBe('Colour the bubbles by Labor again');
    const withoutLabor = {
      ...scheme,
      groups: [value('Labor', '#ff0000', true), value('Greens', '#0000ff', false)],
    };
    expect(circle(0)?.getAttribute('fill')).toBe('#0000ff');
    expect(Number(circle(0)?.getAttribute('fill-opacity'))).toBeCloseTo(
      topicColouring(withoutLabor, 0).opacity,
      6,
    );
    expect(circle(1)?.getAttribute('fill')).toBe('#0000ff');

    // Its chip in the hover card is greyed and keeps its count.
    document
      .querySelector('[data-topic-id="0"]')
      ?.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 10 }));
    const chips = Array.from(document.querySelectorAll<HTMLElement>('#card .card-chip'));
    expect(chips.map((chip) => chip.className)).toEqual(['card-chip card-chip-muted', 'card-chip']);
    expect(chips[0]?.textContent).toBe('Labor 6 · 60%');
    expect(chips[0]?.title).toContain('Left out of the colouring.');

    // Greens left out as well: no value is coloured, so both are outlines.
    legend(1)?.click();
    expect(circle(0)?.getAttribute('fill-opacity')).toBe('0');
    expect(circle(1)?.getAttribute('fill-opacity')).toBe('0');

    // Both back: the bubbles are coloured as the app drew them.
    legend(0)?.click();
    legend(1)?.click();
    expect(circle(0)?.getAttribute('fill')).toBe(topicColouring(scheme, 0).fill);
    expect(Number(circle(0)?.getAttribute('fill-opacity'))).toBeCloseTo(
      topicColouring(scheme, 0).opacity,
      6,
    );
    expect(legend(1)?.getAttribute('aria-pressed')).toBe('true');
  });

  it('shows a named Topic by its name, and a hint for a group holding one (#366)', () => {
    document.body.innerHTML =
      '<input id="filter"><span id="filter-status"></span><button id="reset"></button><div id="chart"></div><div id="card" hidden></div>';
    document.querySelector('#chart')?.append(exportSvg());
    const named = [
      { ...topics[0], leaves: [0] },
      { ...topics[1], leaves: [1, 2] },
    ] as TopicModelingTopic[];
    const run = standalone<typeof runTopicBubbleHtml>(runTopicBubbleHtml);
    run(
      buildTopicBubblePayload(named, presentation, ['Senate', 'House'], '', 400, 300, {
        '0': 'Climate',
        '2': 'Rent',
      }),
      () => true,
    );
    const card = document.querySelector<HTMLElement>('#card');
    const hover = (id: number) =>
      document
        .querySelector(`[data-topic-id="${String(id)}"]`)
        ?.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 10 }));

    hover(0);
    expect(card?.querySelector('.card-title')?.textContent).toBe('Climate T0');
    expect(card?.querySelector('.card-hint')).toBeNull();
    hover(1);
    expect(card?.querySelector('.card-title')?.textContent).toBe('Topic 1');
    expect(card?.querySelector('.card-hint')?.textContent).toBe('includes Rent');
  });
});
