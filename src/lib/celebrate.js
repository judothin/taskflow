// ============================================================
// The little moment when you finish something.
//   celebrate('task', taskId) — a rubber "DONE" stamp slams onto the
//     task's card: it drops in big and tilted, lands with a thunk (the
//     card squashes a touch) and ink splats out around it. Finish a few in
//     a row and it stamps "NAILED IT". lib/leaveDone then slides the card
//     out of its slot once the stamp has landed.
//   celebrate('subtask') — the checkbox pops and flicks a few drops of ink.
// If the card isn't in view (say a task sheet covers it), the ink splats
// at the button you pressed instead.
//
// Smoothness: ink is drawn on one canvas that's only sized when the window
// changes, the motion runs on real elapsed time (the same on a 60Hz or
// 144Hz screen), and the stamp and card only animate transform/opacity.
// People who ask their system for less motion get the stamp without the
// drop, and no ink.
// ============================================================

// What you last pressed. The checkbox is found and measured right away,
// because finishing a task often moves or removes it a moment later.
let last = null;

// The checkbox (or tick button) under the pointer: the nearest small
// element whose class says check/complete, else a small button.
function checkboxAt(target) {
  let fallback = null;
  for (let el = target, i = 0; el && el !== document.body && i < 6; el = el.parentElement, i++) {
    const r = el.getBoundingClientRect();
    const small = r.width > 0 && r.width <= 64 && r.height <= 64;
    const cls = typeof el.className === 'string' ? el.className : el.getAttribute?.('class') || '';
    if (small && (/check|complete|tick/i.test(cls) || el.type === 'checkbox' || el.getAttribute?.('role') === 'checkbox')) return el;
    if (!fallback && (el.tagName === 'BUTTON' || el.tagName === 'LABEL') && r.width <= 220 && r.height <= 64) fallback = el;
  }
  return fallback;
}

function anchorOf(el) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, radius: Math.min(r.width, r.height) / 2, el };
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => {
    const box = checkboxAt(e.target);
    last = { at: performance.now(), ...(box ? anchorOf(box) : { x: e.clientX, y: e.clientY, radius: 8, el: null }) };
  }, true);
}

const INK = '#34d399';
const SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)';
/** When the stamp has landed and the card may leave (ms after celebrate). */
export const STAMP_HOLD = 560;

let canvas = null, ctx = null, view = { w: 0, h: 0, left: 0, top: 0, dpr: 1 };
let frame = 0, prev = 0, lastFire = 0;
const recent = new Map(); // task id -> when it was last stamped
let drops = [];
let streak = 0, streakAt = 0;
// Subtask ticks already celebrated the moment they were clicked (see
// finishSubtask in lib/leaveDone); the save that follows mustn't again.
let owedSubtask = 0;
export function subtaskCelebrated() { owedSubtask += 1; }

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const rand = (a, b) => a + Math.random() * (b - a);

function measure() {
  if (!canvas) return;
  const r = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  view = { w: r.width, h: r.height, left: r.left, top: r.top, dpr };
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
}

function ensureCanvas() {
  if (canvas?.isConnected) {
    if (canvas.style.display === 'none') { canvas.style.display = ''; measure(); }
    return;
  }
  canvas = document.createElement('canvas');
  canvas.className = 'tf-celebrate';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  ctx = canvas.getContext('2d');
  measure();
  window.addEventListener('resize', measure);
}

// Where to go off: the checkbox you just pressed, else whatever has focus.
function origin() {
  if (last && performance.now() - last.at < 1500) return last;
  const f = document.activeElement;
  if (f && f !== document.body) return { ...anchorOf(checkboxAt(f) || f), radius: 8 };
  return { x: window.innerWidth / 2, y: window.innerHeight / 2, radius: 8, el: null };
}

// A springy pop on the checkbox. Uses the independent `scale` property, so
// it never fights the element's own transform.
function pop(t) {
  if (!t?.isConnected || !t.animate) return;
  t.animate(
    [{ scale: '1' }, { scale: '1.32', offset: 0.3 }, { scale: '0.92', offset: 0.6 }, { scale: '1.03', offset: 0.82 }, { scale: '1' }],
    { duration: 480, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  );
}

// ── ink ──
// Drops fly out fast, stop dead (ink is heavy), and fade.
// clip: a box (screen coordinates) the ink stays inside, so it marks the
// card it was stamped on and never the cards around it.
function splat(x, y, { rx = 30, ry = 14, n = 16, reach = [90, 320], clip = null } = {}) {
  if (reduced()) return;
  ensureCanvas();
  for (let i = 0; i < n; i++) {
    const a = rand(0, Math.PI * 2), v = rand(reach[0], reach[1]);
    drops.push({
      x: x + Math.cos(a) * rx, y: y + Math.sin(a) * ry,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      size: rand(1.4, 4.4) * (Math.random() < 0.15 ? 1.6 : 1),
      squash: rand(0.45, 1), rot: a, age: 0, life: rand(0.65, 1.05), clip,
    });
  }
  if (!frame) { prev = performance.now(); frame = requestAnimationFrame(tick); }
}

function tick(now) {
  // A frame's timestamp can be a hair older than when the ink was thrown.
  const dt = Math.min(0.034, Math.max(0, (now - prev) / 1000));
  prev = now;
  const { dpr } = view;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, view.w, view.h);
  ctx.fillStyle = INK;
  drops = drops.filter(d => {
    d.age += dt;
    const k = Math.exp(-15 * dt);
    d.vx *= k; d.vy *= k;
    d.x += d.vx * dt; d.y += d.vy * dt;
    const t = d.age / d.life;
    ctx.globalAlpha = t > 0.55 ? Math.max(0, 1 - (t - 0.55) / 0.45) : 1;
    const s = d.size * Math.min(1, Math.max(0, d.age) / 0.05);
    if (d.clip) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(d.clip.left - view.left, d.clip.top - view.top, d.clip.width, d.clip.height, d.clip.radius);
      ctx.clip();
    }
    ctx.beginPath();
    ctx.ellipse(d.x - view.left, d.y - view.top, s, s * d.squash, d.rot, 0, Math.PI * 2);
    ctx.fill();
    if (d.clip) ctx.restore();
    return d.age < d.life;
  });
  ctx.globalAlpha = 1;
  if (drops.length) frame = requestAnimationFrame(tick);
  else { frame = 0; ctx.clearRect(0, 0, canvas.width, canvas.height); canvas.style.display = 'none'; }
}

// ── the stamp ──
// Every place the task is showing (it can be on a page twice, say in My
// focus and in its section): each gets stamped.
function cardsFor(key) {
  if (key == null) return [];
  return [...document.querySelectorAll(`[data-task-id="${CSS.escape(String(key))}"]`)]
    .filter(el => el.getClientRects().length && !el.dataset.leaving);
}

// Is the middle of el actually on screen and not under something (a sheet)?
function inView(el) {
  const r = el.getBoundingClientRect();
  const x = r.left + r.width * 0.6, y = r.top + r.height / 2;
  if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false;
  const hit = document.elementFromPoint(x, y);
  return !!hit && (hit === el || el.contains(hit));
}

function stamp(card, word) {
  if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
  const h = card.offsetHeight, w = card.offsetWidth;
  const s = document.createElement('span');
  s.className = 'tf-stamp';
  s.textContent = word;
  s.setAttribute('aria-hidden', 'true');
  // Sized to the card: a big board card gets a big stamp, a list row a small one.
  s.style.fontSize = `${Math.max(12, Math.min(26, h * 0.36, w * 0.09))}px`;
  card.appendChild(s);
  s.style.left = `${Math.min(w - s.offsetWidth - 8, Math.max(8, w * 0.6 - s.offsetWidth / 2))}px`;
  s.style.top = `${h / 2 - s.offsetHeight / 2}px`;
  card.dataset.stampedAt = String(performance.now());

  const rot = rand(-13, -6);
  if (reduced()) {
    s.style.transform = `rotate(${rot}deg)`;
    s.style.opacity = '1';
  } else {
    s.animate([
      { opacity: 0, transform: `rotate(${rot - 12}deg) scale(2.5)` },
      { opacity: 1, transform: `rotate(${rot}deg) scale(0.9)`, offset: 0.6 },
      { opacity: 1, transform: `rotate(${rot}deg) scale(1)` },
    ], { duration: 240, easing: 'cubic-bezier(0.55, 0, 0.9, 0.5)', fill: 'forwards' });
    // The thunk as it lands: the card gives a little, ink flies.
    setTimeout(() => {
      if (!card.isConnected) return;
      card.animate(
        [{ scale: '1' }, { scale: '0.982 0.955' }, { scale: '1.008' }, { scale: '1' }],
        { duration: 260, easing: 'ease-out' },
      );
      const r = s.getBoundingClientRect();
      const c = card.getBoundingClientRect();
      const clip = { left: c.left, top: c.top, width: c.width, height: c.height, radius: parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0 };
      splat(r.left + r.width / 2, r.top + r.height / 2, { rx: r.width * 0.38, ry: r.height * 0.45, n: word === 'DONE' ? 18 : 28, clip });
    }, 140);
  }
  // Tidy up if the card stays on screen (a view that keeps finished tasks).
  setTimeout(() => s.remove(), 3500);
}

/** A little moment for finishing something. kind: 'task' | 'subtask'. */
export function celebrate(kind = 'task', key = null) {
  if (typeof document === 'undefined') return;
  const now = performance.now();
  if (kind === 'subtask' && key == null && owedSubtask > 0) { owedSubtask -= 1; return; }
  if (key != null) {
    // The same task finishing through two paths (board, then completeTask) stamps once.
    if (now - (recent.get(key) || -1e9) < 4000) return;
    recent.set(key, now);
  } else {
    if (now - lastFire < 150) return; // one save that ticks several things
    lastFire = now;
  }
  const at = origin();
  pop(at.el);

  if (kind === 'subtask') {
    splat(at.x, at.y, { rx: at.radius, ry: at.radius, n: 7, reach: [60, 160] });
    return;
  }

  streak = now - streakAt < 3000 ? streak + 1 : 1;
  streakAt = now;
  const word = streak >= 3 ? 'NAILED IT' : 'DONE';
  const cards = cardsFor(key);
  cards.forEach(c => stamp(c, word));
  if (!cards.some(inView)) splat(at.x, at.y, { rx: at.radius + 6, ry: at.radius + 6, n: 14, reach: [80, 240] });
}
