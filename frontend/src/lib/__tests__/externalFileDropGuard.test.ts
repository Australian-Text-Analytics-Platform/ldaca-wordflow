import { describe, expect, it, vi } from 'vite-plus/test';

import {
  blockUnhandledExternalFileDrop,
  installExternalFileDropGuard,
  isExternalFileDrag,
} from '../externalFileDropGuard';

function dragEvent(type: string, types?: string[]) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
  if (types) {
    Object.defineProperty(event, 'dataTransfer', {
      configurable: true,
      value: { types },
    });
  }
  return event;
}

describe('external file drop guard', () => {
  it.each([
    ['Files', true],
    ['application/x-wordflow-file', true],
    ['application/x-wordflow-data-block', false],
    ['text/plain', false],
  ])('shows file masks immediately only for %s drags', (type, accepted) => {
    const dispose = installExternalFileDropGuard(window);
    try {
      window.dispatchEvent(dragEvent('dragstart', [type]));
      expect(document.body.hasAttribute('data-file-drag')).toBe(accepted);
      window.dispatchEvent(dragEvent('dragend', [type]));
      expect(document.body).not.toHaveAttribute('data-file-drag');
    } finally { dispose(); }
  });

  it.each(['drop', 'blur', 'escape', 'leave', 'dispose'])('clears file masks on %s', (reason) => {
    const dispose = installExternalFileDropGuard(window);
    window.dispatchEvent(dragEvent('dragenter', ['Files']));
    expect(document.body).toHaveAttribute('data-file-drag', 'true');
    if (reason === 'escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    else if (reason === 'leave') {
      const leave = dragEvent('dragleave', ['Files']);
      Object.defineProperty(leave, 'clientX', { value: 0 });
      window.dispatchEvent(leave);
    } else if (reason === 'dispose') dispose();
    else window.dispatchEvent(new Event(reason));
    expect(document.body).not.toHaveAttribute('data-file-drag');
    dispose();
  });
  it('recognizes only drags that advertise external files', () => {
    expect(isExternalFileDrag({ types: ['Files'] })).toBe(true);
    expect(isExternalFileDrag({ types: ['text/plain', 'Files'] })).toBe(true);
    expect(isExternalFileDrag({ types: ['application/x-ldaca-file-path'] })).toBe(false);
    expect(isExternalFileDrag({ types: ['text/plain'] })).toBe(false);
    expect(isExternalFileDrag({ types: ['text/uri-list'] })).toBe(false);
    expect(isExternalFileDrag({ types: [] })).toBe(false);
    expect(isExternalFileDrag(null)).toBe(false);
    expect(isExternalFileDrag(undefined)).toBe(false);
  });

  it.each(['dragover', 'drop'] as const)('cancels an unhandled external-file %s', (type) => {
    const event = dragEvent(type, ['Files']);

    blockUnhandledExternalFileDrop(event);

    expect(event.defaultPrevented).toBe(true);
  });

  it.each([
    ['internal drag', ['application/x-ldaca-file-path']],
    ['text drag', ['text/plain']],
    ['URL drag', ['text/uri-list']],
    ['empty drag', []],
    ['missing transfer data', undefined],
  ])('leaves an unhandled %s untouched', (_label, types) => {
    const event = dragEvent('drop', types);

    blockUnhandledExternalFileDrop(event);

    expect(event.defaultPrevented).toBe(false);
  });

  it('does not handle an external-file event already accepted by a drop target', () => {
    const event = dragEvent('drop', ['Files']);
    event.preventDefault();
    const preventDefault = vi.spyOn(event, 'preventDefault');

    blockUnhandledExternalFileDrop(event);

    expect(preventDefault).not.toHaveBeenCalled();
  });

  it.each(['dragover', 'drop'] as const)('stops blocking %s after disposal', (type) => {
    const dispose = installExternalFileDropGuard(window);
    try {
      const guarded = dragEvent(type, ['Files']);
      window.dispatchEvent(guarded);
      expect(guarded.defaultPrevented).toBe(true);
    } finally {
      dispose();
    }
    const unguarded = dragEvent(type, ['Files']);
    window.dispatchEvent(unguarded);
    expect(unguarded.defaultPrevented).toBe(false);
  });
});
