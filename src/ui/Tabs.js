import React, { useLayoutEffect, useRef, useState } from 'react';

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
  const [drag, setDrag] = useState(null); // value being dragged
  const [drop, setDrop] = useState(null); // { value, after }

  useLayoutEffect(() => {
    const el = wrap.current?.querySelector('.tab.is-on');
    if (!el) { setInk(null); return undefined; }
    const measure = () => setInk({ x: el.offsetLeft, w: el.offsetWidth });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [value, items]);

  const end = () => { setDrag(null); setDrop(null); };
  const dragProps = (it) => (!onMove ? {} : {
    draggable: true,
    onDragStart: (e) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', it.value);
      setDrag(it.value);
    },
    onDragOver: (e) => {
      if (!drag) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const r = e.currentTarget.getBoundingClientRect();
      const after = e.clientX > r.left + r.width / 2;
      if (drop?.value !== it.value || drop?.after !== after) setDrop({ value: it.value, after });
    },
    onDrop: (e) => {
      e.preventDefault();
      if (drag && drop) onMove(drag, drop.value, drop.after);
      end();
    },
    onDragEnd: end,
  });

  return (
    <div ref={wrap} className={`tabs ${onMove ? 'is-sortable' : ''} ${drag ? 'is-dragging' : ''} ${className}`} role="tablist">
      {items.map(it => {
        const mark = drag && drop?.value === it.value && drag !== it.value ? (drop.after ? 'drop-after' : 'drop-before') : '';
        return (
          <button
            key={it.value}
            type="button"
            role="tab"
            aria-selected={value === it.value}
            className={`tab ${value === it.value ? 'is-on' : ''} ${drag === it.value ? 'is-drag' : ''} ${mark}`}
            onClick={() => onChange(it.value)}
            onContextMenu={onItemMenu ? (e) => { e.preventDefault(); onItemMenu(it.value, e); } : undefined}
            {...dragProps(it)}
          >
            {it.label}
            {it.count != null && <span key={it.count} className="tab-count bump">{it.count}</span>}
          </button>
        );
      })}
      {ink && !drag && <span className="tabs-ink" style={{ width: ink.w, transform: `translateX(${ink.x}px)` }} />}
    </div>
  );
}
