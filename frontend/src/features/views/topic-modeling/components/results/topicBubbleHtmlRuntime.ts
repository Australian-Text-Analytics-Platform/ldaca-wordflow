/** One topic as the Topic Modelling interactive HTML download shows it (issue 279). */
interface TopicBubbleHtmlTopic {
  id: number;
  /** The name given to this Topic, or a hint ("includes Sleep"). */
  name: string | null;
  hint: string | null;
  /** Representative words in the app's order, with their counts. */
  words: { word: string; count: number }[];
  /** The size chips the app's hover card shows (issue 280). */
  sizes: {
    kind: 'groups' | 'corpora';
    chips: { text: string; color: string; textColor: string; title?: string; muted?: boolean }[];
    total: number | null | undefined;
  } | null;
}

/** One Colour by value as the downloaded legend and the colouring rule read it. */
interface TopicBubbleHtmlColourGroup {
  label: string;
  color: string;
  documentCount: number;
  /** Left out of the colouring; a click on its legend entry changes this. */
  excluded: boolean;
}

/** What `colourTopicByGroups` gives for one Topic. */
interface TopicBubbleHtmlColouring {
  fill: string | null;
  opacity: number;
}

export interface TopicBubbleHtmlPayload {
  topics: TopicBubbleHtmlTopic[];
  /**
   * Bubbles coloured by a column: its values in legend order, each Topic's
   * counts per value, and the colour of a Topic with none of the values.
   * Absent when bubbles carry the Data Block colours.
   */
  colouring?: {
    groups: TopicBubbleHtmlColourGroup[];
    counts: Record<string, number[]>;
    fallback: string;
  } | null;
  /** The topic search text when the file was made. */
  query: string;
  width: number;
  height: number;
}

/**
 * Wires up the downloaded bubble chart: the filter box fades topics whose
 * words do not match (the app's own matcher, embedded), a hover card shows a
 * topic's words sized by count and its sizes, and the chart pans (drag) and
 * zooms (wheel). With bubbles coloured by a column, a click on a legend value
 * leaves it out of the colouring or brings it back, as in the app. Self-contained on purpose: the download embeds this
 * function's source and calls it with the payload, the app's topic
 * matcher (`matchTopicWords` over `matchChecklistOption`) and the app's
 * colouring rule (`colourTopicByGroups`), so it must not use anything outside
 * its body.
 */
export function runTopicBubbleHtml(
  payload: TopicBubbleHtmlPayload,
  match: (words: string[], query: string) => boolean,
  colour?: (
    groups: readonly TopicBubbleHtmlColourGroup[],
    counts: readonly number[],
  ) => TopicBubbleHtmlColouring,
): void {
  const FADED = '0.18';
  const MIN_FONT = 11;
  const MAX_FONT = 22;
  const svg = document.querySelector<SVGSVGElement>('#chart svg');
  const input = document.querySelector<HTMLInputElement>('#filter');
  const status = document.querySelector<HTMLElement>('#filter-status');
  const card = document.querySelector<HTMLElement>('#card');
  if (!svg || !input || !status || !card) return;
  const topics = new Map(payload.topics.map((topic) => [String(topic.id), topic]));
  const groups = Array.from(svg.querySelectorAll<SVGGElement>('[data-topic-id]'));

  const applyFilter = () => {
    const query = input.value;
    let matched = 0;
    for (const group of groups) {
      const topic = topics.get(group.dataset.topicId ?? '');
      const isMatch = match(topic ? topic.words.map((entry) => entry.word) : [], query);
      if (isMatch) matched += 1;
      if (isMatch) group.removeAttribute('opacity');
      else group.setAttribute('opacity', FADED);
      // A faded topic ignores the pointer, so a matching one under it can be
      // hovered (issue 314).
      group.style.pointerEvents = isMatch ? '' : 'none';
    }
    status.textContent = query.trim()
      ? `${String(matched)} of ${String(groups.length)} topics match`
      : `${String(groups.length)} topics`;
  };
  input.value = payload.query;
  input.addEventListener('input', applyFilter);
  applyFilter();

  // Legend values: a click leaves the value out of the colouring, or brings
  // it back, and every bubble is coloured again by the app's own rule. The
  // picture starts as the app drew it, so nothing is recoloured until then.
  const colouring = payload.colouring ?? null;
  const legendButtons = Array.from(document.querySelectorAll<HTMLElement>('[data-colour-group]'));
  const showLegendState = () => {
    for (const button of legendButtons) {
      const value = colouring?.groups[Number(button.dataset.colourGroup)];
      if (!value) continue;
      button.setAttribute('aria-pressed', value.excluded ? 'false' : 'true');
      button.title = value.excluded
        ? `Colour the bubbles by ${value.label} again`
        : `Leave ${value.label} out of the colouring`;
    }
  };
  if (colouring && colour) {
    const recolour = () => {
      for (const group of groups) {
        const counts = colouring.counts[group.dataset.topicId ?? ''];
        const circle = group.querySelector('[data-topic-fill]');
        if (!counts || !circle) continue;
        const result = colour(colouring.groups, counts);
        circle.setAttribute('fill', result.fill ?? colouring.fallback);
        circle.setAttribute('fill-opacity', String(result.opacity));
      }
    };
    for (const button of legendButtons) {
      button.addEventListener('click', () => {
        const value = colouring.groups[Number(button.dataset.colourGroup)];
        if (!value) return;
        value.excluded = !value.excluded;
        recolour();
        showLegendState();
      });
    }
    showLegendState();
  }

  const showCard = (group: SVGGElement, event: MouseEvent) => {
    const topic = topics.get(group.dataset.topicId ?? '');
    if (!topic) return;
    // Font size follows the square root of the count, as in the app's cloud.
    const roots = topic.words.map((entry) => Math.sqrt(Math.max(0, entry.count)));
    const low = Math.min(...roots);
    const high = Math.max(...roots);
    card.replaceChildren();
    const title = document.createElement('div');
    title.className = 'card-title';
    const label = topic.id < 0 ? 'Ungrouped' : `Topic ${String(topic.id)}`;
    // A named Topic reads "Sleep T5", as in the app's card.
    title.textContent = topic.name ?? label;
    if (topic.name) {
      const short = document.createElement('span');
      short.className = 'card-short';
      short.textContent = `T${String(topic.id)}`;
      title.append(' ', short);
    }
    const hint = document.createElement('div');
    hint.className = 'card-hint';
    hint.textContent = topic.hint ?? '';
    const words = document.createElement('div');
    words.className = 'card-words';
    topic.words.forEach((entry, index) => {
      const span = document.createElement('span');
      const share = high > low ? ((roots[index] ?? low) - low) / (high - low) : 1;
      span.style.fontSize = `${String(Math.round(MIN_FONT + share * (MAX_FONT - MIN_FONT)))}px`;
      span.textContent = entry.word;
      span.title = `${entry.word}: ${String(entry.count)}`;
      words.append(span);
    });
    // The same chips as the app's card: one per colour-by value, or one per
    // Data Block joined by "+", then "= total".
    const sizes = document.createElement('div');
    sizes.className = 'card-sizes';
    topic.sizes?.chips.forEach((chip, index) => {
      if (index > 0 && topic.sizes?.kind === 'corpora') {
        const plus = document.createElement('span');
        plus.className = 'card-sum';
        plus.textContent = '+';
        sizes.append(plus);
      }
      const span = document.createElement('span');
      // A value left out of the colouring keeps its count, greyed; the legend
      // may have changed which values those are since the file was made.
      const muted =
        topic.sizes?.kind === 'groups' && colouring
          ? (colouring.groups[index]?.excluded ?? false)
          : (chip.muted ?? false);
      span.className = muted ? 'card-chip card-chip-muted' : 'card-chip';
      if (!muted) {
        span.style.background = chip.color;
        span.style.color = chip.textColor;
      }
      span.textContent = chip.text;
      if (chip.title) span.title = muted ? `${chip.title}. Left out of the colouring.` : chip.title;
      sizes.append(span);
    });
    if (topic.sizes) {
      const sum = document.createElement('span');
      sum.className = 'card-sum';
      sum.textContent = `= ${String(topic.sizes.total ?? '')}`;
      sizes.append(sum);
    }
    card.append(title, ...(topic.hint ? [hint] : []), words, sizes);
    card.hidden = false;
    const margin = 14;
    const left = Math.min(event.clientX + margin, window.innerWidth - card.offsetWidth - margin);
    const top = Math.min(event.clientY + margin, window.innerHeight - card.offsetHeight - margin);
    card.style.left = `${String(Math.max(margin, left))}px`;
    card.style.top = `${String(Math.max(margin, top))}px`;
  };
  for (const group of groups) {
    group.style.cursor = 'pointer';
    group.addEventListener('mousemove', (event) => {
      showCard(group, event);
    });
    group.addEventListener('mouseleave', () => {
      card.hidden = true;
    });
  }

  // Pan and zoom by changing the viewBox.
  const view = { x: 0, y: 0, width: payload.width, height: payload.height };
  const applyView = () => {
    svg.setAttribute(
      'viewBox',
      `${String(view.x)} ${String(view.y)} ${String(view.width)} ${String(view.height)}`,
    );
  };
  applyView();
  // Wheel: with the platform's zoom key (Command on a Mac, Control elsewhere)
  // it zooms about the pointer; otherwise it pans the chart while the chart
  // is larger than its view, and scrolls the page when it is not (issue 303).
  const zoomKeyHeld = (event: WheelEvent) =>
    /Mac|iPhone|iPad/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
  const clampView = () => {
    const maxX = payload.width - view.width;
    const maxY = payload.height - view.height;
    view.x = Math.min(Math.max(view.x, Math.min(0, maxX)), Math.max(0, maxX));
    view.y = Math.min(Math.max(view.y, Math.min(0, maxY)), Math.max(0, maxY));
  };
  svg.addEventListener(
    'wheel',
    (event) => {
      const rect = svg.getBoundingClientRect();
      // A box without layout (not yet painted) falls back to the chart size.
      const box = {
        left: rect.left,
        top: rect.top,
        width: rect.width || payload.width,
        height: rect.height || payload.height,
      };
      if (zoomKeyHeld(event)) {
        event.preventDefault();
        const factor = event.deltaY < 0 ? 0.9 : 1 / 0.9;
        const px = view.x + ((event.clientX - box.left) / box.width) * view.width;
        const py = view.y + ((event.clientY - box.top) / box.height) * view.height;
        view.width = Math.min(payload.width, view.width * factor);
        view.height = Math.min(payload.height, view.height * factor);
        view.x = px - ((event.clientX - box.left) / box.width) * view.width;
        view.y = py - ((event.clientY - box.top) / box.height) * view.height;
        clampView();
        applyView();
        return;
      }
      const zoomedIn = view.width < payload.width - 0.5 || view.height < payload.height - 0.5;
      if (!zoomedIn) return; // the page scrolls as usual
      event.preventDefault();
      view.x += (event.deltaX / box.width) * view.width;
      view.y += (event.deltaY / box.height) * view.height;
      clampView();
      applyView();
    },
    { passive: false },
  );
  let drag: { x: number; y: number } | null = null;
  svg.addEventListener('pointerdown', (event) => {
    // A drag moves the chart, not a text selection across the page.
    event.preventDefault();
    drag = { x: event.clientX, y: event.clientY };
    svg.setPointerCapture(event.pointerId);
  });
  svg.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const box = svg.getBoundingClientRect();
    view.x -= ((event.clientX - drag.x) / box.width) * view.width;
    view.y -= ((event.clientY - drag.y) / box.height) * view.height;
    drag = { x: event.clientX, y: event.clientY };
    // A drag stays within the chart's edges, as zooming does (issue 556).
    clampView();
    applyView();
  });
  svg.addEventListener('pointerup', () => {
    drag = null;
  });
  // Zoom buttons (issue 556): about the middle of what is shown.
  const zoomBy = (factor: number) => {
    const middleX = view.x + view.width / 2;
    const middleY = view.y + view.height / 2;
    view.width = Math.min(payload.width, view.width * factor);
    view.height = Math.min(payload.height, view.height * factor);
    view.x = middleX - view.width / 2;
    view.y = middleY - view.height / 2;
    clampView();
    applyView();
  };
  document.querySelector('#zoom-in')?.addEventListener('click', () => {
    zoomBy(0.8);
  });
  document.querySelector('#zoom-out')?.addEventListener('click', () => {
    zoomBy(1 / 0.8);
  });
  document.querySelector('#reset')?.addEventListener('click', () => {
    view.x = 0;
    view.y = 0;
    view.width = payload.width;
    view.height = payload.height;
    applyView();
  });
}
