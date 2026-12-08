import { format, parseISO, isSameMonth, isSameYear } from 'date-fns';
import { supabase } from './supabase';
import { taskPatched, tasksChanged } from './events';
import { toast } from '../ui';

/**
 * A task's due date is one day (`due_date`) or a range: `due_start` →
 * `due_date`. Lateness and reminders always go by `due_date`, the last day.
 */

// "Dec 9", "Dec 3 – 9", "Nov 28 – Dec 3"; `year` adds the year ("Dec 9, 2026").
export function dueLabel(start, due, { year = false } = {}) {
  if (!due) return '';
  const end = parseISO(due);
  const first = start && start < due ? parseISO(start) : null;
  const y = year ? ', yyyy' : '';
  if (!first) return format(end, `MMM d${y}`);
  if (isSameMonth(first, end)) return `${format(first, 'MMM d')} – ${format(end, `d${y}`)}`;
  if (isSameYear(first, end)) return `${format(first, 'MMM d')} – ${format(end, `MMM d${y}`)}`;
  return `${format(first, 'MMM d, yyyy')} – ${format(end, 'MMM d, yyyy')}`;
}

/** The fields to save for a picked date or range. */
export const duePatch = (due, start) => ({
  due_date: due || null,
  due_start: due && start && start < due ? start : null,
});

/**
 * Change a task's due date from any view. Shows at once (onPatch, and every
 * open list via taskPatched) and puts it back if the save fails.
 */
export async function setTaskDue(task, due, start, onPatch) {
  const patch = duePatch(due, start);
  const before = { due_date: task.due_date || null, due_start: task.due_start || null };
  onPatch?.(patch);
  taskPatched(task.id, patch);
  let { error } = await supabase.from('tasks').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', task.id);
  if (error && /due_start/.test(error.message || '')) {
    // The range column isn't there yet (supabase-due-range-migration.sql): keep the last day.
    ({ error } = await supabase.from('tasks').update({ due_date: patch.due_date, updated_at: new Date().toISOString() }).eq('id', task.id));
    if (!error && patch.due_start) toast('Saved the last day only: date ranges need the due-range migration', { icon: 'alert' });
  }
  if (error) {
    onPatch?.(before);
    taskPatched(task.id, before);
    toast(error.message, { icon: 'alert' });
    return false;
  }
  tasksChanged();
  return true;
}
