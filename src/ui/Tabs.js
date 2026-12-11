import React, { useLayoutEffect, useRef, useState } from 'react';
import { useSortable } from '../lib/sortable';

/**
 * Underline tabs with a count chip. The underline slides between tabs.
 *   <Tabs value={tab} onChange={setTab}
 *     items={[{ value: 'mine', label: 'Waiting on me', count: 7 }, …]} />
 *
 * Give onMove(from, to, after) to let people drag tabs into their own
 * order, and onItemMenu(value, event) for a right-click menu on a tab.
 */
export default function Tabs({ items, value, onChange, onMove, onItemMenu, className = '' }) {
  const wrap = useRef(null);
  const [ink, setInk] = useState(null);
  const sort = useSortable({ ids: items.map(it => it.value), axis: 'x', onMove: (from, to, after) => onMove?.(from, to, after) });
  const drag = sort.dragging;

  useLayoutEffect(() => {
    const el = wrap.current?.querySelector('.tab.is-on');
    if (!el) { setInk(null); return undefined; }
    const measure = () => setInk({ x: el.offsetLeft, w: el.offsetWidth });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [value, items]);

  const dragProps = (it) => (!onMove ? {} : { ...sort.item(it.value), ...sort.handle(it.value) });

  return (
    <div ref={wrap} className={`tabs ${onMove ? 'is-sortable' : ''} ${drag != null ? 'is-dragging' : ''} ${className}`} role="tablist">
      {items.map(it => {
        return (
          <button
            key={it.value}
            type="button"
            role="tab"
            aria-selected={value === it.value}
            className={`tab ${value === it.value ? 'is-on' : ''} ${onMove ? sort.ghost(it.value) : ''}`}
            onClick={() => onChange(it.value)}
            onContextMenu={onItemMenu ? (e) => { e.preventDefault(); onItemMenu(it.value, e); } : undefined}
            {...dragProps(it)}
          >
            {it.label}
            {it.count != null && <span key={it.count} className="tab-count bump">{it.count}</span>}
          </button>
        );
      })}
      {ink && drag == null && <span className="tabs-ink" style={{ width: ink.w, transform: `translateX(${ink.x}px)` }} />}
    </div>
  );
}
