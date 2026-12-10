import React, { useEffect, useMemo, useState } from 'react';
import {
  format, parseISO, startOfMonth, endOfMonth, startOfWeek, endOfWeek,
  eachDayOfInterval, isSameDay, isSameMonth, isToday, addMonths, addDays, nextMonday,
  differenceInCalendarDays, startOfToday, isWithinInterval, isBefore,
} from 'date-fns';
import { Icon, Menu, useMenu, Segmented } from '../ui';
import { dueLabel } from '../lib/dueDates';
import './DatePicker.css';

const DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const iso = (d) => format(d, 'yyyy-MM-dd');

// Calendar popover date picker. Dates are 'yyyy-MM-dd' strings (or null):
// a due date is a calendar day, not a point in time.
//   value / onChange(due, start)  — the (end) date; with `range`, a start too
//   start   — the range's first day (null for a single day)
//   range   — offer "Range": pick a first and a last day
//   variant="input"  — bordered field (forms)
//   variant="inline" — quiet text, for label/value rows in a sheet
//   variant="badge"  — small chip; red when overdue, amber when due soon
//   variant="cell"   — plain text in a table cell, "—" when empty
// Clicks inside never reach the row or card the picker sits in.
export default function DatePicker({
  value, start = null, onChange, range = false,
  placeholder = 'No due date', disabled = false, variant = 'input', completed = false, className = '', compact = false,
}) {
  const menu = useMenu();
  const selected = value ? parseISO(value) : null;
  const from = start && value ? parseISO(start) : null;
  const [view, setView] = useState(() => startOfMonth(from || selected || new Date()));
  const [dir, setDir] = useState('next');
  const [mode, setMode] = useState(from ? 'range' : 'single');
  const [anchor, setAnchor] = useState(null); // first day picked in range mode
  const [hover, setHover] = useState(null);

  useEffect(() => {
    if (!menu.open) return;
    setView(startOfMonth(from || selected || new Date()));
    setMode(from ? 'range' : 'single');
    setAnchor(null);
    setHover(null);
  }, [menu.open]);

  const days = useMemo(() => eachDayOfInterval({
    start: startOfWeek(startOfMonth(view)),
    end: endOfWeek(endOfMonth(view)),
  }), [view]);

  const step = (n) => { setDir(n > 0 ? 'next' : 'prev'); setView(m => addMonths(m, n)); };
  const done = (due, first = null) => { onChange(due, first); menu.close(); };
  const pick = (d) => {
    if (mode === 'single') { done(iso(d)); return; }
    if (!anchor) { setAnchor(d); return; }
    const [a, b] = isBefore(d, anchor) ? [d, anchor] : [anchor, d];
    done(iso(b), isSameDay(a, b) ? null : iso(a));
  };

  // What the calendar shades: the range being picked (anchor → hover), else the saved one.
  const shade = anchor
    ? (hover ? (isBefore(hover, anchor) ? { start: hover, end: anchor } : { start: anchor, end: hover }) : { start: anchor, end: anchor })
    : (from && selected ? { start: from, end: selected } : null);

  const away = selected ? differenceInCalendarDays(selected, startOfToday()) : null;
  const urgency = selected && !completed ? (away < 0 ? 'late' : away <= 2 ? 'soon' : '') : '';
  const label = selected ? dueLabel(start, value, { year: variant === 'input' || variant === 'inline' }) : placeholder;
  const toggle = (e) => { e.stopPropagation(); if (!disabled) menu.toggle(); };
  const stop = (e) => e.stopPropagation();

  let trigger;
  if (variant === 'inline') {
    trigger = (
      <button ref={menu.anchorRef} type="button" className={`meta-btn ${selected ? `dp-inline-${urgency}` : 't-3'} ${className}`} onClick={toggle} disabled={disabled}>
        {label}
      </button>
    );
  } else if (variant === 'badge') {
    trigger = (
      <button ref={menu.anchorRef} type="button" className={`dp-badge ${urgency ? `dp-badge-${urgency}` : ''} ${selected ? '' : 'is-empty'} ${compact ? 'is-compact' : ''} ${className}`} onClick={toggle} title={selected ? 'Change due date' : 'Add a due date'} aria-expanded={menu.open} aria-label={selected ? `Due ${label}. Change` : 'Add a due date'}>
        <Icon name="calendar" size={12} />{selected ? label : (compact ? null : placeholder)}
      </button>
    );
  } else if (variant === 'cell') {
    trigger = (
      <button ref={menu.anchorRef} type="button" className={`dp-cell mono ${urgency === 'late' ? 't-bad' : ''} ${selected ? '' : 'is-empty'} ${className}`} onClick={toggle} title={selected ? 'Change due date' : 'Add a due date'}>
        {selected ? label : placeholder}
      </button>
    );
  } else {
    trigger = (
      <button ref={menu.anchorRef} type="button" className={`input dp-trigger ${className}`} onClick={toggle} disabled={disabled}>
        <Icon name="calendar" size={14} className="t-3" />
        <span className={`truncate ${selected ? '' : 't-4'}`} style={{ flex: 1, textAlign: 'left' }}>{label}</span>
        {value && (
          <span className="dp-clear" role="button" aria-label="Clear date" onClick={(e) => { e.stopPropagation(); onChange(null, null); }}>
            <Icon name="x" size={12} />
          </span>
        )}
      </button>
    );
  }

  const today = startOfToday();
  const quick = [
    { label: 'Today', d: today },
    { label: 'Tomorrow', d: addDays(today, 1) },
    { label: 'Next week', d: nextMonday(today) },
    { label: 'In 2 weeks', d: addDays(today, 14) },
  ];

  return (
    <>
      {trigger}
      <Menu {...menu.props} width={284} className="dp-menu" align={compact ? 'end' : 'start'}>
        {/* The menu is portalled but still inside the row in React's tree: keep its clicks here. */}
        <div onClick={stop} onContextMenu={stop} onDoubleClick={stop}>
          {range && (
            <Segmented
              size="sm"
              className="dp-mode"
              value={mode}
              onChange={(m) => { setMode(m); setAnchor(null); }}
              options={[{ value: 'single', label: 'Single day' }, { value: 'range', label: 'Range' }]}
            />
          )}
          {mode === 'single' ? (
            <div className="dp-quick">
              {quick.map(q => (
                <button key={q.label} type="button" className={`dp-chip ${selected && isSameDay(q.d, selected) && !from ? 'is-on' : ''}`} onClick={() => done(iso(q.d))}>
                  {q.label}<span className="dp-chip-d">{format(q.d, 'EEE')}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="dp-hint">{anchor ? `From ${format(anchor, 'MMM d')}, pick the last day` : 'Pick the first day, then the last'}</p>
          )}
          <div className="dp-head">
            <button type="button" className="dp-nav" onClick={() => step(-1)} aria-label="Previous month"><Icon name="chevronLeft" size={15} /></button>
            <span key={format(view, 'yyyy-MM')} className="dp-month">{format(view, 'MMMM yyyy')}</span>
            <button type="button" className="dp-nav" onClick={() => step(1)} aria-label="Next month"><Icon name="chevronRight" size={15} /></button>
          </div>
          <div className="dp-grid">
            {DOW.map(d => <span key={d} className="dp-dow">{d}</span>)}
          </div>
          <div key={format(view, 'yyyy-MM')} className={`dp-grid dp-days dp-${dir}`} onMouseLeave={() => setHover(null)}>
            {days.map(d => {
              const inShade = shade && isWithinInterval(d, shade);
              const edge = shade && (isSameDay(d, shade.start) || isSameDay(d, shade.end));
              const on = shade ? edge : (selected && isSameDay(d, selected));
              return (
                <button
                  key={d.getTime()}
                  type="button"
                  className={[
                    'dp-day',
                    isSameMonth(d, view) ? '' : 'is-out',
                    on ? 'is-on' : '',
                    inShade && !edge ? 'is-in' : '',
                    shade && isSameDay(d, shade.start) && !isSameDay(shade.start, shade.end) ? 'is-start' : '',
                    shade && isSameDay(d, shade.end) && !isSameDay(shade.start, shade.end) ? 'is-end' : '',
                    isToday(d) ? 'is-today' : '',
                  ].join(' ')}
                  onMouseEnter={() => anchor && setHover(d)}
                  onClick={() => pick(d)}
                >
                  {format(d, 'd')}
                </button>
              );
            })}
          </div>
          <div className="dp-foot">
            <span className="dp-foot-label t-3">{selected ? label : 'No date'}</span>
            {value && <button type="button" className="btn btn-ghost btn-sm" onClick={() => done(null, null)}>Clear</button>}
          </div>
        </div>
      </Menu>
    </>
  );
}
