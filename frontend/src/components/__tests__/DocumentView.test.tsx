import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DocumentView from '@/components/DocumentView';
vi.mock('@/config/env', () => ({ APP_VERSION: '0.7.1' }));
vi.mock('sonner', () => ({ toast: vi.fn() }));
const target = {
  kind: 'tutorial' as const,
  key: 'index',
  file: 'tutorials/index.md',
  anchor: 'help-tutorial-index',
};
afterEach(() => vi.unstubAllGlobals());
describe('bundled Help', () => {
  it('loads only bundled Markdown and keeps ordinary external links', async () => {
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => '# Offline tutorial\n\n[Website](https://example.com)',
    });
    vi.stubGlobal('fetch', fetch);
    const view = render(<DocumentView docType="tutorial" target={target} />);
    expect(await screen.findByRole('heading', { name: 'Offline tutorial' })).toBeInTheDocument();
    expect(fetch.mock.calls[0]?.[0]).toBe(
      new URL('tutorials/index.md', window.location.href).toString(),
    );
    expect(screen.getByRole('heading', { name: 'Help' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Website' })).toHaveAttribute(
      'href',
      'https://example.com',
    );
    view.rerender(
      <DocumentView docType="tutorial" target={{ ...target, anchor: 'another-section' }} />,
    );
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  });
  it('rejects unbundled documents without fetching them', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    render(<DocumentView docType="tutorial" target={{ ...target, file: 'remote.md' }} />);
    expect(await screen.findByText('Bundled document is unavailable')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('resolves image paths from the bundled root', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue({ ok: true, text: async () => '![Chart](tutorials/assets/chart.png)' }),
    );
    render(<DocumentView docType="tutorial" target={target} />);
    expect(await screen.findByRole('img', { name: 'Chart' })).toHaveAttribute(
      'src',
      new URL('tutorials/assets/chart.png', window.location.href).toString(),
    );
  });
  it('scrolls an initial anchor once after loading with the measured header offset', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () => '<h2 id="help-tutorial-index">Start</h2>',
      }),
    );
    const view = render(<DocumentView docType="tutorial" target={target} />);
    const anchor = await screen.findByRole('heading', { name: 'Start' });
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(anchor.style.scrollMarginTop).toBe('calc(12px / var(--doc-zoom, 1))');
    fireEvent.resize(window);
    view.rerender(<DocumentView docType="tutorial" target={{ ...target }} />);
    expect(scroll).toHaveBeenCalledTimes(1);
    scroll.mockRestore();
  });
  it('routes zoom to the image and restores the same opener after Escape', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () =>
          '![Chart](chart.png)\n\n<img src="mark.png" alt="Mark" style="width: 1em">',
      }),
    );
    render(<DocumentView docType="tutorial" target={target} />);
    const opener = await screen.findByRole('button', { name: 'Enlarge image: Chart' });
    expect(screen.queryByRole('button', { name: 'Enlarge image: Mark' })).not.toBeInTheDocument();
    const desktopHandler = vi.fn();
    window.addEventListener('keydown', desktopHandler);
    const width = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
    const height = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
    try {
      fireEvent.keyDown(opener, { key: '=', metaKey: true });
      expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('110%');
      expect(screen.getByRole('button', { name: 'Enlarge image: Chart' })).toBe(opener);
      await user.click(opener);
      const viewer = screen.getByRole('dialog', { name: 'Chart' });
      const picture = within(viewer).getByRole('img', { name: 'Chart' });
      Object.defineProperties(picture, {
        naturalWidth: { value: 300 },
        naturalHeight: { value: 200 },
      });
      fireEvent.load(picture);
      expect(picture).toHaveStyle({ width: '300px' });
      fireEvent.keyDown(viewer, { key: '=', ctrlKey: true });
      expect(within(viewer).getByLabelText('Image magnification')).toHaveTextContent('125%');
      expect(picture).toHaveStyle({ width: '375px' });
      await user.click(within(viewer).getByRole('button', { name: 'Fit' }));
      expect(within(viewer).getByLabelText('Image magnification')).toHaveTextContent('100%');
      expect(desktopHandler).not.toHaveBeenCalled();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(opener).toHaveFocus());
      expect(screen.queryByRole('dialog', { name: 'Chart' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('110%');
    } finally {
      window.removeEventListener('keydown', desktopHandler);
      width.mockRestore();
      height.mockRestore();
    }
  });
  it('aborts obsolete bundled downloads', async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url, options) =>
          new Promise((_resolve, reject) => {
            const signal = options.signal as AbortSignal;
            signals.push(signal);
            signal.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError')),
            );
          }),
      ),
    );
    const view = render(<DocumentView docType="tutorial" target={target} />);
    view.rerender(
      <DocumentView
        docType="tutorial"
        target={{ ...target, file: 'tutorials/preprocessing.md' }}
      />,
    );
    expect(signals[0]?.aborted).toBe(true);
    view.unmount();
    expect(signals[1]?.aborted).toBe(true);
  });
});
