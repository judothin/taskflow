// ============================================================
// A finished task bows out instead of vanishing. Every card or row showing
// it (anything with data-task-id), on any tab:
//   1. waits for its "DONE" stamp to land (lib/celebrate),
//   2. slides out sideways *inside its own outline*, as if pulled out of
//      a slot, so it never passes over the card beside or below it,
//   3. then steps out of the layout while everything after it (the rest
//      of its list or grid, later sections) glides up into the space.
// Await it before the task's status changes, so the task moves to
// Completed once it's gone from view.
// ============================================================

import { STAMP_HOLD, celebrate, subtaskCelebrated } from './celebrate';

const SLIDE = 'cubic-bezier(0.55, 0, 0.75, 0.2)';  // pulls away, picking up speed
const GLIDE = 'cubic-bezier(0.2, 0, 0, 1)';        // moves at once, settles softly
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const zoomOf = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// What could move when el leaves the layout: whatever comes after it in its
// own list, and after each of its containers, a few levels up. (Things
// before it never move; things inside a moving box move with that box.)
function followers(el) {
  const out = [];
  let node = el;
  for (let depth = 0; depth < 7 && node.parentElement && node.parentElement !== document.body; depth++) {
    for (let s = node.nextElementSibling; s; s = s.nextElementSibling) out.push(s);
    node = node.parentElement;
  }
  return out.filter(s => !s.dataset.leaving).slice(0, 400);
}

// Slide `moved` from where they were (before) to where they are now.
function glide(moved, before, duration) {
  const z = zoomOf();
  const vh = window.innerHeight;
  const seen = (r) => r.height > 0 && r.bottom > -100 && r.top < vh + 100;
  moved.forEach((s, i) => {
    const a = before[i], b = s.getBoundingClientRect();
    if (!seen(a) && !seen(b)) return; // off screen the whole way: no need
    const dx = (a.left - b.left) / z, dy = (a.top - b.top) / z;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    // `translate` is separate from `transform`, so this never fights an
    // element's own transform or hover effects.
    s.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], { duration, easing: GLIDE });
  });
}

async function leave(el, { slide = 340, close = 380 } = {}) {
  el.dataset.leaving = '1';
  el.style.pointerEvents = 'none';

  // 1. Let the stamp land and be seen.
  const stampedAt = Number(el.dataset.stampedAt) || 0;
  if (stampedAt) await sleep(Math.max(0, stampedAt + STAMP_HOLD - performance.now()));
  if (!el.isConnected) return;

  // 2. Out of its slot: it moves right while a clip keeps it inside the
  // outline it started in, so nothing next to it is ever covered.
  const d = Math.round(el.offsetWidth * 0.55);
  const radius = getComputedStyle(el).borderRadius || '0px';
  const out = el.animate(
    [
      { transform: 'translateX(0px)', clipPath: `inset(-12px 0px -12px 0px round ${radius})`, opacity: 1 },
      { transform: `translateX(${d}px)`, clipPath: `inset(-12px ${d}px -12px 0px round ${radius})`, opacity: 0 },
    ],
    { duration: slide, easing: SLIDE, fill: 'forwards' },
  );
  await out.finished.catch(() => {});
  if (!el.isConnected) return;

  // 3. Close the gap: step out of the layout, everything after glides up.
  const moved = followers(el);
  const before = moved.map(s => s.getBoundingClientRect());
  const prevDisplay = el.style.display;
  el.style.display = 'none';
  glide(moved, before, close);

  // If the list keeps showing it once it's done (a view of finished work,
  // or an undo), give it back rather than leave a hole.
  setTimeout(() => {
    if (!el.isConnected || el.dataset.leaving !== '1') return;
    out.cancel();
    el.style.display = prevDisplay;
    el.style.pointerEvents = '';
    delete el.dataset.leaving;
    delete el.dataset.stampedAt;
  }, close + 2500);

  // The task can change status now; the glide finishes on its own.
  await sleep(Math.min(close, 120));
}

export function leaveDone(taskId) {
  if (typeof document === 'undefined' || !taskId) return Promise.resolve();
  const els = [...document.querySelectorAll(`[data-task-id="${CSS.escape(String(taskId))}"]`)]
    .filter(el => !el.dataset.leaving && el.getClientRects().length);
  if (!els.length) return Promise.resolve();
  if (reduced()) {
    return Promise.all(els.map(el => el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }).finished.catch(() => {})));
  }
  return Promise.all(els.map(el => leave(el)));
}

// ============================================================
// A ticked subtask, in a list that hides finished ones, finishes in place
// before it goes:
//   1. the box ticks and a line strikes through the text (left to right)
//      while the text dims,
//   2. a beat later the row slips a little to the right and fades,
//   3. then it's saved (commit), the row leaves the list and the rows
//      after it glide up (or across, in two columns) into the space.
// ============================================================

// Each line of the words (screen rects), for the strike: text that wraps
// gets a strike per line. An input's text isn't an element, so it's measured.
function textLines(row) {
  const t = row.querySelector('.stx-input, label > span, .sub-text');
  if (!t) return null;
  if (t.tagName !== 'INPUT') {
    const range = document.createRange();
    range.selectNodeContents(t);
    const lines = [...range.getClientRects()].filter(r => r.width > 2);
    return { el: t, lines };
  }
  const r = t.getBoundingClientRect();
  const cs = getComputedStyle(t);
  const c = textLines.ctx || (textLines.ctx = document.createElement('canvas').getContext('2d'));
  c.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const z = zoomOf();
  const pad = (parseFloat(cs.paddingLeft) || 0) * z;
  const w = Math.min(r.width - pad, c.measureText(t.value || '').width * z);
  return { el: t, lines: w > 2 ? [{ left: r.left + pad, top: r.top, width: w, height: r.height }] : [] };
}

export function finishSubtask(fromEl, commit) {
  const row = fromEl?.closest?.('li, .stx-row');
  if (!row || reduced() || row.dataset.leaving) { commit(); return; }
  row.dataset.leaving = '1';
  row.style.pointerEvents = 'none';

  // The checkbox is controlled: React puts it back unticked until the save.
  // Show it ticked now, and celebrate from it now rather than at the save.
  const box = row.querySelector('input[type="checkbox"]');
  setTimeout(() => { if (box) box.checked = true; }, 0);
  celebrate('subtask');
  subtaskCelebrated();

  const z = zoomOf();
  const rr = row.getBoundingClientRect();
  const text = textLines(row);
  const anims = [];
  const strikes = [];
  if (text && text.lines.length) {
    if (getComputedStyle(row).position === 'static') row.style.position = 'relative';
    // One stroke across all the lines, like a pen: each line's part takes
    // its share of the time by length, starting as the one before ends.
    const total = text.lines.reduce((n, l) => n + l.width, 0);
    let at = 0;
    text.lines.forEach((l) => {
      const span = document.createElement('span');
      span.className = 'tf-sub-strike';
      Object.assign(span.style, {
        left: `${(l.left - rr.left) / z}px`,
        top: `${(l.top + l.height * 0.55 - rr.top) / z}px`,
        width: `${l.width / z}px`,
      });
      row.appendChild(span);
      strikes.push(span);
      const share = 300 * (l.width / total);
      anims.push(span.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
        { duration: share, delay: at, easing: text.lines.length > 1 ? 'linear' : 'cubic-bezier(0.3, 0, 0.2, 1)', fill: 'both' }));
      at += share;
    });
    anims.push(text.el.animate([{ opacity: 1 }, { opacity: 0.45 }], { duration: 300, easing: 'ease-out', fill: 'forwards' }));
  }

  const restore = () => {
    anims.forEach(a => a.cancel());
    strikes.forEach(x => x.remove());
    row.style.pointerEvents = '';
    delete row.dataset.leaving;
  };

  (async () => {
    await sleep(460); // let the tick and the strike be seen
    if (!row.isConnected) return;
    const out = row.animate(
      [{ opacity: 1, transform: 'translateX(0px)' }, { opacity: 0, transform: 'translateX(14px)' }],
      { duration: 200, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
    );
    anims.push(out);
    await out.finished.catch(() => {});

    // Save, then glide the rest into the space once the row is gone.
    const moved = followers(row);
    const before = moved.map(s => s.getBoundingClientRect());
    commit();
    for (let i = 0; i < 40 && row.isConnected; i++) await new Promise(r => requestAnimationFrame(r));
    if (row.isConnected) { restore(); return; } // still listed (shown done, or the save failed)
    const kept = moved.map((s, i) => [s, before[i]]).filter(([s]) => s.isConnected);
    glide(kept.map(k => k[0]), kept.map(k => k[1]), 300);
  })();
}
