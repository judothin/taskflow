/**
 * Gentle falling weather on a canvas: autumn leaves, snow or rain.
 *
 *   const stop = startWeather(canvas, 'snow', { amount: 1 });
 *   stop();            // fades out, then frees the canvas
 *
 * Everything moves by elapsed time, not frames, so it falls at the same
 * speed on a 60 Hz and a 144 Hz screen. Particles sit at different depths:
 * far ones are smaller, fainter and slower, which is most of what makes it
 * read as real rather than as confetti.
 */

import { isIdle, onIdleChange } from './idle';

export const WEATHER_KINDS = ['leaves', 'snow', 'rain'];

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const isDark = () => document.documentElement.getAttribute('data-theme') === 'dark';

// ── Leaves ──────────────────────────────────────────────────────────────

const LEAF_COLORS = [
  ['#b4441a', '#8a2f10'], ['#c8611d', '#93400f'], ['#d68a1f', '#a2620f'],
  ['#c99a2b', '#93701a'], ['#9c3a1c', '#6e2410'], ['#b8732a', '#7f4c17'],
  ['#a8521f', '#733512'],
];

// Two leaf outlines, drawn pointing up in a 100 × 100 box.
function leafPath(ctx, shape) {
  ctx.beginPath();
  if (shape === 0) {
    // Oval leaf (beech, birch)
    ctx.moveTo(50, 4);
    ctx.bezierCurveTo(80, 22, 84, 62, 52, 90);
    ctx.lineTo(50, 98);
    ctx.lineTo(48, 90);
    ctx.bezierCurveTo(16, 62, 20, 22, 50, 4);
  } else {
    // Five-pointed leaf (maple)
    const pts = [
      [50, 2], [58, 22], [74, 14], [70, 34], [94, 30], [80, 48], [90, 56],
      [64, 62], [68, 78], [53, 70], [52, 98], [48, 98], [47, 70], [32, 78],
      [36, 62], [10, 56], [20, 48], [6, 30], [30, 34], [26, 14], [42, 22],
    ];
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const [x, y] = pts[i];
      const [px, py] = pts[i - 1];
      ctx.quadraticCurveTo((px + x) / 2 + (x - px) * 0.15, (py + y) / 2, x, y);
    }
    ctx.closePath();
  }
}

// Leaves are drawn once into small sprites and then just stamped, rotated.
const leafSprites = [];
function leafSprite() {
  if (leafSprites.length < 14) {
    const size = 64;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const shape = Math.random() < 0.55 ? 1 : 0;
    const [base, edge] = pick(LEAF_COLORS);
    g.scale(size / 100, size / 100);
    leafPath(g, shape);
    const grad = g.createLinearGradient(20, 10, 80, 95);
    grad.addColorStop(0, base);
    grad.addColorStop(1, edge);
    g.fillStyle = grad;
    g.fill();
    // A few darker blotches, then the veins.
    g.save();
    g.clip();
    for (let i = 0; i < 3; i++) {
      g.fillStyle = `rgba(60, 25, 5, ${rand(0.08, 0.18)})`;
      g.beginPath();
      g.arc(rand(25, 75), rand(25, 85), rand(4, 12), 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
    g.strokeStyle = 'rgba(70, 30, 8, 0.45)';
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(50, 96); g.lineTo(50, 12);
    for (const y of [30, 46, 62]) { g.moveTo(50, y + 8); g.lineTo(30, y); g.moveTo(50, y + 8); g.lineTo(70, y); }
    g.stroke();
    leafSprites.push(c);
    return c;
  }
  return pick(leafSprites);
}

function makeLeaf(w, h, anywhere) {
  const depth = rand(0.45, 1);
  return {
    sprite: leafSprite(),
    depth,
    size: rand(18, 30) * depth,
    x: rand(-40, w + 40),
    y: anywhere ? rand(-h * 0.2, h) : rand(-120, -30),
    fall: rand(26, 44) * depth,                 // px / s
    swayAmp: rand(30, 70) * depth,              // px
    swaySpeed: rand(0.5, 0.9),                  // rad / s
    phase: rand(0, Math.PI * 2),
    spin: rand(0, Math.PI * 2),
    spinSpeed: rand(-0.9, 0.9),
    flip: rand(0, Math.PI * 2),
    flipSpeed: rand(1.2, 2.6),
    baseX: 0,
    alpha: 0.55 + depth * 0.4,
  };
}

// ── Snow ────────────────────────────────────────────────────────────────

let flakeSprite = null;
let flakeDark = null;
function flake() {
  const dark = isDark();
  if (flakeSprite && flakeDark === dark) return flakeSprite;
  const s = 32;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  if (dark) {
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.75)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
  } else {
    // White on a light page disappears, so light mode gets a cool grey rim.
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(226,232,240,0.95)');
    grad.addColorStop(0.75, 'rgba(148,163,184,0.45)');
    grad.addColorStop(1, 'rgba(148,163,184,0)');
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  flakeSprite = c;
  flakeDark = dark;
  return c;
}

function makeFlake(w, h, anywhere) {
  const depth = Math.pow(Math.random(), 1.6) * 0.8 + 0.2; // most are far away
  return {
    depth,
    r: 1 + depth * 3.4,
    x: rand(0, w),
    y: anywhere ? rand(0, h) : rand(-30, -5),
    fall: 18 + depth * 46,
    swayAmp: rand(6, 22) * depth,
    swaySpeed: rand(0.4, 1.1),
    phase: rand(0, Math.PI * 2),
    alpha: 0.35 + depth * 0.6,
  };
}

// ── Rain ────────────────────────────────────────────────────────────────

function makeDrop(w, h, anywhere) {
  const depth = rand(0.3, 1);
  return {
    depth,
    x: rand(-60, w + 60),
    y: anywhere ? rand(-h, h) : rand(-h * 0.4, -20),
    len: 10 + depth * 16,
    speed: 520 + depth * 520,                   // px / s
    alpha: 0.10 + depth * 0.22,
    width: 0.6 + depth * 0.7,
  };
}

// ── Engine ──────────────────────────────────────────────────────────────

const DENSITY = { leaves: 1 / 52000, snow: 1 / 7500, rain: 1 / 9000 };
const MAX = { leaves: 34, snow: 260, rain: 240 };

export function startWeather(canvas, kind, { amount = 1, fadeIn = 1400 } = {}) {
  const ctx = canvas.getContext('2d');
  let w = 0;
  let h = 0;
  let dpr = 1;
  let parts = [];
  let splashes = [];
  let raf = 0;
  let last = performance.now();
  let fadeT = 0;
  let stopping = 0;
  let stopFade = 1;
  let stopped = false;
  let time = 0;

  const make = kind === 'leaves' ? makeLeaf : kind === 'snow' ? makeFlake : makeDrop;
  // A whole, non-negative count (an array length can't be a fraction).
  const target = () => Math.max(0, Math.floor(Math.min(MAX[kind] * amount, w * h * DENSITY[kind] * amount)) || 0);

  const size = () => {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.max(1, r.width);
    h = Math.max(1, r.height);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const n = target();
    while (parts.length < n) parts.push(make(w, h, true));
    if (parts.length > n) parts.length = n;
  };
  size();
  const ro = new ResizeObserver(size);
  ro.observe(canvas);

  // A slow, wandering breeze shared by everything.
  const breeze = (t) => Math.sin(t * 0.11) * 0.6 + Math.sin(t * 0.037 + 1.3) * 0.4;

  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    // After a long pause (tab in the background), don't jump everything.
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    time += dt;
    const wind = breeze(time);

    fadeT += dt;
    let fade = Math.min(1, fadeT / (fadeIn / 1000));
    if (stopping) {
      stopFade = Math.max(0, stopFade - dt / 0.9);
      fade *= stopFade;
      if (fade <= 0) { stop(true); return; }
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (kind === 'leaves') {
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        p.y += p.fall * dt * (1 + Math.sin(p.phase + time * p.swaySpeed * 2) * 0.25);
        p.baseX += wind * 14 * p.depth * dt;
        const swing = Math.sin(p.phase + time * p.swaySpeed);
        const x = p.x + p.baseX + swing * p.swayAmp;
        p.spin += p.spinSpeed * dt + swing * 0.4 * dt;
        p.flip += p.flipSpeed * dt;
        if (p.y - p.size > h || x < -120 || x > w + 120) { parts[i] = make(w, h, false); continue; }
        ctx.save();
        ctx.globalAlpha = p.alpha * fade;
        ctx.translate(x, p.y);
        ctx.rotate(p.spin + swing * 0.5);
        // Tumbling: squash one axis as the leaf turns edge-on.
        ctx.scale(Math.max(0.12, Math.abs(Math.cos(p.flip))), 1);
        ctx.drawImage(p.sprite, -p.size / 2, -p.size / 2, p.size, p.size);
        ctx.restore();
      }
    } else if (kind === 'snow') {
      const sprite = flake();
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        p.y += p.fall * dt;
        p.x += (wind * 18 * p.depth + Math.cos(p.phase + time * p.swaySpeed) * p.swayAmp * 0.6) * dt;
        if (p.y - p.r > h) { parts[i] = make(w, h, false); continue; }
        if (p.x < -10) p.x += w + 20; else if (p.x > w + 10) p.x -= w + 20;
        ctx.globalAlpha = p.alpha * fade;
        const d = p.r * 2.4;
        ctx.drawImage(sprite, p.x - d / 2, p.y - d / 2, d, d);
      }
    } else {
      const dark = isDark();
      const rgb = dark ? '200, 214, 232' : '96, 116, 140';
      const slant = 0.12 + wind * 0.06;
      ctx.lineCap = 'round';
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        p.y += p.speed * dt;
        p.x += p.speed * slant * dt;
        if (p.y > h) {
          if (p.depth > 0.7 && Math.random() < 0.35) splashes.push({ x: p.x, y: h - rand(2, 10), t: 0, s: p.depth });
          parts[i] = make(w, h, false);
          continue;
        }
        ctx.globalAlpha = p.alpha * fade;
        ctx.strokeStyle = `rgba(${rgb}, 1)`;
        ctx.lineWidth = p.width;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.len * slant, p.y - p.len);
        ctx.stroke();
      }
      // Tiny splashes where drops land at the bottom edge.
      ctx.lineWidth = 0.8;
      splashes = splashes.filter(s => (s.t += dt) < 0.35);
      for (const s of splashes) {
        const k = s.t / 0.35;
        ctx.globalAlpha = (1 - k) * 0.35 * s.s * fade;
        ctx.strokeStyle = `rgba(${rgb}, 1)`;
        ctx.beginPath();
        ctx.ellipse(s.x, s.y, 2 + k * 9 * s.s, 0.6 + k * 2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  };
  // In the background, stop drawing entirely (the last frame stays on
  // screen) and carry on from there when the window is back.
  const run = () => { if (!raf && !stopped) { last = performance.now(); raf = requestAnimationFrame(frame); } };
  const pause = () => { cancelAnimationFrame(raf); raf = 0; };
  const offIdle = onIdleChange(nowIdle => {
    if (!nowIdle) run();
    else if (stopping) stop(true);
    else pause();
  });
  if (!isIdle()) run();

  function stop(now) {
    if (stopped) return;
    if (!now && !isIdle()) { if (!stopping) stopping = performance.now(); return; }
    stopped = true;
    pause();
    offIdle();
    ro.disconnect();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  // stop() fades out; stop(true) ends at once.
  return stop;
}
