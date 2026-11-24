import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { useProjectFileDrop } from './useProjectFileDrop';
import { DATA_BLOCK_TRANSFER, useInputDestinations } from '@/features/tools/common/inputDestinations';
const native = vi.hoisted(() => ({
  listen: vi.fn(),
  stop: vi.fn(),
  receive: undefined as
    | undefined
    | ((event: {
        payload:
          | { type: 'enter' | 'drop' | 'over'; position: { x: number; y: number }; paths: string[] }
          | { type: 'leave' };
      }) => void),
}));
vi.mock('@/lib/isTauri', () => ({ isTauri: () => true }));
vi.mock('@/lib/isMacOSDesktop', () => ({ isMacOSDesktop: () => true }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ scaleFactor: async () => 2 }),
}));
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    size: async () => ({ width: 2048, height: 1536 }),
    onDragDropEvent: native.listen,
  }),
}));
function Harness({ onDrop }: { onDrop: (paths: string[]) => void }) {
  useProjectFileDrop(onDrop);
  return (
    <>
      <div data-project-file-drop="loader" data-testid="loader">
        <span>Local</span>
      </div>
      <div data-project-file-drop="graph" data-testid="graph">
        Graph
      </div>
      <div data-testid="overlay">Overlay</div>
      <div data-input-destination="input" data-testid="input">Input</div>
    </>
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  useInputDestinations.setState({ destinations: [], dragged: null, hovered: null, dropHandled: false });
  native.listen.mockImplementation((receive: typeof native.receive) => {
    native.receive = receive;
    return Promise.resolve(native.stop);
  });
});

it('routes a native Data Block drop to its selector even when WebKit omits the DOM drop', async () => {
  const imported = vi.fn();
  const added = vi.fn(() => []);
  render(<Harness onDrop={imported} />);
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: () => screen.getByTestId('input'),
  });
  useInputDestinations.setState({
    dragged: { base: 'project', target: { schema: 'data', name: 'documents' } },
    destinations: [{ id: 'input', base: 'project', tool: 'filter', label: 'Input', add: added }],
  });
  fireEvent.dragStart(screen.getByTestId('graph'), { dataTransfer: { types: [DATA_BLOCK_TRANSFER] } });
  await act(async () => {
    native.receive?.({ payload: { type: 'enter', position: { x: 120, y: 80 }, paths: [] } });
    native.receive?.({ payload: { type: 'over', position: { x: 120, y: 80 }, paths: [] } });
  });
  expect(useInputDestinations.getState().hovered).toBe('input');
  // The source's DOM dragend may run before the native drop reaches JavaScript.
  useInputDestinations.setState({ dragged: null });
  fireEvent.dragEnd(screen.getByTestId('graph'));
  await act(async () => {
    native.receive?.({ payload: { type: 'drop', position: { x: 120, y: 80 }, paths: [] } });
    native.receive?.({ payload: { type: 'leave' } });
  });
  expect(added).toHaveBeenCalledExactlyOnceWith([{ schema: 'data', name: 'documents' }]);
  expect(imported).not.toHaveBeenCalled();
});

it.each(['dom-drop', 'leave', 'wrong-project', 'full', 'unmounted'])(
  'does not add a native Data Block twice or to an invalid selector: %s', async (reason) => {
    const imported = vi.fn();
    const added = vi.fn(() => []);
    render(<Harness onDrop={imported} />);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => screen.getByTestId('input'),
    });
    useInputDestinations.setState({
      dragged: { base: 'project', target: { schema: 'data', name: 'documents' } },
      destinations: [{ id: 'input', base: reason === 'wrong-project' ? 'other' : 'project',
        tool: 'filter', label: 'Input', add: added, accepts: () => reason !== 'full' }],
    });
    fireEvent.dragStart(screen.getByTestId('graph'), { dataTransfer: { types: [DATA_BLOCK_TRANSFER] } });
    if (reason === 'dom-drop') fireEvent.drop(screen.getByTestId('input'));
    if (reason === 'unmounted') useInputDestinations.setState({ destinations: [] });
    await act(async () => {
      if (reason === 'leave') native.receive?.({ payload: { type: 'leave' } });
      native.receive?.({ payload: { type: 'drop', position: { x: 120, y: 80 }, paths: [] } });
    });
    expect(added).not.toHaveBeenCalled();
    expect(imported).not.toHaveBeenCalled();
  },
);
it('routes each accepted native drop once, maps coordinates, and ignores overlays even when a leave follows a drop', async () => {
  const dropped = vi.fn();
  const { unmount } = render(<Harness onDrop={dropped} />);
  const at = vi.fn().mockReturnValue(screen.getByText('Local'));
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: at });
  await act(async () => {
    native.receive?.({ payload: { type: 'enter', position: { x: 120, y: 80 }, paths: ['/tmp/a.csv'] } });
    expect(document.body).toHaveAttribute('data-file-drag', 'true');
    native.receive?.({ payload: { type: 'over', position: { x: 120, y: 80 }, paths: [] } });
  });
  expect(at).toHaveBeenLastCalledWith(120, 80);
  expect(screen.getByTestId('loader')).toHaveAttribute('data-file-hover', 'true');
  await act(async () => {
    native.receive?.({
      payload: { type: 'drop', position: { x: 120, y: 80 }, paths: ['/tmp/a.csv'] },
    });
    native.receive?.({ payload: { type: 'leave' } });
  });
  expect(dropped).toHaveBeenCalledExactlyOnceWith(['/tmp/a.csv']);
  expect(document.body).not.toHaveAttribute('data-file-drag');
  expect(screen.getByTestId('loader')).not.toHaveAttribute('data-file-hover');
  at.mockReturnValue(screen.getByTestId('overlay'));
  await act(async () => {
    native.receive?.({
      payload: { type: 'drop', position: { x: 120, y: 80 }, paths: ['/tmp/b.csv'] },
    });
  });
  expect(dropped).toHaveBeenCalledTimes(1);
  unmount();
  expect(native.stop).toHaveBeenCalledOnce();
});
it('routes recent-file drags to either surface with no import outside them', async () => {
  const dropped = vi.fn();
  render(<Harness onDrop={dropped} />);
  const dataTransfer = { types: ['application/x-wordflow-file'], getData: () => '/tmp/recent.csv' };
  fireEvent.drop(screen.getByTestId('graph'), { dataTransfer });
  fireEvent.drop(screen.getByTestId('loader'), { dataTransfer });
  fireEvent.drop(screen.getByTestId('overlay'), { dataTransfer });
  await waitFor(() => expect(dropped).toHaveBeenCalledTimes(2));
});

it('ignores native drops without file paths so internal graph drags do not activate Data Loader', async () => {
  const dropped = vi.fn();
  render(<Harness onDrop={dropped} />);
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: () => screen.getByTestId('graph'),
  });
  await act(async () => {
    native.receive?.({ payload: { type: 'enter', position: { x: 120, y: 80 }, paths: [] } });
    native.receive?.({ payload: { type: 'over', position: { x: 120, y: 80 }, paths: [] } });
  });
  expect(screen.getByTestId('graph')).not.toHaveAttribute('data-file-hover');
  await act(async () => {
    native.receive?.({ payload: { type: 'drop', position: { x: 120, y: 80 }, paths: [] } });
  });
  expect(dropped).not.toHaveBeenCalled();
  expect(screen.getByTestId('graph')).not.toHaveAttribute('data-file-hover');
});
