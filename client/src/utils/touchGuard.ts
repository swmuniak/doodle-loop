export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  ) {
    return true;
  }
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"], .editable-field, .selectable-copy')
  );
}

/**
 * Attaches scoped contextmenu / selectstart / dragstart guards on a non-editable game surface
 * without interfering with editable inputs (nickname, room code, guess, custom prompt).
 */
export function attachGameSurfaceGuards(el: HTMLElement): () => void {
  const blockIfNonEditable = (ev: Event) => {
    if (isEditableTarget(ev.target)) return;
    ev.preventDefault();
  };

  el.addEventListener('contextmenu', blockIfNonEditable);
  el.addEventListener('selectstart', blockIfNonEditable);
  el.addEventListener('dragstart', blockIfNonEditable);

  return () => {
    el.removeEventListener('contextmenu', blockIfNonEditable);
    el.removeEventListener('selectstart', blockIfNonEditable);
    el.removeEventListener('dragstart', blockIfNonEditable);
  };
}

/**
 * Prevents Android Chrome contextual search / image save sheet and iOS Safari callout/loupe
 * strictly on the interactive drawing canvas element (never document-wide).
 */
export function attachCanvasTouchGuards(canvas: HTMLCanvasElement): () => void {
  const blockTouch = (ev: TouchEvent) => {
    ev.preventDefault();
  };
  const blockCtx = (ev: Event) => {
    ev.preventDefault();
  };

  canvas.addEventListener('touchstart', blockTouch, { passive: false });
  canvas.addEventListener('touchmove', blockTouch, { passive: false });
  canvas.addEventListener('contextmenu', blockCtx);
  canvas.addEventListener('selectstart', blockCtx);
  canvas.addEventListener('dragstart', blockCtx);

  return () => {
    canvas.removeEventListener('touchstart', blockTouch);
    canvas.removeEventListener('touchmove', blockTouch);
    canvas.removeEventListener('contextmenu', blockCtx);
    canvas.removeEventListener('selectstart', blockCtx);
    canvas.removeEventListener('dragstart', blockCtx);
  };
}
