/** Identifies native file drags without matching text, URL, or in-app drags. */
export function isExternalFileDrag(
  dataTransfer: Pick<DataTransfer, 'types'> | null | undefined,
): boolean {
  return Array.from(dataTransfer?.types ?? []).includes('Files');
}

/** Prevents the browser fallback only when no application drop target handled the file drag. */
export function blockUnhandledExternalFileDrop(event: DragEvent): void {
  if (event.defaultPrevented || !isExternalFileDrag(event.dataTransfer)) return;
  event.preventDefault();
}

/** Shared visual state for DOM file drags and the desktop's native file adapter. */
export function showFileDropGuides(document: Document, active: boolean): void {
  if (active) document.body.setAttribute('data-file-drag', 'true');
  else document.body.removeAttribute('data-file-drag');
}

/** Installs the window-level fallback after child drop targets have had the event first. */
export function installExternalFileDropGuard(target: Window): () => void {
  const guide = (event: DragEvent) => {
    target.document.body.removeAttribute('data-drag-outside');
    showFileDropGuides(target.document,
      isExternalFileDrag(event.dataTransfer) ||
      Array.from(event.dataTransfer?.types ?? []).includes('application/x-wordflow-file'),
    );
  };
  const clear = () => {
    showFileDropGuides(target.document, false);
    target.document.body.removeAttribute('data-drag-outside');
  };
  const outside = () => {
    showFileDropGuides(target.document, false);
    target.document.body.setAttribute('data-drag-outside', 'true');
  };
  const leave = (event: DragEvent) => {
    if (!event.relatedTarget && (event.target === target.document.documentElement ||
      event.clientX <= 0 || event.clientY <= 0 ||
      event.clientX >= target.innerWidth || event.clientY >= target.innerHeight)) outside();
  };
  const cancel = (event: KeyboardEvent) => { if (event.key === 'Escape') clear(); };
  target.addEventListener('dragstart', guide);
  target.addEventListener('dragenter', guide, true);
  target.addEventListener('dragover', guide, true);
  target.addEventListener('dragleave', leave, true);
  target.addEventListener('drop', clear, true);
  target.addEventListener('dragend', clear, true);
  target.addEventListener('blur', outside);
  target.addEventListener('keydown', cancel);
  target.addEventListener('dragover', blockUnhandledExternalFileDrop);
  target.addEventListener('drop', blockUnhandledExternalFileDrop);

  return () => {
    clear();
    target.removeEventListener('dragstart', guide);
    target.removeEventListener('dragenter', guide, true);
    target.removeEventListener('dragover', guide, true);
    target.removeEventListener('dragleave', leave, true);
    target.removeEventListener('drop', clear, true);
    target.removeEventListener('dragend', clear, true);
    target.removeEventListener('blur', outside);
    target.removeEventListener('keydown', cancel);
    target.removeEventListener('dragover', blockUnhandledExternalFileDrop);
    target.removeEventListener('drop', blockUnhandledExternalFileDrop);
  };
}
