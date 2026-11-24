import { useEffect, useEffectEvent } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { isTauri } from '@/lib/isTauri';
import { isMacOSDesktop } from '@/lib/isMacOSDesktop';
import { reportProjectError } from './projectErrors';
import { useInputDestinations } from '@/features/tools/common/inputDestinations';
import { showFileDropGuides } from '@/lib/externalFileDropGuard';

/** One window-level owner routes native drags and browser file drops. */
export function useProjectFileDrop(
  onDrop: (paths: string[]) => void,
  onBrowserDrop?: (files: File[], entries?: FileSystemEntry[]) => void,
) {
  const receive = useEffectEvent(onDrop);
  const receiveFiles = useEffectEvent((files: File[], entries: FileSystemEntry[]) =>
    onBrowserDrop?.(files, entries),
  );
  const browserEnabled = Boolean(onBrowserDrop);
  useEffect(() => {
    let disposed = false;
    let revision = 0;
    let highlighted: Element | null = null;
    let nativeFiles = false;
    let domDrops = 0;
    // WebKit may end the DOM drag before Tauri delivers its native drop event.
    let nodeDrag: ReturnType<typeof useInputDestinations.getState>['dragged'] = null;
    const stopNodeDrag = useInputDestinations.subscribe((state, previous) => {
      if (state.dragged && state.dragged !== previous.dragged) nodeDrag = state.dragged;
    });
    let unlisten: (() => void) | undefined;
    const targetAt = (target: EventTarget | null) =>
      target instanceof Element ? target.closest('[data-project-file-drop]') : null;
    const highlight = (target: Element | null) => {
      highlighted?.removeAttribute('data-file-hover');
      highlighted = target;
      highlighted?.setAttribute('data-file-hover', 'true');
    };
    const dragOver = (event: DragEvent) => {
      if (nativeFiles && event.dataTransfer?.types.includes('Files')) return;
      const browserFiles = browserEnabled && event.dataTransfer?.types.includes('Files');
      if (!event.dataTransfer?.types.includes('application/x-wordflow-file') && !browserFiles) {
        highlight(null);
        return;
      }
      const target = targetAt(event.target);
      highlight(target);
      if (target || browserFiles) event.preventDefault();
      if (browserFiles && event.dataTransfer)
        event.dataTransfer.dropEffect = target ? 'copy' : 'none';
    };
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) highlight(null);
    };
    const end = () => {
      showFileDropGuides(document, false);
      highlight(null);
      useInputDestinations.setState({ hovered: null });
    };
    const drop = (event: DragEvent) => {
      showFileDropGuides(document, false);
      highlight(null);
      // A DOM drop already handled by the selector must not be added again natively.
      nodeDrag = null;
      domDrops++;
      if (browserEnabled && event.dataTransfer?.types.includes('Files')) {
        event.preventDefault();
        if (targetAt(event.target))
          receiveFiles(
            Array.from(event.dataTransfer.files),
            Array.from(event.dataTransfer.items ?? []).flatMap((item) => {
              const entry = item.webkitGetAsEntry?.();
              return entry ? [entry] : [];
            }),
          );
        return;
      }
      const path = event.dataTransfer?.getData('application/x-wordflow-file');
      if (path && targetAt(event.target)) {
        event.preventDefault();
        receive([path]);
      }
    };
    document.addEventListener('dragover', dragOver);
    document.addEventListener('dragleave', leave);
    document.addEventListener('dragend', end);
    document.addEventListener('drop', drop);
    if (isTauri()) {
      const webview = getCurrentWebview();
      void webview
        .onDragDropEvent((event) => {
          const current = ++revision;
          const payload = event.payload;
          if (disposed) return;
          if (payload.type === 'leave') {
            document.body.setAttribute('data-drag-outside', 'true');
            showFileDropGuides(document, false);
            nativeFiles = false;
            nodeDrag = null;
            useInputDestinations.setState({ hovered: null });
            highlight(null);
            return;
          }
          document.body.removeAttribute('data-drag-outside');
          if (payload.type === 'enter') nativeFiles = payload.paths.length > 0;
          const acceptsFiles = payload.type === 'drop' ? payload.paths.length > 0 : nativeFiles;
          showFileDropGuides(document, acceptsFiles && payload.type !== 'drop');
          const block = acceptsFiles ? null : nodeDrag;
          const previousDomDrops = domDrops;
          if (acceptsFiles) nodeDrag = null;
          if (!acceptsFiles && !block) {
            highlight(null);
            return;
          }
          // Wry reports AppKit points on macOS and physical pixels on Windows.
          void Promise.all([
            webview.size(),
            isMacOSDesktop() ? getCurrentWindow().scaleFactor() : 1,
          ])
            .then(([size, scale]) => {
              if (disposed || (payload.type !== 'drop' && current !== revision)) return;
              const x = (payload.position.x * scale * window.innerWidth) / size.width;
              const y = (payload.position.y * scale * window.innerHeight) / size.height;
              // Hit testing excludes the Data View and dialogs covering either target.
              const element = document.elementFromPoint(x, y);
              if (block) {
                if (payload.type === 'drop' ? domDrops !== previousDomDrops : nodeDrag !== block) return;
                highlight(null);
                const state = useInputDestinations.getState();
                const destination = element?.closest('[data-input-destination]')?.getAttribute('data-input-destination');
                if (payload.type === 'drop') {
                  nodeDrag = null;
                  if (destination) state.drop(destination, JSON.stringify(block));
                  useInputDestinations.setState({ dragged: null, hovered: null });
                } else {
                  useInputDestinations.setState({ hovered: destination && state.dragged === block && state.canDrop(destination) ? destination : null });
                }
                return;
              }
              const target = targetAt(element);
              if (payload.type === 'drop') {
                nativeFiles = false;
                highlight(null);
                if (target && payload.paths.length) receive(payload.paths);
              } else highlight(target);
            })
            .catch((error: unknown) => {
              if (!disposed) reportProjectError(error);
            });
        })
        .then((stop) => {
          if (disposed) stop();
          else unlisten = stop;
        })
        .catch(reportProjectError);
    }
    return () => {
      disposed = true;
      unlisten?.();
      highlight(null);
      showFileDropGuides(document, false);
      document.body.removeAttribute('data-drag-outside');
      useInputDestinations.setState({ hovered: null });
      stopNodeDrag();
      document.removeEventListener('dragover', dragOver);
      document.removeEventListener('dragleave', leave);
      document.removeEventListener('dragend', end);
      document.removeEventListener('drop', drop);
    };
  }, [browserEnabled]);
}
