import { useRef } from 'react';

/**
 * Cards and rows ease in as they appear. When the whole set is swapped at
 * once (another project, say) that turns into every card flashing, so items
 * that arrive with mostly-new company are marked still: spread still(id)
 * on the element and give [data-still] `animation: none` in its CSS. One
 * that turns up on its own later still eases in. The very first set (and
 * one loaded into an empty view) keeps its intro.
 */
export default function useStillOnSwap(ids) {
  const seen = useRef(null);
  const still = useRef(new Set());
  if (seen.current && seen.current.size) {
    const old = seen.current;
    const kept = ids.filter(id => old.has(id)).length;
    if (ids.length && kept < ids.length / 2) still.current = new Set(ids);
  }
  seen.current = new Set(ids);
  return (id) => (still.current.has(id) ? { 'data-still': '' } : {});
}
