// ============================================================
// Focus — each person's own "Now" and "Up next" (the `queue` table, one row
// per person per task). Focusing a task puts it in *your* focus only;
// someone else can have the same task in theirs.
//
//   row: { id, task_id, team_id, user_id, position, now }
//   now = true  → what you're working on right now
//   now = false → up next, in `position` order
//
// Focus is per project too: you have a Now in each project. Starting a task
// only bumps your Now in the same project. Starting also marks it "In
// progress" for the team, so others can see someone's on it. Finishing your
// Now pulls your next one in that project up.
// ============================================================
import { supabase } from './supabase';

const changed = () => window.dispatchEvent(new CustomEvent('queue-changed'));

// Which project each of these tasks is in (null = none).
async function projectsOf(taskIds) {
  if (!taskIds.length) return new Map();
  const { data } = await supabase.from('tasks').select('id, project_id').in('id', taskIds);
  return new Map((data || []).map(t => [t.id, t.project_id || null]));
}
const projectOf = async (taskId) => (await projectsOf([taskId])).get(taskId) ?? null;
const stamp = () => new Date().toISOString();

/** Your focus rows, Now first, then Up next in order. */
export async function fetchMyFocus(teamId, userId) {
  if (!teamId || !userId) return [];
  const { data } = await supabase
    .from('queue')
    .select('id, task_id, position, now')
    .eq('team_id', teamId)
    .eq('user_id', userId)
    .order('now', { ascending: false })
    .order('position');
  return data || [];
}

/** Is this task in your focus? → the row, or null. */
export async function myFocusRow(taskId, userId) {
  if (!taskId || !userId) return null;
  const { data } = await supabase.from('queue').select('id, now, position')
    .eq('task_id', taskId).eq('user_id', userId).maybeSingle();
  return data || null;
}

async function nextPosition(teamId, userId) {
  const { data } = await supabase.from('queue').select('position')
    .eq('team_id', teamId).eq('user_id', userId)
    .order('position', { ascending: false }).limit(1);
  return (data?.[0]?.position || 0) + 1;
}

/** Add tasks to the end of your Up next (ones already there are left alone). */
export async function addToFocus({ taskIds, teamId, userId }) {
  const ids = [...new Set(taskIds || [])];
  if (!ids.length || !teamId || !userId) return { error: null };
  const { data: have } = await supabase.from('queue').select('task_id')
    .eq('user_id', userId).in('task_id', ids);
  const already = new Set((have || []).map(r => r.task_id));
  let pos = await nextPosition(teamId, userId);
  const rows = ids.filter(id => !already.has(id))
    .map(id => ({ task_id: id, team_id: teamId, user_id: userId, position: pos++, now: false }));
  if (!rows.length) return { error: null };
  const { error } = await supabase.from('queue').insert(rows);
  changed();
  return { error };
}

/** Take tasks out of your focus. */
export async function removeFromFocus({ taskIds, userId }) {
  if (!taskIds?.length || !userId) return;
  await supabase.from('queue').delete().eq('user_id', userId).in('task_id', taskIds);
  changed();
}

/** A task that's done or deleted leaves everyone's focus. */
export async function dropFromAllFocus(taskIds) {
  if (!taskIds?.length) return;
  await supabase.from('queue').delete().in('task_id', taskIds);
}

/**
 * Make a task your Now in its project. Whatever was your Now in that project
 * goes back to the top of its Up next. The task is marked In progress.
 */
export async function startTask({ taskId, teamId, userId }) {
  if (!taskId || !teamId || !userId) return { error: null };
  const now = stamp();
  const { data: nows } = await supabase.from('queue').select('id, task_id')
    .eq('user_id', userId).eq('team_id', teamId).eq('now', true).neq('task_id', taskId);
  if (nows?.length) {
    const proj = await projectsOf([taskId, ...nows.map(r => r.task_id)]);
    const same = nows.filter(r => proj.get(r.task_id) === proj.get(taskId)).map(r => r.id);
    if (same.length) await supabase.from('queue').update({ now: false, position: 0 }).in('id', same);
  }
  const { error } = await supabase.from('queue').upsert(
    { task_id: taskId, team_id: teamId, user_id: userId, position: 0, now: true },
    { onConflict: 'user_id,task_id' },
  );
  if (!error) {
    await supabase.from('tasks').update({ status: 'in_progress', updated_at: now }).eq('id', taskId);
  }
  changed();
  return { error };
}

/** Stop working on it: it leaves your focus, and goes back to Open unless someone else has it as their Now. */
export async function pauseTask({ taskId, userId }) {
  await supabase.from('queue').delete().eq('task_id', taskId).eq('user_id', userId);
  const { data: others } = await supabase.from('queue').select('id').eq('task_id', taskId).eq('now', true).limit(1);
  if (!others?.length) {
    await supabase.from('tasks').update({ status: 'open', updated_at: stamp() }).eq('id', taskId).eq('status', 'in_progress');
  }
  changed();
}

/**
 * Your next Up next in a project becomes your Now there (after you finish
 * one). `projectId` = the project of the task you just finished; pass
 * `taskId` instead to look it up.
 */
export async function promoteNext({ teamId, userId, projectId, taskId }) {
  if (!teamId || !userId) return;
  const project = projectId !== undefined ? (projectId || null) : (taskId ? await projectOf(taskId) : null);
  const { data: rows } = await supabase.from('queue').select('id, task_id, now, position')
    .eq('team_id', teamId).eq('user_id', userId).order('position');
  if (!rows?.length) return;
  const proj = await projectsOf(rows.map(r => r.task_id));
  const here = rows.filter(r => proj.get(r.task_id) === project);
  if (here.some(r => r.now)) return;
  const next = here.find(r => !r.now);
  if (!next) return;
  await Promise.all([
    supabase.from('queue').update({ now: true }).eq('id', next.id),
    supabase.from('tasks').update({ status: 'in_progress', updated_at: stamp() }).eq('id', next.task_id),
  ]);
  changed();
}

/** Save a new Up next order (ids of your queue rows, top first). */
export async function reorderFocus(rowIds) {
  await Promise.all(rowIds.map((id, i) => supabase.from('queue').update({ position: i + 1 }).eq('id', id)));
  changed();
}
