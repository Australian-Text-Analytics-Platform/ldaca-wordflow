import type { TrendsRequest } from '@/features/tools/plots/api';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { getInstanceByDom, setPlatformAPI } from 'echarts/core';
import { afterEach, expect, it, vi } from 'vite-plus/test';
import { captureChart } from '../common/captureChart';
import { PlotChart } from './PlotChart';
import { buildPlot, type PlotDisplay } from './plotModel';

vi.mock('@/features/theme/themeRuntime', () => ({ useActiveTheme: () => 'light' }));

setPlatformAPI({ measureText: (text) => ({ width: text.length * 7 }) });
afterEach(() => vi.restoreAllMocks());

it.each([
  { style: 'line' as const, smooth: true },
  { style: 'line' as const, smooth: false },
  { style: 'area' as const, smooth: true },
  { style: 'area' as const, smooth: false },
])(
  'keeps $style paths visible through hover, keyboard inspection, selection, zoom and legend redraws (smooth: $smooth)',
  async ({ style, smooth }) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(700);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(460);
    const request: TrendsRequest = {
      source: { schema: 'data', name: 'survey' },
      axis: 'day',
      groups: ['topic'],
      measure: 'count',
      value: null,
      interval: { type: 'time', unit: 'day', step: 1 },
      timezone: 'UTC',
    };
    const display: PlotDisplay = {
      style,
      smooth,
      normalize: false,
      uncased: false,
      minimum_rows: 0,
      order: 'total',
      year: 2026,
      nonnegative: true,
    };
    const rows = ['A', 'B', 'C'].flatMap((group, g) =>
      Array.from({ length: 8 }, (_, i) => ({
        group_key: JSON.stringify([group]),
        interval_key: `2026-10-${String(i + 10)} 00:00:00`,
        axis_value: `2026-10-${String(i + 10)} 00:00:00`,
        value: (i + 1) * (g + 1),
        row_count: i + 1,
      })),
    );
    const select = vi.fn();
    const chart = (hidden: string[], intervals: string[] = []) => {
      const model = buildPlot('trends', request, rows, display, {
        hidden,
        intervals,
        cells: [],
        rows: [],
        transitions: [],
      });
      return (
        <PlotChart
          option={model.option}
          points={model.points}
          height={460}
          rectangular={false}
          intervals
          cartesian
          onSelect={select}
        />
      );
    };
    const { container, rerender } = render(chart([]));
    const lines = () =>
      [...container.querySelectorAll('svg path')].filter(
        (p) =>
          Number(p.getAttribute('stroke-width')) >= 2 &&
          p.getAttribute('stroke-opacity') !== '0' &&
          !p.hasAttribute('transform') &&
          p.getAttribute('fill') === 'none' &&
          (p.getAttribute('d')?.length ?? 0) > 40 &&
          !/NaN/.test(p.getAttribute('d') ?? '') &&
          !['transparent', 'none'].includes(p.getAttribute('stroke') ?? 'none'),
      );
    expect(lines()).toHaveLength(3);
    const host = screen.getByRole('application');
    const instance = getInstanceByDom(host)!;
    const hover = async (count: number) => {
      for (let repeat = 0; repeat < 2; repeat++) {
        await act(async () => {
          instance.dispatchAction({ type: 'highlight', seriesIndex: 0, dataIndex: 2 });
          instance.getZr().flush();
        });
        expect(lines()).toHaveLength(count);
        await act(async () => {
          instance.dispatchAction({ type: 'downplay', seriesIndex: 0, dataIndex: 2 });
          instance.getZr().flush();
        });
        expect(lines()).toHaveLength(count);
      }
    };
    await hover(3);
    fireEvent.keyDown(host, { key: 'ArrowRight' });
    expect(lines()).toHaveLength(3);
    fireEvent.keyDown(host, { key: 'Enter' });
    expect(select).toHaveBeenCalledWith(['2026-10-11 00:00:00'], false, false);
    rerender(chart([], ['2026-10-11 00:00:00']));
    const filledDots = () =>
      [...container.querySelectorAll('svg path[transform]')].filter(
        (path) =>
          path.getAttribute('d')?.startsWith('M1 0A1') &&
          !['none', '#fff', '#ffffff', 'white'].includes(path.getAttribute('fill') ?? 'none'),
      );
    expect(filledDots()).toHaveLength(3);
    await hover(3);
    const svg = container.querySelector('svg');
    rerender(chart(['["B"]']));
    expect(container.querySelector('svg')).toBe(svg);
    expect(lines()).toHaveLength(2);
    await hover(2);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in', exact: true }));
    rerender(chart([]));
    expect(filledDots()).toHaveLength(0);
    await hover(3);
    rerender(chart(['["A"]', '["B"]', '["C"]']));
    expect(lines()).toHaveLength(0);
    rerender(chart([]));
    expect(lines()).toHaveLength(3);
  },
);

it('zooms the mounted Heatmap, preserves zoom on selection redraw, and resets', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(850);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  const { getInstanceByDom } = await import('echarts/core');
  const request = {
    source: { schema: 'data', name: 'survey' },
    row: 'topic',
    column: 'region',
    measure: 'count' as const,
    value: null,
  };
  const display: PlotDisplay = {
    style: 'line',
    smooth: true,
    normalize: false,
    uncased: false,
    minimum_rows: 0,
    order: 'total',
    year: 2026,
    nonnegative: true,
  };
  const rows = Array.from({ length: 8 }, (_, i) => ({
    category_key: JSON.stringify([`Topic ${i}`]),
    column_key: JSON.stringify([`Region ${i}`]),
    cell_key: JSON.stringify([`Topic ${i}`, `Region ${i}`]),
    value: i + 1,
    row_count: i + 1,
  }));
  const chart = (cells: string[]) => {
    const model = buildPlot('heatmap', request, rows, display, {
      hidden: [],
      intervals: [],
      rows: [],
      transitions: [],
      cells,
    });
    return (
      <PlotChart
        option={model.option}
        points={model.points}
        height={600}
        rectangular
        intervals={false}
        cartesian
        onSelect={vi.fn()}
      />
    );
  };
  const { rerender } = render(chart([]));
  const host = screen.getByRole('application');
  const instance = getInstanceByDom(host);
  const zoom = () => instance?.getOption().dataZoom as { start: number; end: number }[];
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in', exact: true }));
  expect(zoom()[0]?.start).toBeGreaterThan(0);
  expect(zoom()[0]?.end).toBeLessThan(100);
  const before = zoom().map(({ start, end }) => ({ start, end }));
  rerender(chart(['["Topic 2","Region 2"]']));
  expect(zoom().map(({ start, end }) => ({ start, end }))).toEqual(before);
  fireEvent.click(screen.getByRole('button', { name: 'Reset zoom', exact: true }));
  expect(zoom()[0]).toMatchObject({ start: 0, end: 100 });
  fireEvent.click(screen.getByRole('button', { name: 'Select range' }));
  expect(screen.getByRole('button', { name: 'Select range' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Zoom area' }));
  expect(screen.getByRole('button', { name: 'Select range' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect(screen.getByRole('button', { name: 'Zoom area' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.keyDown(host, { key: 'Escape' });
  expect(screen.getByRole('button', { name: 'Zoom area' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

it('lays calendars out in columns and inspects the same date without selecting', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
  const model = buildPlot(
    'trends',
    {
      source: { schema: 'data', name: 'survey' },
      axis: 'day',
      groups: ['group'],
      measure: 'mean',
      value: 'score',
      interval: { type: 'time', unit: 'day', step: 1 },
      timezone: 'UTC',
    },
    ['A', 'B'].flatMap((group, index) => [
      {
        group_key: JSON.stringify([group]),
        interval_key: '2026-10-17',
        axis_value: '2026-10-17',
        value: index ? null : 0,
        row_count: 1,
      },
      {
        group_key: JSON.stringify([group]),
        interval_key: '2026-10-18',
        axis_value: '2026-10-18',
        value: 2,
        row_count: 1,
      },
    ]),
    {
      style: 'calendar',
      smooth: true,
      normalize: false,
      uncased: false,
      minimum_rows: 0,
      order: 'total',
      year: 2026,
      nonnegative: true,
    },
    { hidden: [], intervals: [], cells: [], rows: [], transitions: [] },
    700,
  );
  const calendars = model.option.calendar as { left: number; top: number; range: string[] }[];
  expect(calendars[0]?.top).toBe(calendars[1]?.top);
  expect(calendars[0]?.left).toBeLessThan(calendars[1]!.left);
  expect(calendars[0]?.range).toEqual(['2026-10-01', '2026-10-31']);
  const select = vi.fn();
  render(
    <PlotChart
      option={model.option}
      points={model.points}
      height={model.height}
      minimumWidth={model.minimumWidth}
      rectangular={false}
      intervals
      cartesian={false}
      onSelect={select}
    />,
  );
  const host = screen.getByRole('application');
  fireEvent.keyDown(host, { key: 'Home' });
  expect(screen.getAllByRole('tooltip')).toHaveLength(2);
  expect(screen.getAllByText(/Outside the observed date range/)).toHaveLength(2);
  for (let i = 0; i < 16; i++) fireEvent.keyDown(host, { key: 'ArrowRight' });
  expect(screen.getByText(/No usable measurement/)).toBeInTheDocument();
  expect(select).not.toHaveBeenCalled();
  fireEvent.keyDown(host, { key: 'Enter' });
  expect(select).toHaveBeenCalledWith(['2026-10-17'], false, false);
  fireEvent.blur(host);
  expect(screen.queryAllByRole('tooltip')).toHaveLength(0);
  const chartElement = screen.getByTestId('plot-chart');
  const figure = captureChart(chartElement as HTMLDivElement);
  expect(figure.textContent).toContain('2');
  expect(figure.textContent).toContain('0');
  expect(figure.textContent).not.toContain('Outside the observed date range');
});

it('draws an x-axis selection band and selects intervals independently of their y values', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(700);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(460);
  const model = buildPlot(
    'trends',
    {
      source: { schema: 'data', name: 'range' },
      axis: 'x',
      groups: [],
      measure: 'mean',
      value: 'y',
      interval: { type: 'numeric', width: '1', origin: null },
      timezone: 'UTC',
    },
    Array.from({ length: 6 }, (_, x) => ({
      interval_key: String(x),
      axis_value: String(x),
      group_key: '[]',
      value: x + 1,
      row_count: 1,
    })),
    {
      style: 'line',
      smooth: false,
      normalize: false,
      uncased: false,
      minimum_rows: 0,
      order: 'total',
      year: 2026,
      nonnegative: true,
    },
    { hidden: [], intervals: [], cells: [], rows: [], transitions: [] },
  );
  const select = vi.fn();
  const { container } = render(
    <PlotChart
      option={model.option}
      points={model.points}
      height={460}
      rectangular={false}
      intervals
      cartesian
      onSelect={select}
    />,
  );
  const instance = getInstanceByDom(screen.getByRole('application'))!;
  fireEvent.click(screen.getByRole('button', { name: 'Select range' }));
  expect(
    (instance.getOption().dataZoom as { moveOnMouseMove?: boolean }[])[0]?.moveOnMouseMove,
  ).toBe(false);
  const nativeEvent = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
  const from = instance.convertToPixel({ gridIndex: 0 }, [0.5, 5.5]);
  const to = instance.convertToPixel({ gridIndex: 0 }, [2.5, 5.4]);
  await act(async () => {
    instance
      .getZr()
      .trigger('mousedown', { offsetX: from[0], offsetY: from[1], event: nativeEvent });
    instance.getZr().trigger('mousemove', { offsetX: to[0], offsetY: to[1], event: nativeEvent });
  });
  const overlay = container.querySelector('.pointer-events-none.absolute.z-10') as HTMLElement;
  expect(overlay).toBeTruthy();
  expect(parseFloat(overlay.style.height)).toBeGreaterThan(200);
  expect(parseFloat(overlay.style.top)).toBeLessThan(from[1]);
  await act(async () => {
    instance
      .getZr()
      .trigger('mouseup', { offsetX: to[0], offsetY: to[1], event: { shiftKey: false } });
  });
  expect(select).toHaveBeenCalledWith(['1', '2'], false, true);
  const point = instance.convertToPixel({ gridIndex: 0 }, [4, 5]);
  await act(async () => {
    const event = { offsetX: point[0], offsetY: point[1], event: nativeEvent };
    instance.getZr().trigger('mousedown', event);
    instance.getZr().trigger('mouseup', event);
    instance.getZr().trigger('click', event);
  });
  expect(select).toHaveBeenLastCalledWith(['4'], false, false);
  await act(async () => {
    instance
      .getZr()
      .trigger('mousedown', { offsetX: from[0], offsetY: from[1], event: nativeEvent });
    instance.getZr().trigger('mousemove', { offsetX: to[0], offsetY: to[1], event: nativeEvent });
    instance.getZr().trigger('mouseup', {
      offsetX: to[0],
      offsetY: to[1],
      event: { ...nativeEvent, shiftKey: true },
    });
  });
  expect(select).toHaveBeenLastCalledWith(['1', '2'], true, true);
});
