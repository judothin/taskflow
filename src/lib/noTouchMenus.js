// ============================================================
// No hold-for-menu on touch screens
// ------------------------------------------------------------
// Holding a finger on something does nothing: tasks have a "⋯" button for
// their menu (components/TaskDots.js). Android would otherwise open the
// task's right-click menu (or the browser's own) on a long press. Text
// fields keep theirs, for paste.
// ============================================================

export function noTouchMenus() {
  if (typeof window === 'undefined' || !window.matchMedia?.('(hover: none)').matches) return;
  document.addEventListener('contextmenu', (e) => {
    if (!e.isTrusted) return; // the ⋯ buttons
    if (e.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
}
