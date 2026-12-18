import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LogoMark } from '../ui';
import {
  isVideoUrl, rgba, DEFAULT_BG_TINT, MAX_BG_TINT_OPACITY, bgBrightnessOf, bgSaturateOf, BG_POSITIONS,
} from '../lib/themeColors';

// A made-up project home in miniature, for the theme lab. It's drawn with
// the app's own colour, corner and type variables, so it wears whatever
// look is on; only the backdrop is its own copy (the real one sits behind
// the whole page), with the same blur, brightness, wash and focus scaled
// down to the preview's size.

// What each part of the preview edits when you click it (the theme lab).
export const EDIT_LABELS = {
  backdrop: 'Backdrop',
  accent: 'Accent colour',
  chart: 'Chart colour',
  frame: 'Glass frame',
  glass: 'Glass panels & corners',
  type: 'Typeface',
};

/** Where `el` sits inside `box`, in the box's own pixels. */
function placeIn(el, box) {
  let x = 0, y = 0, n = el;
  while (n && n !== box) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight, r: radiusOf(el) };
}

// The outline takes the part's own corners, so it follows the Corners
// setting. Parts without corners of their own get the small radius.
function radiusOf(el) {
  // Mid-change the corners are still gliding: take where they're headed.
  const glide = el.getAnimations?.().find(a => a.transitionProperty === 'border-top-left-radius');
  const frames = glide?.effect?.getKeyframes?.();
  const to = frames?.[frames.length - 1]?.borderTopLeftRadius;
  const r = to || getComputedStyle(el).borderRadius;
  return r && parseFloat(r) > 0 ? r : 'var(--r-sm, 6px)';
}

const BARS = [3, 5, 2, 0, 4, 6, 3, 7, 5, 0, 2, 8, 6, 4, 9, 5, 3, 6];
const SUBS = [
  { text: 'Write the hero copy', done: true },
  { text: 'Pick three customer quotes', done: true },
  { text: 'Swap in the new screenshots', done: false },
  { text: 'Check it on a phone', done: false },
];
const ROWS = [
  { title: 'Pricing page tidy-up', who: '#7c3aed', due: 'Fri', prio: 'High' },
  { title: 'Footer links', who: '#0d9488', due: 'Mon', prio: 'Low' },
  { title: 'Signup form errors', who: '#ea580c', due: 'Today', prio: 'Medium' },
];
const BOARD = [
  { name: 'To do', cards: [{ t: 'Write release notes', c: '#7c3aed' }, { t: 'Audit image sizes', c: '#0d9488' }] },
  { name: 'Doing', cards: [{ t: 'New pricing table', c: '#ea580c', bar: 60 }] },
  { name: 'Done', cards: [{ t: 'Cookie banner', c: '#2563eb', done: true }, { t: 'Fix 404 page', c: '#db2777', done: true }] },
];
const NAV = ['Home', 'Inbox', 'Calendar', 'Review'];
const PROJECTS = [
  { name: 'Website refresh', c: '#3b82f6', on: true },
  { name: 'Brand kit', c: '#16a34a' },
  { name: 'Launch plan', c: '#db2777' },
];

export default function ThemePreview({ colors, chartColor, selected, onPick }) {
  const box = useRef(null);
  const [tick, setTick] = useState(0);
  // How much smaller than the window the preview is, so blur looks the same.
  const [scale, setScale] = useState(0.45);
  // Shaped to fill the lab's canvas (or, where the canvas just wraps it,
  // like your window), within sensible limits.
  const [ratio, setRatio] = useState(1.6);
  useEffect(() => {
    const el = box.current;
    const canvas = el?.parentElement;
    if (!el || !canvas || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      setScale(Math.min(1, el.offsetWidth / Math.max(window.innerWidth, 1)));
      const cs = getComputedStyle(canvas);
      const fills = cs.containerType === 'size';
      const w = canvas.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const h = canvas.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const r = fills && h > 0 ? w / h : window.innerWidth / Math.max(window.innerHeight, 1);
      setRatio(Math.min(2.1, Math.max(1.15, r)));
      setTick(t => t + 1);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(canvas);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  const bg = colors.background || null;
  const blur = colors.glassBlur == null ? 14 : Number(colors.glassBlur);
  const tintOp = Math.min(Math.max(Number(colors.bgTintOpacity) || 0, 0), MAX_BG_TINT_OPACITY);
  const pos = BG_POSITIONS.includes(colors.bgPosition) ? `center ${colors.bgPosition}` : 'center';
  const filter = `blur(${(blur * scale).toFixed(1)}px) brightness(${bgBrightnessOf(colors)}) saturate(${bgSaturateOf(colors)})`;
  const glass = Math.min(Math.max(Number(colors.glassOpacity) || 0.72, 0.1), 0.98);

  // Click to edit: the part under the pointer gets an outline and a label,
  // and the picked kind stays outlined everywhere it appears.
  const editable = !!onPick;
  const [hover, setHover] = useState(null); // { kind, x, y, w, h }
  const [marks, setMarks] = useState([]);
  const targetOf = (e) => {
    const el = e.target.closest?.('[data-edit]');
    return el && box.current?.contains(el) ? el : box.current;
  };
  const kindOf = (el) => (el === box.current ? 'backdrop' : el.getAttribute('data-edit'));
  const onMove = (e) => {
    if (!editable) return;
    const el = targetOf(e);
    if (!el) return;
    const kind = kindOf(el);
    const p = el === box.current ? { x: 0, y: 0, w: el.offsetWidth, h: el.offsetHeight, r: radiusOf(el) } : placeIn(el, box.current);
    setHover(h => (h && h.on && h.kind === kind && h.x === p.x && h.y === p.y && h.w === p.w && h.r === p.r ? h : { kind, on: true, ...p }));
  };
  const onClick = (e) => { if (editable) { const el = targetOf(e); if (el) onPick(kindOf(el)); } };
  useLayoutEffect(() => {
    const b = box.current;
    if (!b || !selected) { setMarks([]); return; }
    if (selected === 'backdrop') { setMarks([{ x: 0, y: 0, w: b.offsetWidth, h: b.offsetHeight, r: radiusOf(b) }]); return; }
    setMarks([...b.querySelectorAll(`[data-edit="${selected}"]`)].map(el => placeIn(el, b)));
  }, [selected, tick, colors]);

  return (
    <div ref={box} className={`lv ${bg ? 'has-bg' : ''} ${editable ? 'is-editable' : ''}`} style={{ '--lv-glass': glass, '--lv-chart': chartColor, '--lv-ar': ratio }} aria-hidden="true"
      onMouseMove={onMove} onMouseLeave={() => setHover(h => (h ? { ...h, on: false } : h))} onClick={onClick}>
      {bg && (
        <div className="lv-bg" style={{ filter, inset: `${-Math.ceil(blur * scale * 2.5 + 2)}px` }}>
          {isVideoUrl(bg)
            ? <video key={bg} src={bg} muted loop autoPlay playsInline style={{ objectPosition: pos }} />
            : <div className="lv-bg-img" style={{ backgroundImage: `url("${bg}")`, backgroundPosition: pos }} />}
        </div>
      )}
      {bg && tintOp > 0 && <div className="lv-tint" style={{ background: rgba(colors.bgTint || DEFAULT_BG_TINT, tintOp) }} />}

      <div className="lv-rail" data-edit="frame">
        <div className="lv-org"><span className="lv-logo"><LogoMark size={9} /></span><span className="lv-skel" style={{ width: 46 }} /></div>
        <span className="lv-create" data-edit="accent">+ Create</span>
        {NAV.map((n, i) => (
          <div key={n} className={`lv-nav ${i === 0 ? 'is-on' : ''}`}><span className="lv-ico" />{n}</div>
        ))}
        <div className="lv-rail-label">Projects</div>
        {PROJECTS.map(p => (
          <div key={p.name} className={`lv-nav ${p.on ? 'is-on' : ''}`}><span className="lv-sq" style={{ background: p.c }} />{p.name}</div>
        ))}
      </div>

      <div className="lv-main">
        <div className="lv-top" data-edit="frame">
          <span className="lv-crumb"><span className="lv-sq" style={{ background: PROJECTS[0].c }} />Website refresh</span>
          <span className="lv-pill">✓ 5 today</span>
          <span className="lv-pill">Lv 12</span>
          <span className="lv-avatar" />
        </div>

        <div className="lv-page">
          <div className="lv-title" data-edit="type">Website refresh</div>
          <div className="lv-tabs" data-edit="accent">
            {['Home', 'List', 'Board', 'Calendar', 'Dashboard'].map((t, i) => <span key={t} className={i === 0 ? 'is-on' : ''}>{t}</span>)}
          </div>

          <div className="lv-grid">
            <section className="lv-focus">
              <div className="lv-eyebrow">My focus</div>
              <div className="lv-task" data-edit="type">Refresh the landing page</div>
              <div className="lv-actions">
                <span className="lv-btn lv-btn-primary" data-edit="accent">Done</span>
                <span className="lv-btn">Pause</span>
                <span className="lv-chip">High</span>
              </div>
              <div className="lv-subs-head">
                <span className="lv-eyebrow">Subtasks</span>
                <span className="lv-track" data-edit="accent"><span style={{ width: '50%' }} /></span>
                <span className="lv-count">2/4</span>
              </div>
              {SUBS.map(s => (
                <div key={s.text} className={`lv-sub ${s.done ? 'is-done' : ''}`}><span className="lv-check" />{s.text}</div>
              ))}
            </section>

            <section className="lv-month">
              <div className="lv-eyebrow">This month</div>
              <div className="lv-big" data-edit="chart">38 <span>tasks done</span></div>
              <div className="lv-bars" data-edit="chart">
                {BARS.map((v, i) => <span key={i} style={{ height: v ? `${v * 10 + 6}%` : '2px', opacity: v ? 1 : 0.35 }} />)}
              </div>
              <div className="lv-stats">
                <div className="lv-stat" data-edit="glass"><b>4</b><span>Today</span></div>
                <div className="lv-stat" data-edit="glass"><b>212</b><span>Total</span></div>
                <div className="lv-stat" data-edit="glass"><b>2.1</b><span>A day</span></div>
              </div>
            </section>
          </div>

          <div className="lv-card" data-edit="glass">
            {ROWS.map(r => (
              <div key={r.title} className="lv-row">
                <span className="lv-check" />
                <span className="lv-row-title">{r.title}</span>
                <span className="lv-chip">{r.prio}</span>
                <span className="lv-due">{r.due}</span>
                <span className="lv-who" style={{ background: r.who }} />
              </div>
            ))}
          </div>

          <div className="lv-board">
            {BOARD.map(col => (
              <div key={col.name} className="lv-col">
                <div className="lv-col-head"><span>{col.name}</span><span className="lv-count">{col.cards.length}</span></div>
                {col.cards.map(c => (
                  <div key={c.t} className={`lv-bcard ${c.done ? 'is-done' : ''}`} data-edit="glass">
                    <span className="lv-bcard-t">{c.t}</span>
                    {c.bar != null && <span className="lv-track" data-edit="accent"><span style={{ width: `${c.bar}%` }} /></span>}
                    <span className="lv-bcard-foot"><span className="lv-who" style={{ background: c.c }} /><span className="lv-due">{c.done ? 'Done' : 'Next week'}</span></span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      {editable && marks.map((m, i) => <span key={i} className="lv-mark" style={{ left: m.x, top: m.y, width: m.w, height: m.h, borderRadius: m.r }} />)}
      {editable && hover && (
        <span className={`lv-hover ${hover.on ? 'is-on' : ''} ${hover.kind === selected ? 'is-sel' : ''}`} style={{ left: hover.x, top: hover.y, width: hover.w, height: hover.h, borderRadius: hover.r }}>
          <span className="lv-hover-label">{EDIT_LABELS[hover.kind]}</span>
        </span>
      )}
    </div>
  );
}
