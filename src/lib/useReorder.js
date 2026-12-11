import { useCallback, useEffect, useState } from 'react';
import { useSortable } from './sortable';
import { recordUndo } from './undo';

/**
 * Keeps a saved order of ids in step with the ids that exist now: unknown
 * ones are dropped, new ones slot in after whatever precedes them by default.
 */
export function mergeOrder(saved, defaults) {
  if (!Array.isArray(saved)) return defaults;
  const out = saved.filter(id => defaults.includes(id));
  defaults.forEach((id, i) => {
    if (out.includes(id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = out.indexOf(defaults[j]);
      if (k !== -1) { at = k + 1; break; }
    }
    out.splice(at, 0, id);
  });
  return out;
}

export function moveId(list, fromId, toId, after) {
  if (fromId === toId) return list;
  const out = list.filter(id => id !== fromId);
  let at = out.indexOf(toId);
  if (at === -1) return list;
  if (after) at += 1;
  out.splice(at, 0, fromId);
  return out;
}

/** An order of ids saved in this browser under `key`. */
export function useSavedOrder(key, defaults) {
  const read = useCallback(() => {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }, [key]);
  const [saved, setSaved] = useState(read);
  useEffect(() => { setSaved(read()); }, [read]);
  const order = mergeOrder(saved, defaults);
  const apply = (next) => {
    setSaved(next);
    try {
      if (next == null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(next));
    } catch { /* storage blocked */ }
  };
  // Ctrl+Z puts the order back (lib/undo).
  const save = (next) => {
    const prev = saved;
    recordUndo(() => apply(prev));
    apply(next);
  };
  const reset = () => {
    setSaved(null);
    try { localStorage.removeItem(key); } catch { /* storage blocked */ }
  };
  return [order, save, reset, Array.isArray(saved)];
}

/**
 * Drag-to-reorder for a vertical list (lib/sortable underneath). target(id)
 * goes on each item (it moves aside, and becomes the slot while dragged),
 * handle(id) on whatever you grab, often the same element. An item with a
 * target but no handle (a spacer) makes room but can't be picked up.
 */
export default function useReorder(order, onChange) {
  const sort = useSortable({ ids: order, axis: 'y', onMove: (from, to, after) => onChange(moveId(order, from, to, after)) });
  const target = (id) => ({ ...sort.item(id), className: sort.ghost(id) });
  const handle = (id, dragImageFrom) => sort.handle(id, dragImageFrom);
  return { target, handle, dragging: sort.dragging != null };
}
