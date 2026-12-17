import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  format, parseISO, addMonths, subMonths, startOfMonth, endOfMonth, startOfWeek, endOfWeek,
  eachDayOfInterval, isSameMonth, isToday, differenceInCalendarDays, addDays,
} from 'date-fns';
import { taskTitle } from '../lib/taskText';
import { openTask, openTaskMenu, openNewTask } from '../lib/events';
import { statusInfo } from '../lib/sections';
import { setTaskDue } from '../lib/dueDates';
import { assigneesOf } from '../lib/assignees';
import { Avatar, Icon } from '../ui';
import './ProjectCalendar.css';

// ============================================================
// A project's Calendar view: a month of weeks with each task on its due
// day, or as a bar across its range (due_start → due_date). Drag a task to
// another day to move it (a range keeps its length); drag one from "No
// date" onto a day to schedule it; click a day's + to add a task due then.
// ============================================================

const LANES = 3;               // bars shown per week before "+N more"
const day = (d) => format(d, 'yyyy-MM-dd');

// The first and last day of a task on the calendar, or null with no date.
function spanOf(t) {
  if (!t.due_date) return null;
  const end = t.due_date;
  const start = t.due_start && t.due_start < end ? t.due_start : end;
  return { start, end };
}

// Lay a week's tasks into lanes: each gets the first lane free across all
// its days in this week. → [{ t, lane, from, to }] (from/to: 0–6).
function layWeek(tasks, days) {
  const first = day(days[0]), last = day(days[6]);
  const items = tasks
    .map(t => ({ t, s: spanOf(t) }))
    .filter(x => x.s && x.s.start <= last && x.s.end >= first)
    .map(x => ({
      t: x.t,
      from: Math.max(0, differenceInCalendarDays(parseISO(x.s.start), days[0])),
      to: Math.min(6, differenceInCalendarDays(parseISO(x.s.end), days[0])),
      cutStart: x.s.start < first,
      cutEnd: x.s.end > last,
    }))
    // Longer bars first so they keep the top lanes, then by start day.
    .sort((a, b) => a.from - b.from || (b.to - b.from) - (a.to - a.from) || (a.t.status === 'completed') - (b.t.status === 'completed'));
  const used = [];
  items.forEach(it => {
    let lane = 0;
    while ((used[lane] || []).some(([f, e]) => it.from <= e && it.to >= f)) lane += 1;
    (used[lane] = used[lane] || []).push([it.from, it.to]);
    it.lane = lane;
  });
  return items;
}

function Chip({ it, onDragStart, onDragEnd, dragging }) {
  const { t } = it;
  const s = statusInfo(t);
  const done = t.status === 'completed';
  return (
    <button
      type="button"
      draggable
      className={`pc-chip ${it.to > it.from ? 'is-range' : ''} ${done ? 'is-done' : ''} ${it.cutStart ? 'cut-start' : ''} ${it.cutEnd ? 'cut-end' : ''} ${dragging ? 'is-dragging' : ''}`}
      style={{ gridColumn: `${it.from + 1} / ${it.to + 2}`, gridRow: it.lane + 2, '--sec': s.color }}
      onClick={() => openTask(t)}
      onContextMenu={(e) => openTaskMenu(e, t)}
      onDragStart={(e) => onDragStart(e, t)}
      onDragEnd={onDragEnd}
      title={`${taskTitle(t)} · ${s.label}`}
    >
      <i className="pc-dot" aria-hidden="true" />
      <span className="truncate">{taskTitle(t)}</span>
    </button>
  );
}

export default function ProjectCalendar({ tasks, users = [], projectId, loading }) {
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [showDone, setShowDone] = useState(true);
  const [trayOpen, setTrayOpen] = useState(false);
  const [more, setMore] = useState(null);       // { key, x, y } the day whose "+N more" is open
  const [drag, setDrag] = useState(null);       // { id, offset, len } while dragging
  const [over, setOver] = useState(null);       // the day under the pointer while dragging
  const dragRef = useRef(null);
  dragRef.current = drag;

  const userById = useMemo(() => new Map(users.map(u => [u.id, u])), [users]);
  const shown = useMemo(() => tasks.filter(t => showDone || t.status !== 'completed'), [tasks, showDone]);
  const undated = useMemo(() => tasks.filter(t => !t.due_date && t.status !== 'completed'), [tasks]);

  const weeks = useMemo(() => {
    const days = eachDayOfInterval({ start: startOfWeek(startOfMonth(month)), end: endOfWeek(endOfMonth(month)) });
    const out = [];
    for (let i = 0; i < days.length; i += 7) out.push(days.slice(i, i + 7));
    return out;
  }, [month]);

  // Esc / click elsewhere closes a day's list.
  useEffect(() => {
    if (!more) return undefined;
    const close = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !e.target.closest('.pc-more-pop')) setMore(null); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [more]);

  // ── Dragging a task onto a day ──
  const dayAt = (x, y) => {
    const el = document.elementsFromPoint(x, y).find(n => n.dataset && n.dataset.pcDay);
    return el ? el.dataset.pcDay : null;
  };
  const onDragStart = (e, t) => {
    const s = spanOf(t);
    const grabbed = dayAt(e.clientX, e.clientY);
    // A range keeps its length, and the day you grabbed it by follows the pointer.
    const offset = s && grabbed ? Math.max(0, differenceInCalendarDays(parseISO(grabbed), parseISO(s.start))) : 0;
    const len = s ? differenceInCalendarDays(parseISO(s.end), parseISO(s.start)) : 0;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(t.id));
    setMore(null);
    requestAnimationFrame(() => setDrag({ id: t.id, offset, len }));
  };
  const onDragEnd = () => { setDrag(null); setOver(null); };
  const onDragOver = (e) => {
    if (!dragRef.current) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const d = dayAt(e.clientX, e.clientY);
    if (d !== over) setOver(d);
  };
  const onDrop = (e) => {
    const d = dragRef.current;
    if (!d) return;
    e.preventDefault();
    const target = dayAt(e.clientX, e.clientY);
    setDrag(null); setOver(null);
    const t = tasks.find(x => x.id === d.id);
    if (!t || !target) return;
    const start = addDays(parseISO(target), -d.offset);
    const end = addDays(start, d.len);
    const s = spanOf(t);
    if (s && s.start === day(start) && s.end === day(end)) return;
    setTaskDue(t, day(end), d.len ? day(start) : null);
  };
  // The days the dragged task would cover, to light them up.
  const target = useMemo(() => {
    if (!drag || !over) return null;
    const start = addDays(parseISO(over), -drag.offset);
    return { start: day(start), end: day(addDays(start, drag.len)) };
  }, [drag, over]);

  const dayTasks = (key) => shown.filter(t => { const s = spanOf(t); return s && s.start <= key && s.end >= key; });

  return (
    <div className={`pc ${drag ? 'is-dragging' : ''}`} onDragOver={onDragOver} onDrop={onDrop}>
      <div className="pc-head">
        <h2 className="pc-month">{format(month, 'MMMM')} <span>{format(month, 'yyyy')}</span></h2>
        <div className="pc-nav">
          <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={() => setMonth(m => subMonths(m, 1))} aria-label="Previous month"><Icon name="chevronLeft" size={15} /></button>
          <button type="button" className="btn btn-sm" onClick={() => setMonth(startOfMonth(new Date()))}>Today</button>
          <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={() => setMonth(m => addMonths(m, 1))} aria-label="Next month"><Icon name="chevronRight" size={15} /></button>
        </div>
        <div className="pc-tools">
          <button type="button" className={`chip-toggle ${showDone ? 'is-on' : ''}`} onClick={() => setShowDone(v => !v)} aria-pressed={showDone}>
            <Icon name="check" size={13} />Completed
          </button>
          <button type="button" className={`chip-toggle ${trayOpen ? 'is-on' : ''}`} onClick={() => setTrayOpen(v => !v)} aria-pressed={trayOpen}>
            <Icon name="calendar" size={13} />No date<span className="count">{undated.length}</span>
          </button>
        </div>
      </div>

      <div className={`pc-body ${trayOpen ? 'has-tray' : ''}`}>
        <div className={`pc-cal ${loading ? 'is-loading' : ''}`}>
          <div className="pc-dow">
            {weeks[0].map(d => <span key={d.getDay()}>{format(d, 'EEE')}</span>)}
          </div>
          {weeks.map(days => {
            const items = layWeek(shown, days);
            const hidden = days.map((_, i) => items.filter(it => it.lane >= LANES && it.from <= i && it.to >= i).length);
            return (
              <div key={day(days[0])} className="pc-week">
                {/* The day cells: background, numbers, the + and drop targets. */}
                {days.map((d, i) => {
                  const key = day(d);
                  const lit = target && key >= target.start && key <= target.end;
                  return (
                    <div
                      key={key}
                      data-pc-day={key}
                      className={`pc-day ${isSameMonth(d, month) ? '' : 'is-out'} ${isToday(d) ? 'is-today' : ''} ${lit ? 'is-target' : ''}`}
                      style={{ gridColumn: i + 1 }}
                    >
                      <span className="pc-num">{format(d, d.getDate() === 1 ? 'MMM d' : 'd')}</span>
                      <button
                        type="button" className="pc-add" title={`Add a task due ${format(d, 'MMM d')}`} aria-label={`Add a task due ${format(d, 'MMM d')}`}
                        onClick={() => openNewTask({ project_id: projectId, due_date: key })}
                      >
                        <Icon name="plus" size={13} />
                      </button>
                    </div>
                  );
                })}
                {items.filter(it => it.lane < LANES).map(it => (
                  <Chip key={it.t.id} it={it} onDragStart={onDragStart} onDragEnd={onDragEnd} dragging={drag?.id === it.t.id} />
                ))}
                {hidden.map((n, i) => n > 0 && (
                  <button
                    key={`more${i}`} type="button" className="pc-more" style={{ gridColumn: i + 1, gridRow: LANES + 2 }}
                    onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMore({ key: day(days[i]), x: r.left, y: r.bottom }); }}
                  >
                    +{n} more
                  </button>
                ))}
              </div>
            );
          })}
        </div>

        {trayOpen && (
          <aside className="pc-tray">
            <div className="pc-tray-head">No date <span className="count">{undated.length}</span></div>
            <p className="pc-tray-hint">Drag one onto a day to schedule it.</p>
            <div className="pc-tray-list">
              {undated.map(t => (
                <button
                  key={t.id} type="button" draggable className={`pc-tray-item ${drag?.id === t.id ? 'is-dragging' : ''}`}
                  style={{ '--sec': statusInfo(t).color }}
                  onClick={() => openTask(t)} onContextMenu={(e) => openTaskMenu(e, t)}
                  onDragStart={(e) => onDragStart(e, t)} onDragEnd={onDragEnd}
                >
                  <i className="pc-dot" aria-hidden="true" />
                  <span className="truncate">{taskTitle(t)}</span>
                  {assigneesOf(t)[0] && userById.get(assigneesOf(t)[0]) && <Avatar person={userById.get(assigneesOf(t)[0])} size={18} />}
                </button>
              ))}
              {!undated.length && <div className="pc-tray-empty">Every open task has a date.</div>}
            </div>
          </aside>
        )}
      </div>

      {more && (
        <div className="pc-more-pop menu" style={{ left: Math.min(more.x, window.innerWidth - 280), top: Math.min(more.y + 4, window.innerHeight - 320) }}>
          <div className="pc-more-head">{format(parseISO(more.key), 'EEEE, MMM d')}</div>
          {dayTasks(more.key).map(t => (
            <button
              key={t.id} type="button" className={`pc-tray-item ${t.status === 'completed' ? 'is-done' : ''}`} style={{ '--sec': statusInfo(t).color }}
              onClick={() => { setMore(null); openTask(t); }} onContextMenu={(e) => openTaskMenu(e, t)}
            >
              <i className="pc-dot" aria-hidden="true" />
              <span className="truncate">{taskTitle(t)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
