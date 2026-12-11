// ============================================================
// Your own order for tasks, set by dragging them (lib/taskDrag). Like your
// section order it only changes what you see. Kept per place: a project's
// id, or 'mine' for your own task list. Stored on
// user_preferences.task_order as { [place]: [task ids] }
// (supabase-task-order-migration.sql); until that runs, in this browser.
//
//   const orders = useTaskOrder(uid);
//   inTaskOrder(tasks, orders[place])   // tasks, your way
//   saveTaskOrder(uid, place, shownIds) // after a drag
// ============================================================
import { makePrefStore } from './prefStore';

const store = makePrefStore('task_order');
const MAX = 2000;

export const useTaskOrder = (uid) => store.useValue(uid);
export const hasTaskOrder = (uid, place) => Array.isArray(store.peek(uid)?.[place]);

/**
 * Tasks in your order. Ones you've never placed (new since you last
 * dragged) come first, as they came in (newest first), then the rest as
 * you left them.
 */
export function inTaskOrder(tasks, ids) {
  if (!Array.isArray(ids) || !ids.length) return tasks;
  const rank = new Map(ids.map((id, i) => [id, i]));
  const fresh = tasks.filter(t => !rank.has(t.id));
  const placed = tasks.filter(t => rank.has(t.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id));
  return [...fresh, ...placed];
}

/**
 * Save the order as shown after a drag. Tasks not shown right now (other
 * filters, other tabs) keep their places after these.
 */
export function saveTaskOrder(uid, place, shownIds) {
  if (!uid || !place) return;
  const all = store.peek(uid) || {};
  const shown = new Set(shownIds);
  const rest = (all[place] || []).filter(id => !shown.has(id));
  store.set(uid, { ...all, [place]: [...shownIds, ...rest].slice(0, MAX) });
}
