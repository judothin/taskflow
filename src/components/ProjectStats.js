import React, { useMemo, useState } from 'react';
import { format, isToday, isSameMonth, subDays, startOfDay, endOfDay } from 'date-fns';
import { Avatar, Icon, fullName } from '../ui';
import { sectionColor, sectionOf, REVIEW } from '../lib/sections';
import { MonthChart, MonthInsights } from './MonthChart';
import { completions } from '../lib/subtasks';
import './ProjectStats.css';
import { useThemeCustomization } from '../context/ThemeCustomizationContext';

const STATUS_BARS = [
  { value: 'critical', label: 'Critical', color: 'var(--st-critical)' },
  { value: 'open', label: 'Open', color: 'var(--st-open)' },
  { value: 'in_progress', label: 'In progress', color: 'var(--st-inprogress)' },
  { value: 'on_hold', label: 'On hold', color: 'var(--st-onhold)' },
];
const DAYS = 30;

function Tile({ label, value, tone, sub, delay }) {
  return (
    <div className="ps-tile" style={{ animationDelay: `${delay}ms` }}>
      <span className="ps-tile-k">{label}</span>
      <span key={value} className={`ps-tile-v num ${tone || ''}`}>{value.toLocaleString()}</span>
      {sub && <span className="ps-tile-sub t-3">{sub}</span>}
    </div>
  );
}

function Card({ title, sub, action, children, className = '', delay = 0 }) {
  return (
    <section className={`ps-card ${className}`} style={{ animationDelay: `${delay}ms` }}>
      <header className="ps-card-head">
        <h3>{title}</h3>
        {sub && <span className="t-3">{sub}</span>}
        {action}
      </header>
      {children}
    </section>
  );
}

/** Vertical bars with a value on top and a label under each. */
function Bars({ items, max }) {
  const top = Math.max(1, max ?? Math.max(...items.map(i => i.value)));
  return (
    <div className="ps-bars">
      {items.map((it, i) => (
        <div key={it.key} className="ps-bar-slot" title={`${it.label}: ${it.value}`}>
          <span className="ps-bar-n num">{it.value}</span>
          <span className="ps-bar-track">
            <span className="ps-bar" style={{ height: `${(it.value / top) * 100}%`, background: it.color || 'var(--chart, var(--accent))', animationDelay: `${i * 40}ms` }} />
          </span>
          <span className="ps-bar-label">{it.icon}{it.label}</span>
        </div>
      ))}
    </div>
  );
}

function Donut({ done, open }) {
  const total = done + open;
  const r = 52;
  const c = 2 * Math.PI * r;
  const frac = total ? done / total : 0;
  return (
    <div className="ps-donut">
      <svg viewBox="0 0 140 140" width="180" height="180" role="img" aria-label={`${done} completed, ${open} incomplete`}>
        <circle cx="70" cy="70" r={r} fill="none" stroke="var(--ps-open)" strokeWidth="18" />
        <circle
          cx="70" cy="70" r={r} fill="none" stroke="var(--ps-done)" strokeWidth="18"
          strokeDasharray={`${c * frac} ${c}`} transform="rotate(-90 70 70)"
          className="ps-donut-arc"
        />
        <text x="70" y="68" textAnchor="middle" className="ps-donut-total">{total.toLocaleString()}</text>
        <text x="70" y="86" textAnchor="middle" className="ps-donut-sub">tasks</text>
      </svg>
      <ul className="ps-legend">
        <li><span style={{ background: 'var(--ps-done)' }} />Completed <b className="num">{done.toLocaleString()}</b></li>
        <li><span style={{ background: 'var(--ps-open)' }} />Incomplete <b className="num">{open.toLocaleString()}</b></li>
      </ul>
    </div>
  );
}

/** Running totals over the last 30 days: all tasks vs completed. */
function OverTime({ tasks }) {
  const [hover, setHover] = useState(null);
  const pts = useMemo(() => {
    const days = Array.from({ length: DAYS }, (_, i) => subDays(new Date(), DAYS - 1 - i));
    const created = tasks.map(t => new Date(t.date_received || t.created_at || 0).getTime()).sort((a, b) => a - b);
    const doneAt = tasks.filter(t => t.status === 'completed' && t.date_completed).map(t => new Date(t.date_completed).getTime()).sort((a, b) => a - b);
    const upTo = (arr, ts) => { let lo = 0; let hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= ts) lo = m + 1; else hi = m; } return lo; };
    return days.map(d => {
      const end = endOfDay(d).getTime();
      return { d, total: upTo(created, end), done: upTo(doneAt, end) };
    });
  }, [tasks]);
  const W = 600; const H = 180; const P = 6;
  const max = Math.max(1, ...pts.map(p => p.total));
  const min = Math.min(...pts.map(p => p.done));
  const lo = Math.max(0, Math.floor(min * 0.9));
  const x = (i) => P + (i / (pts.length - 1)) * (W - P * 2);
  const y = (v) => H - P - ((v - lo) / Math.max(1, max - lo)) * (H - P * 2);
  const area = (k) => `M${x(0)},${H - P} ${pts.map((p, i) => `L${x(i)},${y(p[k])}`).join(' ')} L${x(pts.length - 1)},${H - P} Z`;
  const line = (k) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p[k])}`).join(' ');
  const h = hover != null ? pts[hover] : pts[pts.length - 1];
  return (
    <div className="ps-time">
      <div className="ps-time-read">
        <span className="t-3">{hover != null ? format(h.d, 'MMM d') : 'Today'}</span>
        <span><i style={{ background: 'var(--ps-open)' }} />Total <b className="num">{h.total}</b></span>
        <span><i style={{ background: 'var(--ps-done)' }} />Completed <b className="num">{h.done}</b></span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="ps-time-svg"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const i = Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1));
          setHover(Math.max(0, Math.min(pts.length - 1, i)));
        }}
      >
        <path d={area('total')} className="ps-area-total" />
        <path d={area('done')} className="ps-area-done" />
        <path d={line('total')} className="ps-line-total" />
        <path d={line('done')} className="ps-line-done" />
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={P} y2={H - P} className="ps-time-hair" />}
      </svg>
      <div className="ps-time-axis mono t-4">
        <span>{format(pts[0].d, 'MMM d')}</span>
        <span>{format(pts[Math.floor(pts.length / 2)].d, 'MMM d')}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

/** A project's Dashboard view: counts and charts for the project's tasks. */
export default function ProjectStats({ tasks, users, ready, color, sections = null, onEditSections = null, canEditSections = false }) {
  const s = useMemo(() => {
    const today = startOfDay(new Date());
    const open = tasks.filter(t => t.status !== 'completed');
    const done = tasks.filter(t => t.status === 'completed');
    const overdue = open.filter(t => t.due_date && new Date(`${t.due_date}T23:59:59`) < today);
    const byStatus = sections
      ? [...sections, REVIEW].map(s => ({ key: s.key, label: s.label, color: sectionColor(s), value: open.filter(t => sectionOf(t, sections) === s.key).length }))
      : STATUS_BARS.map(b => ({ key: b.value, label: b.label, color: b.color, value: open.filter(t => (t.status === 'critical' ? 'critical' : t.status) === b.value).length }))
        .filter(b => b.value || b.key !== 'critical');
    const people = new Map();
    open.forEach(t => {
      const ids = t.assignee_ids?.length ? t.assignee_ids : [t.assignee_id || 'none'];
      ids.forEach(k => people.set(k, (people.get(k) || 0) + 1));
    });
    const byPerson = [...people.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, n]) => {
      const u = users.find(x => x.id === id);
      return {
        key: id,
        value: n,
        label: id === 'none' ? 'Unassigned' : (u ? (u.first_name || fullName(u)) : 'Someone'),
        icon: u ? <Avatar person={u} name={fullName(u)} size={18} /> : null,
      };
    });
    // The month chart and its highlights count ticked subtasks too.
    const finished = completions(tasks);
    const monthDone = finished.filter(c => c.date_completed && isSameMonth(new Date(c.date_completed), new Date()));
    const doneToday = finished.filter(c => c.date_completed && isToday(new Date(c.date_completed))).length;
    return { open, done, overdue, byStatus, byPerson, finished, monthDone, doneToday };
  }, [tasks, users, sections]);

  const month = new Date();
  const { colors: theme } = useThemeCustomization();
  return (
    <div className="ps" style={color && !theme.chart ? { '--chart': color, '--ps-done': color } : undefined}>
      <div className="ps-tiles">
        <Tile label="Total completed" value={s.done.length} tone="t-ok" delay={0} />
        <Tile label="Total incomplete" value={s.open.length} delay={30} />
        <Tile label="Total overdue" value={s.overdue.length} tone={s.overdue.length ? 't-bad' : ''} sub="Past their due date" delay={60} />
        <Tile label="Total tasks" value={tasks.length} delay={90} />
      </div>

      <div className="ps-grid">
        <Card
          title="Incomplete tasks by section" delay={80}
          action={onEditSections && <button type="button" className="btn btn-ghost btn-sm ps-edit" onClick={onEditSections}><Icon name="edit" size={13} />{canEditSections ? 'Edit sections' : 'Reorder'}</button>}
        >
          <Bars items={s.byStatus} />
        </Card>
        <Card title="Tasks by completion status" delay={110}>
          <Donut done={s.done.length} open={s.open.length} />
        </Card>
        <Card title="Open tasks by assignee" delay={140}>
          {s.byPerson.length ? <Bars items={s.byPerson} /> : <p className="ps-empty t-3">Nothing open.</p>}
        </Card>
        <Card title="Task completion over time" sub="Last 30 days" delay={170}>
          <OverTime tasks={tasks} />
        </Card>
        <Card title={`Completed in ${format(month, 'MMMM')}`} sub={`${s.monthDone.length} so far`} className="ps-wide" delay={200}>
          <div className="ps-month">
            <MonthChart completed={s.monthDone} month={month} color={theme.chart ? null : color} />
            <MonthInsights completed={s.finished} month={month} ready={ready} doneToday={s.doneToday} />
          </div>
        </Card>
      </div>
    </div>
  );
}
