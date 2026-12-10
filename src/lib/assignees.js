// Everyone on a task. tasks.assignee_ids holds them all; assignee_id (the
// first) is kept in step by a database trigger for older readers.
// See supabase-multi-assignee-migration.sql.
import { supabase } from './supabase';
import { asSubtasks, setSubtaskAssignees } from './subtasks';
import { tasksChanged } from './events';
import { toast } from '../ui';

export const assigneesOf = (t) => {
  if (Array.isArray(t?.assignee_ids) && t.assignee_ids.length) return t.assignee_ids;
  return t?.assignee_id ? [t.assignee_id] : [];
};

export const isAssignedTo = (t, userId) => !!userId && assigneesOf(t).includes(userId);

/**
 * Subtasks nobody is on take the task's people (how new subtasks start too).
 * Returns the same array when nothing changes.
 */
/** Who made a task, by name. Older tasks and guest posts only kept a name. */
export function creatorName(task, users = []) {
  const u = task?.created_by && users.find(x => x.id === task.created_by);
  return u ? `${u.first_name || ''} ${u.last_name || ''}`.trim() : (task?.noticed_by || '');
}

export function fillSubtaskAssignees(subtasks, ids) {
  const list = asSubtasks(subtasks);
  if (!ids?.length || !list.some(s => !s.assignee_ids.length)) return subtasks;
  return list.map(s => (s.assignee_ids.length ? s : setSubtaskAssignees(s, ids)));
}

/** Set who's on a task from any view. onPatch (optional) shows it at once. */
export async function setTaskAssignees(task, ids, onPatch) {
  const patch = { assignee_ids: ids, assignee_id: ids[0] || null, updated_at: new Date().toISOString() };
  const subs = fillSubtaskAssignees(task.subtasks, ids);
  if (subs !== task.subtasks) patch.subtasks = subs;
  onPatch?.(patch);
  const { error } = await supabase.from('tasks').update(patch).eq('id', task.id);
  if (error) {
    toast(error.message, { icon: 'alert' });
    onPatch?.({ assignee_ids: assigneesOf(task), assignee_id: task.assignee_id, subtasks: task.subtasks });
    return false;
  }
  tasksChanged();
  return true;
}
