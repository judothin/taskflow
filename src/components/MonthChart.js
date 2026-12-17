import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTeam } from '../context/TeamContext';
import { getCurrentProject } from '../lib/projects';
import { format, isToday, isSameMonth, eachDayOfInterval, startOfMonth, endOfMonth, isAfter, startOfDay, subMonths, getDate, getDaysInMonth } from 'date-fns';
import { openContextMenu, copyText } from '../lib/events';
import { useThemeCustomization } from '../context/ThemeCustomizationContext';

// The month's completions as a bar per day, and the highlights under it.
// Used by Home (your own) and a project's Dashboard view. Styles: .db-chart,
// .db-ins in pages/Dashboard.css.

/** Daily completions for the month, as a bar per day. */
// This project's Completed tab (optionally one day of it); the project you
// were last in when the chart isn't on a project page.
function useDoneLink() {
  const { projectId } = useParams();
  const { activeTeamId } = useTeam();
  const id = projectId || getCurrentProject(activeTeamId) || 'all';
  return (day) => `/projects/${id}/completed${day ? `?day=${day}` : ''}`;
}

export function MonthChart({ completed, month, color }) {
  const days = useMemo(() => eachDayOfInterval({ start: startOfMonth(month), end: endOfMonth(month) }), [month]);
  const counts = useMemo(() => {
    const m = new Map();
    completed.forEach(t => {
      if (!t.date_completed) return;
      const k = format(new Date(t.date_completed), 'yyyy-MM-dd');
      m.set(k, (m.get(k) || 0) + 1);
    });
    return m;
  }, [completed]);
  const max = Math.max(1, ...days.map(d => counts.get(format(d, 'yyyy-MM-dd')) || 0));
  const todayIdx = days.findIndex(d => isToday(d));
  const [hover, setHover] = useState(null);
  // The tooltip keeps showing the last bar while it fades out.
  const [tipAt, setTipAt] = useState(null);
  const barsRef = useRef(null);
  const tipRef = useRef(null);
  const wasOpen = useRef(false);
  const enter = (i) => { setHover(i); setTipAt(i); };
  const navigate = useNavigate();
  const doneLink = useDoneLink();
  const { colors: theme } = useThemeCustomization();
  if (theme.chart) color = null; // the theme's graph colour wins
  const dayMenu = (e, d, n) => openContextMenu(e, {
    title: format(d, 'EEEE, MMM d'),
    sub: `${n} completed`,
    items: [
      { icon: 'done', label: 'See what was completed', disabled: !n, onClick: () => navigate(doneLink(format(d, 'yyyy-MM-dd'))) },
      { icon: 'copy', label: 'Copy count', onClick: () => copyText(`${format(d, 'MMM d')}: ${n} completed`) },
    ],
  });

  // Place the tooltip over the hovered bar's top, kept inside the chart.
  // It glides from bar to bar; when it first opens it appears in place.
  useLayoutEffect(() => {
    const wrap = barsRef.current;
    const tip = tipRef.current;
    if (!wrap || !tip || tipAt == null) { wasOpen.current = false; return; }
    if (hover == null) { wasOpen.current = false; return; }
    const slot = wrap.children[tipAt];
    if (!slot) return;
    const bar = slot.firstElementChild;
    const W = wrap.clientWidth;
    const w = tip.offsetWidth;
    const center = slot.offsetLeft + slot.offsetWidth / 2;
    const x = Math.min(Math.max(center - w / 2, 0), Math.max(0, W - w));
    const top = slot.offsetTop + (bar ? bar.offsetTop : slot.offsetHeight);
    const y = top - tip.offsetHeight - 8;
    tip.style.transition = wasOpen.current ? '' : 'none';
    tip.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    // Point the little arrow at the bar even when the tip is pushed in.
    tip.style.setProperty('--arrow', `${Math.min(Math.max(center - x, 8), w - 8)}px`);
    wasOpen.current = true;
  }, [hover, tipAt]);

  return (
    <div className="db-chart" style={color ? { '--chart': color } : undefined} onMouseLeave={() => setHover(null)}>
      <div className="db-bars" ref={barsRef}>
        {days.map((d, i) => {
          const n = counts.get(format(d, 'yyyy-MM-dd')) || 0;
          const future = isAfter(startOfDay(d), startOfDay(new Date()));
          return (
            <div
              key={i}
              className={`db-bar-slot ${isToday(d) ? 'is-today' : ''} ${hover === i ? 'is-hover' : ''}`}
              onMouseEnter={() => enter(i)}
              onContextMenu={(e) => dayMenu(e, d, n)}
            >
              {n > 0 ? (
                <span className="db-bar" style={{ height: `${Math.max(8, (n / max) * 100)}%`, animationDelay: `${i * 14}ms, 0ms` }} />
              ) : (
                <span className={`db-bar-empty ${future ? 'is-future' : ''}`} />
              )}
            </div>
          );
        })}
        {tipAt != null && (
          <ChartTip
            ref={tipRef}
            open={hover != null}
            text={`${format(days[tipAt], 'MMM d')} · ${counts.get(format(days[tipAt], 'yyyy-MM-dd')) || 0} done`}
          />
        )}
      </div>
      <div className="db-axis mono">
        <span>{format(days[0], 'MMM d')}</span>
        {todayIdx > 3 && todayIdx < days.length - 4 && (
          <span className="db-axis-today" style={{ left: `${((todayIdx + 0.5) / days.length) * 100}%` }}>Today</span>
        )}
        <span>{format(days[days.length - 1], 'MMM d')}</span>
      </div>
    </div>
  );
}

/** Highlights under the chart: totals, top month, best day, pace. */
export function MonthInsights({ completed, month, ready, doneToday }) {
  const navigate = useNavigate();
  const doneLink = useDoneLink();
  const ins = useMemo(() => {
    const byMonth = new Map();
    const byDay = new Map();
    const lastMonth = subMonths(month, 1);
    const dom = getDate(month);
    let thisSoFar = 0;
    let lastSoFar = 0;
    completed.forEach(t => {
      if (!t.date_completed) return;
      const d = new Date(t.date_completed);
      const mk = format(d, 'yyyy-MM');
      const dk = format(d, 'yyyy-MM-dd');
      byMonth.set(mk, (byMonth.get(mk) || 0) + 1);
      byDay.set(dk, (byDay.get(dk) || 0) + 1);
      if (isSameMonth(d, month)) {
        thisSoFar += 1;
      } else if (isSameMonth(d, lastMonth) && getDate(d) <= dom) {
        lastSoFar += 1;
      }
    });
    const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0] || null;


    const topMonth = top(byMonth);
    const bestDay = top(byDay);
    const pace = lastSoFar ? Math.round(((thisSoFar - lastSoFar) / lastSoFar) * 100) : null;
    const avg = thisSoFar / dom;
    const projected = Math.round(avg * getDaysInMonth(month));
    return { topMonth, bestDay, pace, avg, projected, lastSoFar, thisSoFar };
  }, [completed, month]);

  const dash = <span className="t-3">–</span>;
  const rows = [
    { k: 'Done today', v: doneToday ? <span className="t-ok">{doneToday}</span> : '0' },
    { k: 'Total completed', v: <span className="t-ok">{completed.length.toLocaleString()}</span>, allTime: true },
    {
      k: 'Top month',
      v: ins.topMonth ? <>{format(new Date(`${ins.topMonth[0]}-01T00:00:00`), 'MMM yyyy')} <span className="db-ins-n">{ins.topMonth[1]}</span></> : dash,
      allTime: true,
    },
    {
      k: 'Best day',
      v: ins.bestDay ? <>{format(new Date(`${ins.bestDay[0]}T00:00:00`), 'MMM d, yyyy')} <span className="db-ins-n">{ins.bestDay[1]}</span></> : dash,
      allTime: true,
    },
    { k: 'Daily average', v: ins.thisSoFar ? ins.avg.toFixed(1) : dash },
    { k: 'On pace for', v: ins.thisSoFar ? `${ins.projected} this month` : dash },
    {
      k: `vs ${format(subMonths(month, 1), 'MMMM')}`,
      v: ins.pace === null ? dash : (
        <span className={ins.pace >= 0 ? 't-ok' : 'db-ins-down'}>
          {ins.pace >= 0 ? '+' : ''}{ins.pace}% <span className="t-3">({ins.thisSoFar} vs {ins.lastSoFar})</span>
        </span>
      ),
      allTime: true,
    },
  ];

  return (
    <dl className="db-ins">
      {rows.map((r, i) => (
        <div
          key={r.k}
          className="db-ins-row"
          style={{ animationDelay: `${100 + i * 25}ms` }}
          onContextMenu={(e) => {
            const value = e.currentTarget.querySelector('dd')?.innerText.replace(/\s+/g, ' ').trim();
            openContextMenu(e, {
              title: r.k,
              sub: value,
              items: [
                { icon: 'copy', label: 'Copy', onClick: () => copyText(`${r.k}: ${value}`) },
                { icon: 'done', label: 'Open Completed', onClick: () => navigate(doneLink()) },
              ],
            });
          }}
        >
          <dt>{r.k}</dt>
          <dd>{r.allTime && !ready ? dash : r.v}</dd>
        </div>
      ))}
    </dl>
  );
}


/** The chart's one tooltip: an outer box that moves, an inner that fades. */
export const ChartTip = React.forwardRef(function ChartTip({ open, text }, ref) {
  return (
    <span ref={ref} className="db-tip-pos" aria-hidden={!open}>
      <span className={`db-tip ${open ? 'is-on' : ''}`}>{text}</span>
    </span>
  );
});
