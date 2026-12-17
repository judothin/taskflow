import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isToday, startOfDay, subDays, getDate, format } from 'date-fns';
import { ChartTip } from './MonthChart';

// Three tiles under Home's month chart: done today, the all-time total and
// the daily average, each with a small picture and the month chart's
// tooltip on hover. Counts only — nothing is compared with another day,
// week or month. Styles: .db-stats in pages/Dashboard.css.

const DAYS = 90;
const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const WEEKDAYS = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];
const hourLabel = (h) => (h === 0 ? '12 am' : h === 12 ? '12 pm' : h < 12 ? `${h} am` : `${h - 12} pm`);

/**
 * A tile with one tooltip. Its chart calls show(text, x, y) with a point in
 * page coordinates (the tip sits just above it) and hide().
 */
function Tile({ label, value, delay, children }) {
  const tileRef = useRef(null);
  const tipRef = useRef(null);
  const wasOpen = useRef(false);
  const [at, setAt] = useState(null); // { x, y } while hovering
  const [text, setText] = useState('');

  useLayoutEffect(() => {
    const tile = tileRef.current;
    const el = tipRef.current;
    if (!tile || !el || !at) { wasOpen.current = false; return; }
    const box = tile.getBoundingClientRect();
    const w = el.offsetWidth;
    const cx = at.x - box.left;
    const x = Math.min(Math.max(cx - w / 2, 6), Math.max(6, box.width - w - 6));
    const y = at.y - box.top - el.offsetHeight - 8;
    el.style.transition = wasOpen.current ? '' : 'none';
    el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    el.style.setProperty('--arrow', `${Math.min(Math.max(cx - x, 8), w - 8)}px`);
    wasOpen.current = true;
  }, [at, text]);

  const show = (t, x, y) => { setText(t); setAt({ x, y }); };
  const hide = () => setAt(null);

  return (
    <div className="db-stat" ref={tileRef} style={{ animationDelay: delay }}>
      <span className="eyebrow">{label}</span>
      <span key={value} className="db-stat-n num">{value}</span>
      {children(show, hide)}
      <ChartTip ref={tipRef} open={!!at} text={text} />
    </div>
  );
}

/** A 24-hour clock face: each hour's segment glows by how much you did then. */
function DayRing({ hours, show, hide }) {
  const max = Math.max(1, ...hours);
  const R = 30;
  const C = 2 * Math.PI * R;
  const seg = C / 24;
  const now = new Date().getHours() + new Date().getMinutes() / 60;
  const hand = (now / 24) * 2 * Math.PI - Math.PI / 2;
  const [on, setOn] = useState(null);
  // Point at an hour anywhere on the dial, not just on a thin segment.
  const over = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const ang = Math.atan2(e.clientY - cy, e.clientX - cx) + Math.PI / 2;
    const h = Math.floor(((((ang / (2 * Math.PI)) * 24) % 24) + 24) % 24);
    if (h === on) return;
    const mid = ((h + 0.5) / 24) * 2 * Math.PI - Math.PI / 2;
    const r = (box.width / 80) * R;
    setOn(h);
    show(`${hourLabel(h)} · ${hours[h]} done`, cx + Math.cos(mid) * r, cy + Math.sin(mid) * r - 4);
  };
  return (
    <svg className="db-ring" viewBox="0 0 80 80" onMouseMove={over} onMouseLeave={() => { setOn(null); hide(); }} aria-hidden="true">
      <circle cx="40" cy="40" r={R} className="db-ring-track" />
      {hours.map((n, h) => ((n || on === h) ? (
        <circle
          key={h} cx="40" cy="40" r={R} className={`db-ring-seg ${on === h ? 'is-on' : ''}`}
          style={{ opacity: n ? 0.35 + 0.65 * (n / max) : 0.3, animationDelay: `${h * 25}ms` }}
          strokeDasharray={`${seg - 1.2} ${C - seg + 1.2}`}
          strokeDashoffset={-(h * seg) + C / 4}
        />
      ) : null))}
      <line x1="40" y1="40" x2={40 + Math.cos(hand) * 21} y2={40 + Math.sin(hand) * 21} className="db-ring-hand" />
      <circle cx="40" cy="40" r="2.4" className="db-ring-pin" />
    </svg>
  );
}

/** The running total over the last few months: a line that only ever climbs. */
function Climb({ points, show, hide }) {
  const W = 160, H = 56;
  const min = points[0].n, max = Math.max(min + 1, points[points.length - 1].n);
  const xy = points.map((p, i) => [(i / (points.length - 1)) * W, H - 4 - ((p.n - min) / (max - min)) * (H - 10)]);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const [on, setOn] = useState(null);
  const over = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * (points.length - 1));
    if (i === on) return;
    setOn(i);
    const p = points[i];
    show(`${format(p.day, 'MMM d')} · ${p.n.toLocaleString()} total`,
      box.left + (xy[i][0] / W) * box.width, box.top + (xy[i][1] / H) * box.height);
  };
  const pt = on == null ? xy[xy.length - 1] : xy[on];
  return (
    <svg className="db-climb" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onMouseMove={over} onMouseLeave={() => { setOn(null); hide(); }} aria-hidden="true">
      <defs>
        <linearGradient id="db-climb-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--chart)" stopOpacity="0.45" />
          <stop offset="1" stopColor="var(--chart)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${W} ${H} L0 ${H} Z`} fill="url(#db-climb-fill)" />
      <path d={line} className="db-climb-line" />
      {on != null && <line x1={pt[0]} x2={pt[0]} y1={0} y2={H} className="db-climb-rule" />}
      <circle cx={on == null ? pt[0] - 2.5 : pt[0]} cy={pt[1]} r="3" className="db-climb-dot" />
    </svg>
  );
}

/** Your week: the average finished on each weekday. */
function Week({ avgs, show, hide }) {
  const max = Math.max(0.0001, ...avgs);
  const today = (new Date().getDay() + 6) % 7;
  const [on, setOn] = useState(null);
  return (
    <div className="db-week" onMouseLeave={() => { setOn(null); hide(); }} aria-hidden="true">
      {avgs.map((a, i) => (
        <span
          key={i}
          className={`db-week-day ${i === today ? 'is-today' : ''} ${on === i ? 'is-on' : ''}`}
          onMouseEnter={(e) => {
            setOn(i);
            const bar = e.currentTarget.querySelector('.db-week-bar > span').getBoundingClientRect();
            show(`${WEEKDAYS[i]} · ${a.toFixed(1)} a day`, bar.left + bar.width / 2, bar.top);
          }}
        >
          <span className="db-week-bar"><span style={{ height: `${Math.max(6, (a / max) * 100)}%`, animationDelay: `${i * 40}ms` }} /></span>
          <span className="db-week-l mono">{WEEK[i]}</span>
        </span>
      ))}
    </div>
  );
}

/** finished: every completion ({ date_completed }); monthDone: this month's. */
export default function MonthStats({ finished, monthDone }) {
  const { today, hours, total, climb, average, weekAvgs } = useMemo(() => {
    const dates = finished.filter(c => c.date_completed).map(c => new Date(c.date_completed));
    const todays = dates.filter(d => isToday(d));
    const h = Array(24).fill(0);
    todays.forEach(d => { h[d.getHours()] += 1; });
    // Running total at the end of each of the last DAYS days.
    const start = startOfDay(subDays(new Date(), DAYS - 1));
    const perDay = new Map();
    let before = 0;
    dates.forEach(d => {
      if (d < start) { before += 1; return; }
      const k = format(d, 'yyyy-MM-dd');
      perDay.set(k, (perDay.get(k) || 0) + 1);
    });
    const pts = [];
    let run = before;
    for (let i = 0; i < DAYS; i += 1) {
      const day = subDays(new Date(), DAYS - 1 - i);
      run += perDay.get(format(day, 'yyyy-MM-dd')) || 0;
      pts.push({ day, n: run });
    }
    // Average per weekday, over the weeks you've been finishing things.
    const byDay = Array(7).fill(0);
    dates.forEach(d => { byDay[(d.getDay() + 6) % 7] += 1; });
    const first = dates.length ? Math.min(...dates.map(d => d.getTime())) : Date.now();
    const weeks = Math.max(1, Math.ceil((Date.now() - first) / (7 * 864e5)));
    return {
      today: todays.length, hours: h, total: dates.length, climb: pts,
      average: monthDone.length / getDate(new Date()),
      weekAvgs: byDay.map(n => n / weeks),
    };
  }, [finished, monthDone]);

  return (
    <div className="db-stats">
      <Tile label="Done today" value={today} delay="0ms">
        {(show, hide) => <DayRing hours={hours} show={show} hide={hide} />}
      </Tile>
      <Tile label="Total" value={total.toLocaleString()} delay="70ms">
        {(show, hide) => <Climb points={climb} show={show} hide={hide} />}
      </Tile>
      <Tile label="Daily average" value={average.toFixed(1)} delay="140ms">
        {(show, hide) => <Week avgs={weekAvgs} show={show} hide={hide} />}
      </Tile>
    </div>
  );
}
