import { supabase } from './supabase';
import { awardTaskCompletedXp } from './xp';
import { myFocusRow, dropFromAllFocus, promoteNext } from './focus';
import { taskPatched, queuePatched } from './events';
import { celebrate } from './celebrate';
import { leaveDone } from './leaveDone';

// Marking a task done is more than a status write: it awards XP, drops the
// task out of everyone's focus, and — if it was your Now — promotes your
// next Up next to take its place (lib/focus.js).
//
// This lives here because two surfaces do it: the desktop TaskCard's quick
// complete, and the mobile companion's row. Duplicating the sequence would
// mean one of them eventually forgetting a step (the queue promotion is the
// easy one to miss).
export async function completeTask({ task, completedBy, userId, teamId, wasQueued = false }) {
  if (!task || !completedBy?.length) return;
  const now = new Date().toISOString();
  if (task.status !== 'completed') celebrate('task', task.id);
  // Let its card fade and fold away first, then it moves to Completed.
  await leaveDone(task.id);
  // Lists show it done at once (lib/events).
  taskPatched(task.id, { status: 'completed', completed_by: completedBy.join(', '), date_completed: now });
  queuePatched(task.id, null);

  await supabase.from('tasks').update({
    status: 'completed',
    completed_by: completedBy.join(', '),
    date_completed: now,
    updated_at: now,
  }).eq('id', task.id);

  awardTaskCompletedXp(userId, task.complexity, {
    roi: task.roi,
    status: task.status,
    wasQueued: wasQueued || task.status === 'in_progress',
  });

  // Done means done for everyone: it leaves every focus list. If it was
  // *your* Now, your next Up next takes its place.
  const mine = userId ? await myFocusRow(task.id, userId) : null;
  await dropFromAllFocus([task.id]);
  if (mine?.now) await promoteNext({ teamId, userId, projectId: task.project_id ?? null });
  window.dispatchEvent(new CustomEvent('queue-changed'));

  // Let any mounted view (activity chart, counts, other lists) update live.
  window.dispatchEvent(new CustomEvent('tasks-changed'));
}
