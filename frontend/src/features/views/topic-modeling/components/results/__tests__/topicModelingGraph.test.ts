import { describe, expect, it } from 'vitest';

import { GREY, RANDOMIZABLE_FG } from '@/features/views/common/vizPalette';
import { interpolateColor } from '../../../topicModelingAdapters';
import { topicLabel, UNGROUPED_BUBBLE_OPACITY, ungroupedTopic } from '../../../ungrouped';
import {
  buildTopicBubbleModels,
  buildTopicColorScheme,
  findTopicIdsInsideLasso,
  normalizeTopicPositions,
  topicGraphPlaneFor,
  DEFAULT_TOPIC_GRAPH_PLANE,
  relaxTopicPositions,
  topicColorGroupKey,
  topicColorSchemeFill,
  topicColorSchemeOpacity,
  topicColouring,
  topicValueConcentration,
  TOPIC_OPACITY_DEFAULT,
  TOPIC_OPACITY_FLOOR,
  TOPIC_OPACITY_MAX,
  TOPIC_OPACITY_MIN,
} from '../topicModelingGraph';

const topics = [
  {
    id: 0,
    representative_words: [{ word: 'alpha', occurrence_count: 4 }],
    size: [4],
    total_size: 4,
    x: -5,
    y: 10,
  },
  {
    id: 1,
    representative_words: [{ word: 'beta', occurrence_count: 3 }],
    size: [3],
    total_size: 3,
    x: 5,
    y: 20,
  },
];

describe('topicModelingGraph', () => {
  it('gives the plane the canvas shape within 2.5:1 either way, keeping its area (issue 308)', () => {
    const area = 1000 * 550;
    const square = topicGraphPlaneFor(1);
    expect(square.width).toBe(square.height);
    expect(Math.abs(square.width * square.height - area) / area).toBeLessThan(0.01);
    const portrait = topicGraphPlaneFor(0.6);
    expect(portrait.width / portrait.height).toBeCloseTo(0.6, 2);
    expect(topicGraphPlaneFor(10)).toEqual(topicGraphPlaneFor(2.5));
    expect(topicGraphPlaneFor(0.1)).toEqual(topicGraphPlaneFor(0.4));
    const tall = topicGraphPlaneFor(0.1);
    expect(tall.height / tall.width).toBeCloseTo(2.5, 2);
    expect(topicGraphPlaneFor(Number.NaN)).toEqual(DEFAULT_TOPIC_GRAPH_PLANE);
    expect(normalizeTopicPositions(topics, portrait).get(1)).toEqual({
      x: portrait.width,
      y: portrait.height,
    });
  });

  it('normalizes every topic into a stable plane and centers flat axes', () => {
    expect(normalizeTopicPositions(topics)).toEqual(
      new Map([
        [0, { x: 0, y: 0 }],
        [1, { x: 1000, y: 550 }],
      ]),
    );

    expect(normalizeTopicPositions([{ ...topics[0], x: 2, y: 2 }])).toEqual(
      new Map([[0, { x: 500, y: 275 }]]),
    );
  });

  it('puts Ungrouped in the bottom-left corner, grey at a constant opacity (issue 362)', () => {
    const ungrouped = ungroupedTopic({ ungrouped_documents: [3] });
    if (!ungrouped) throw new Error('expected an Ungrouped topic');
    const bubbles = buildTopicBubbleModels({
      topics: [...topics, ungrouped],
      corpusSizes: [4],
      panelNodeIds: ['corpus-a'],
      nodeColors: { 'corpus-a': '#ff0000' },
      defaultPalette: ['#0000ff'],
      selectedTopicIds: new Set(),
      lassoTopicIds: new Set(),
      hoveredTopicId: null,
      topicSearchQuery: '',
    });
    const bubble = bubbles.find((candidate) => candidate.id === -1);
    expect(bubble).toMatchObject({ fill: GREY, fillOpacity: UNGROUPED_BUBBLE_OPACITY });
    // Left of and below every Topic, whatever its coordinates.
    for (const other of bubbles.filter((candidate) => candidate.id !== -1)) {
      expect(bubble?.position.x).toBeLessThan(other.position.x);
      expect(bubble?.position.y).toBeGreaterThan(other.position.y);
    }
    expect(topicLabel(-1)).toBe('Ungrouped');
    expect(ungroupedTopic({ ungrouped_documents: null })).toBeNull();
    expect(ungroupedTopic({ ungrouped_documents: [0, 0] })).toBeNull();
  });

  it('builds bounded bubble models with search, selection, and lasso presentation state', () => {
    const bubbles = buildTopicBubbleModels({
      topics,
      corpusSizes: [4],
      panelNodeIds: ['corpus-a'],
      nodeColors: { 'corpus-a': '#ff0000' },
      defaultPalette: ['#0000ff'],
      selectedTopicIds: new Set([0]),
      lassoTopicIds: new Set([1]),
      hoveredTopicId: 1,
      topicSearchQuery: 'alpha',
    });

    expect(bubbles).toHaveLength(2);
    expect(bubbles[0]).toMatchObject({
      id: 0,
      fill: '#ff0000',
      selected: true,
      lassoed: false,
      // Matches the search but is outside the lasso, so the topic list leaves it out.
      filteredOut: true,
      position: { x: 0, y: 0 },
    });
    expect(bubbles[1]).toMatchObject({
      id: 1,
      hovered: true,
      lassoed: true,
      filteredOut: true,
      position: { x: 1000, y: 550 },
    });
    expect(bubbles.every((bubble) => bubble.radius >= 10 && bubble.radius <= 50)).toBe(true);
  });

  it('lights exactly the topics the topic list shows: in the lasso and matching the search', () => {
    const build = (lasso: number[], query: string) =>
      buildTopicBubbleModels({
        topics,
        corpusSizes: [4],
        panelNodeIds: ['corpus-a'],
        nodeColors: {},
        defaultPalette: ['#0000ff'],
        selectedTopicIds: new Set(),
        lassoTopicIds: new Set(lasso),
        hoveredTopicId: null,
        topicSearchQuery: query,
      })
        .filter((bubble) => !bubble.filteredOut)
        .map((bubble) => bubble.id);

    expect(build([], '')).toEqual([0, 1]);
    expect(build([1], '')).toEqual([1]);
    expect(build([], 'alpha')).toEqual([0]);
    expect(build([0, 1], 'alpha')).toEqual([0]);
  });

  it('normalizes two-corpus colours by each corpus row count', () => {
    const bubbles = buildTopicBubbleModels({
      topics: [
        {
          id: 0,
          representative_words: [{ word: 'balanced', occurrence_count: 12 }],
          size: [10, 2],
          total_size: 12,
          x: 0,
          y: 0,
        },
      ],
      corpusSizes: [100, 20],
      panelNodeIds: [],
      nodeColors: {},
      defaultPalette: ['#0000ff', '#ff0000'],
      selectedTopicIds: new Set(),
      lassoTopicIds: new Set(),
      hoveredTopicId: null,
      topicSearchQuery: '',
    });

    expect(bubbles[0]?.fill).toBe('rgb(128, 0, 128)');
  });

  it('omits zero-total topics before normalizing bubble positions', () => {
    const bubbles = buildTopicBubbleModels({
      topics: [
        ...topics,
        {
          id: 2,
          representative_words: [{ word: 'zero', occurrence_count: 1 }],
          size: [0],
          total_size: 0,
          x: -100,
          y: -100,
        },
        {
          id: 3,
          representative_words: [{ word: 'also-zero', occurrence_count: 1 }],
          size: [0, 0],
          total_size: 0,
          x: 100,
          y: 100,
        },
      ],
      corpusSizes: [4, 3],
      panelNodeIds: [],
      nodeColors: {},
      defaultPalette: ['#0000ff', '#ff0000'],
      selectedTopicIds: new Set(),
      lassoTopicIds: new Set(),
      hoveredTopicId: null,
      topicSearchQuery: '',
    });

    expect(bubbles.map((bubble) => bubble.id)).toEqual([0, 1]);
    expect(bubbles.map((bubble) => bubble.position)).toEqual([
      { x: 0, y: 0 },
      { x: 1000, y: 550 },
    ]);
  });

  it('uses bubble centers and the current viewport for an additive lasso hit set', () => {
    const bubbles = buildTopicBubbleModels({
      topics,
      corpusSizes: [4],
      panelNodeIds: [],
      nodeColors: {},
      defaultPalette: ['#0000ff'],
      selectedTopicIds: new Set(),
      lassoTopicIds: new Set(),
      hoveredTopicId: null,
      topicSearchQuery: '',
    });

    const ids = findTopicIdsInsideLasso(
      bubbles,
      [
        { x: 15, y: 15 },
        { x: 35, y: 15 },
        { x: 35, y: 35 },
        { x: 15, y: 35 },
      ],
      { x: 25, y: 25, zoom: 1 },
    );

    expect(ids).toEqual(new Set([0]));
  });

  it('assigns palette colours in group order and greys out missing values', () => {
    const scheme = buildTopicColorScheme({
      columns: ['party'],
      column: 'party',
      groups: [
        { value: 'Labor', label: 'Labor', document_count: 6, missing: false },
        { value: 'Greens', label: 'Greens', document_count: 2, missing: false },
        { value: null, label: '(missing)', document_count: 1, missing: true },
      ],
      topic_counts: [
        [3, 0, 0],
        [3, 2, 0],
      ],
    });

    expect(scheme?.groups.map((group) => group.color)).toEqual([
      RANDOMIZABLE_FG[0],
      RANDOMIZABLE_FG[1],
      GREY,
    ]);
    expect(buildTopicColorScheme({ columns: [], column: null, groups: [], topic_counts: [] })).toBe(
      null,
    );
  });

  it('keeps a colour chosen on the legend, and marks the values left out (Chao, 9 Dec 2026)', () => {
    const data = {
      columns: ['party'],
      column: 'party',
      groups: [
        { value: 'Labor', label: 'Labor', document_count: 6, missing: false },
        { value: 'Greens', label: 'Greens', document_count: 2, missing: false },
        { value: null, label: '(missing)', document_count: 1, missing: true },
      ],
      topic_counts: [[3, 0, 0]],
    };
    const scheme = buildTopicColorScheme(data, {
      // Two values may share a colour; the others keep their palette colour.
      colors: { 'value:Labor': RANDOMIZABLE_FG[1] ?? '', 'missing:': '#123456' },
      excluded: ['value:Greens'],
    });
    expect(scheme?.groups.map((group) => group.key)).toEqual([
      'value:Labor',
      'value:Greens',
      'missing:',
    ]);
    expect(scheme?.groups.map((group) => group.color)).toEqual([
      RANDOMIZABLE_FG[1],
      RANDOMIZABLE_FG[1],
      '#123456',
    ]);
    expect(scheme?.groups.map((group) => group.excluded)).toEqual([false, true, false]);
    expect(topicColorGroupKey({ label: 'missing:', missing: false })).toBe('value:missing:');
  });

  it('colours by the values still included, fainter the less of the bubble they are', () => {
    const group = (label: string, color: string, excluded: boolean) => ({
      key: `value:${label}`,
      label,
      color,
      documentCount: 100,
      missing: false,
      excluded,
    });
    const topicCounts = [
      [40, 0, 0], // only A
      [10, 30, 0], // a quarter A
      [0, 5, 5], // no A
      [60, 58, 10], // A and B close, a little C
    ];
    // One value left: every bubble with it has its colour, strong where the
    // bubble is mostly that value; a bubble without it is an outline.
    const onlyA = {
      column: 'party',
      groups: [
        group('A', '#ff0000', false),
        group('B', '#0000ff', true),
        group('C', '#00ff00', true),
      ],
      topicCounts,
    };
    expect(topicColouring(onlyA, 0)).toMatchObject({ fill: '#ff0000', outlineOnly: false });
    expect(topicColouring(onlyA, 0).opacity).toBeCloseTo(TOPIC_OPACITY_MAX, 5);
    expect(topicColouring(onlyA, 1).fill).toBe('#ff0000');
    expect(topicColouring(onlyA, 1).opacity).toBeCloseTo(
      TOPIC_OPACITY_FLOOR + (TOPIC_OPACITY_MAX - TOPIC_OPACITY_FLOOR) * Math.sqrt(0.25),
      5,
    );
    expect(topicColouring(onlyA, 2)).toEqual({
      fill: null,
      opacity: 0,
      concentration: null,
      outlineOnly: true,
    });

    // Two of three: the blend and the evenness are among A and B only.
    const withoutC = {
      ...onlyA,
      groups: [onlyA.groups[0]!, group('B', '#0000ff', false), onlyA.groups[2]!],
    };
    const mixed = topicColouring(withoutC, 3);
    expect(mixed.fill).toBe(interpolateColor('#ff0000', '#0000ff', 0.58 / 1.18));
    expect(mixed.concentration).toBeCloseTo(0.0002, 3);
    const even =
      TOPIC_OPACITY_MIN +
      (TOPIC_OPACITY_MAX - TOPIC_OPACITY_MIN) * Math.sqrt(mixed.concentration ?? 0);
    expect(mixed.opacity).toBeCloseTo(
      TOPIC_OPACITY_FLOOR + (even - TOPIC_OPACITY_FLOOR) * Math.sqrt(118 / 128),
      5,
    );
    // A bubble of C only is an outline once C is left out.
    expect(topicColouring({ ...withoutC, topicCounts: [[0, 0, 7]] }, 0).outlineOnly).toBe(true);

    // Nothing left out: as before, and never an outline.
    const all = { ...onlyA, groups: onlyA.groups.map((entry) => ({ ...entry, excluded: false })) };
    expect(topicColouring(all, 0).opacity).toBe(TOPIC_OPACITY_MAX);
    expect(topicColouring({ ...all, topicCounts: [[0, 0, 0]] }, 0)).toMatchObject({
      fill: null,
      opacity: TOPIC_OPACITY_DEFAULT,
      outlineOnly: false,
    });

    const bubbles = buildTopicBubbleModels({
      topics: [0, 1, 2].map((id) => ({ ...topics[0]!, id })),
      corpusSizes: [4],
      panelNodeIds: ['node-a'],
      nodeColors: { 'node-a': '#999999' },
      defaultPalette: ['#999999'],
      selectedTopicIds: new Set(),
      lassoTopicIds: new Set(),
      hoveredTopicId: null,
      topicSearchQuery: '',
      colorScheme: onlyA,
    });
    const byId = new Map(bubbles.map((bubble) => [bubble.id, bubble]));
    expect(byId.get(0)).toMatchObject({ fill: '#ff0000', outlineOnly: false });
    expect(byId.get(2)).toMatchObject({ fill: '#999999', fillOpacity: 0, outlineOnly: true });
  });

  it('sets opacity from how evenly a topic spreads across the values (issue 188)', () => {
    const scheme = {
      column: 'party',
      groups: [
        { label: 'A', color: '#ff0000', documentCount: 100, missing: false },
        { label: 'B', color: '#0000ff', documentCount: 100, missing: false },
        { label: 'C', color: '#00ff00', documentCount: 100, missing: false },
      ],
      topicCounts: [
        [60, 58, 10], // two values dominate
        [60, 58, 57], // almost even
        [40, 0, 0], // one value only
        [0, 0, 0], // no documents
      ],
    };

    expect(topicValueConcentration(scheme, 0)).toBeCloseTo(0.169, 3);
    expect(topicValueConcentration(scheme, 1)).toBeCloseTo(0.0003, 3);
    expect(topicValueConcentration(scheme, 2)).toBe(1);
    expect(topicValueConcentration(scheme, 3)).toBeNull();

    const opacities = [0, 1, 2, 3].map((topicId) => topicColorSchemeOpacity(scheme, topicId));
    expect(opacities[0]).toBeCloseTo(TOPIC_OPACITY_MIN + 0.55 * Math.sqrt(0.169), 2);
    expect(opacities[0]!).toBeGreaterThan(opacities[1]!);
    expect(opacities[1]).toBeCloseTo(TOPIC_OPACITY_MIN + 0.55 * Math.sqrt(0.0003), 2);
    expect(opacities[2]).toBe(TOPIC_OPACITY_MAX);
    expect(opacities[3]).toBe(TOPIC_OPACITY_DEFAULT);
  });

  it('blends the two values most over-represented relative to their size', () => {
    const scheme = {
      column: 'party',
      groups: [
        { label: 'Labor', color: '#ff0000', documentCount: 6, missing: false },
        { label: 'Greens', color: '#0000ff', documentCount: 2, missing: false },
        { label: 'Other', color: '#00ff00', documentCount: 10, missing: false },
      ],
      topicCounts: [
        [3, 0, 0],
        // Labor 3/6 = 0.5 and Greens 2/2 = 1.0 lead; Other 1/10 is ignored.
        [3, 2, 1],
        [0, 0, 0],
      ],
    };

    expect(topicColorSchemeFill(scheme, 0, '#999999')).toBe('#ff0000');
    // Greens leads, so the blend sits one third of the way towards Labor.
    expect(topicColorSchemeFill(scheme, 1, '#999999')).toBe('rgb(85, 0, 170)');
    expect(topicColorSchemeFill(scheme, 2, '#999999')).toBe('#999999');

    const bubbles = buildTopicBubbleModels({
      topics,
      corpusSizes: [4],
      panelNodeIds: ['corpus-a'],
      nodeColors: { 'corpus-a': '#999999' },
      defaultPalette: [],
      selectedTopicIds: new Set(),
      lassoTopicIds: new Set(),
      hoveredTopicId: null,
      topicSearchQuery: '',
      colorScheme: scheme,
    });
    expect(bubbles.map((bubble) => bubble.fill)).toEqual(['#ff0000', 'rgb(85, 0, 170)']);
  });
});

describe('relaxTopicPositions (issue 189)', () => {
  const required = (a: { radius: number }, b: { radius: number }) =>
    Math.max(Math.max(a.radius, b.radius) + 0.35 * Math.min(a.radius, b.radius), 26);
  const hiddenPairs = (
    items: { id: number; radius: number }[],
    positions: Map<number, { x: number; y: number }>,
  ) =>
    items.flatMap((a, i) =>
      items.slice(i + 1).flatMap((b) => {
        const pa = positions.get(a.id)!;
        const pb = positions.get(b.id)!;
        return Math.hypot(pa.x - pb.x, pa.y - pb.y) < required(a, b) - 0.5 ? [[a.id, b.id]] : [];
      }),
    );

  it('pulls a covered bubble out until its centre is visible, moving the smaller one more', () => {
    const items = [
      { id: 6, x: 500, y: 250, radius: 40 },
      { id: 7, x: 505, y: 250, radius: 25 },
      { id: 1, x: 900, y: 500, radius: 20 },
    ];
    const positions = relaxTopicPositions(items);

    expect(hiddenPairs(items, positions)).toEqual([]);
    const big = positions.get(6)!;
    const small = positions.get(7)!;
    expect(Math.hypot(big.x - 500, big.y - 250)).toBeLessThan(
      Math.hypot(small.x - 505, small.y - 250),
    );
    // A bubble with no neighbours stays where the projection put it.
    expect(positions.get(1)).toEqual({ x: 900, y: 500 });
    // Partial overlap remains: the bubbles are not pushed fully apart.
    expect(Math.hypot(big.x - small.x, big.y - small.y)).toBeLessThan(40 + 25);
  });

  it('splits bubbles at exactly the same spot the same way every time', () => {
    const items = [
      { id: 2, x: 300, y: 300, radius: 30 },
      { id: 9, x: 300, y: 300, radius: 30 },
    ];
    const first = relaxTopicPositions(items);
    expect(hiddenPairs(items, first)).toEqual([]);
    expect(relaxTopicPositions(items)).toEqual(first);
  });

  it('leaves no bubble hidden in a crowded layout', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const items = Array.from({ length: 200 }, (_, id) => ({
      id,
      x: 400 + random() * 200,
      y: 200 + random() * 150,
      radius: 10 + 40 * Math.sqrt(random()),
    }));

    expect(hiddenPairs(items, relaxTopicPositions(items))).toEqual([]);
  });

  it('lays out thousands of Topics quickly, hiding almost none', () => {
    // A run with 2,238 Topics took 46 s to lay out and froze the app: every
    // pair was compared on every one of up to 3,240 passes.
    let seed = 11;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const items = Array.from({ length: 2000 }, (_, id) => ({
      id,
      x: random() * 1000,
      y: random() * 550,
      // Mostly small Topics, as with a low Min topic size.
      radius: 10 + 40 * Math.sqrt(random() ** 6),
    }));

    const started = performance.now();
    const positions = relaxTopicPositions(items);
    const elapsed = performance.now() - started;

    // Generous for slow CI machines; the old layout took tens of seconds.
    expect(elapsed).toBeLessThan(4000);
    expect(hiddenPairs(items, positions).length).toBeLessThan(items.length / 100);
    expect(relaxTopicPositions(items)).toEqual(positions);
  });
});
