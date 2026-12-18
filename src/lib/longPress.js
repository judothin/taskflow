// ============================================================
// Long press = right-click, on touch screens
// ------------------------------------------------------------
// Every row with a menu (tasks, projects, board cards…) opens it on
// `contextmenu`. iOS never sends that for a long press, so on a touch-only
// device, holding still on something for a moment sends one at the finger:
// the same menus, with Mark complete, Delete and the rest.
//
//   - The thing under the finger sinks slightly while you hold, like iOS.
//   - Moving the finger (a scroll, a swipe) cancels it.
//   - The tap that would follow letting go is swallowed, so the row doesn't
//     also open.
//   - Android sends its own `contextmenu` for a long press; whichever comes
//     second is dropped, so a menu never opens twice.
// ============================================================

const HOLD_MS = 450;
const SLOP_PX = 10;
const SKIP = 'input, textarea, select, [contenteditable="true"], [contenteditable=""], .tabbar';
const PRESSABLE = '.ptask-row, .pproj-row, .pb-card, .card, [role="button"], button, a, li';

export function longPress() {
  if (!window.matchMedia?.('(hover: none)').matches) return;
  let timer = 0;
  let sinkT = 0; // the short wait before the row sinks
  let start = null;
  let target = null;
  let held = null; // element showing the press
  let fired = 0;   // when ours went off
  let firedNow = false; // ours went off during this touch

  const release = () => {
    clearTimeout(timer);
    timer = 0;
    clearTimeout(sinkT);
    if (held) { held.classList.remove('is-holding'); held = null; }
  };

  document.addEventListener('touchstart', (e) => {
    release();
    firedNow = false;
    if (e.touches.length !== 1 || e.target.closest?.(SKIP)) { start = null; return; }
    const t = e.touches[0];
    start = { x: t.clientX, y: t.clientY };
    target = e.target;
    held = e.target.closest?.(PRESSABLE) || null;
    // Only on something you can tap: holding still on empty space while
    // reading mustn't pop a menu.
    if (!held) { start = null; return; }
    // Sink only once it's clearly a hold, not a finger starting a scroll.
    sinkT = setTimeout(() => { if (held && timer) held.classList.add('is-holding'); }, 150);
    timer = setTimeout(() => {
      timer = 0;
      if (held) held.classList.remove('is-holding');
      held = null;
      fired = Date.now();
      firedNow = true;
      // A small buzz (Android); only after a real touch, or the browser refuses it.
      if (navigator.userActivation?.hasBeenActive) { try { navigator.vibrate?.(8); } catch { /* not supported */ } }
      target.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: start.x, clientY: start.y, screenX: start.x, screenY: start.y,
      }));
    }, HOLD_MS);
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!start || !timer) return;
    const t = e.touches[0];
    if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > SLOP_PX) release();
  }, { passive: true });

  // Letting go after the menu opened: no tap on the row underneath.
  document.addEventListener('touchend', (e) => {
    release();
    if (firedNow) e.preventDefault();
    firedNow = false;
    start = null;
  }, { passive: false });
  document.addEventListener('touchcancel', () => { release(); start = null; }, { passive: true });

  // Android's own long-press menu event, after ours (or ours after it).
  document.addEventListener('contextmenu', (e) => {
    if (!e.isTrusted) return;
    if (timer) { release(); return; } // the system's came first: let it through, skip ours
    if (Date.now() - fired < 1500) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
}
