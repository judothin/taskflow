// Subtasks / checklist helpers. A task's `subtasks` column is a JSONB array of
// { id, text, done, done_at, assignee_ids, assigned, due_date } items (mirrors the `attachments` column pattern).
// done_at is when it was ticked (ISO), so completion stats can count it.
// assigned maps each assignee to { by, at }: who put them on it, and when.
// Subtasks from before it existed have none.
// due_date is a 'yyyy-MM-dd' day, like a task's, or absent.
import { celebrate } from './celebrate';

// Who is signed in, for stamping `assigned`. Set by AuthContext.
let actor = null;
export function setSubtaskActor(uid) { actor = uid || null; }

// Keep earlier stamps; anyone new was put on by the signed-in user, now.
function stampAssigned(prev, ids) {
  const out = {};
  const at = new Date().toISOString();
  (ids || []).forEach(id => {
    if (prev && prev[id]) out[id] = prev[id];
    else if (actor) out[id] = { by: actor, at };
  });
  return out;
}

export function newSubtaskId() {
  return `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// New subtasks start with the task's people (pass them as `assignees`).
export function makeSubtask(text = '', assignees = []) {
  return { id: newSubtaskId(), text, done: false, assignee_ids: [...(assignees || [])], assigned: stampAssigned(null, assignees) };
}

// Tolerant accessor — a task may predate the column (undefined) or hold junk.
export function asSubtasks(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(s => s && typeof s === 'object')
    .map(s => {
      const item = { id: s.id || newSubtaskId(), text: String(s.text ?? ''), done: !!s.done };
      if (item.done && s.done_at) item.done_at = s.done_at;
      if (typeof s.due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.due_date)) item.due_date = s.due_date;
      // assignee_ids (anyone on it); older items had one assignee_id.
      item.assignee_ids = Array.isArray(s.assignee_ids) ? s.assignee_ids.filter(Boolean) : (s.assignee_id ? [s.assignee_id] : []);
      if (s.assigned && typeof s.assigned === 'object') {
        const kept = {};
        item.assignee_ids.forEach(id => { if (s.assigned[id]?.by) kept[id] = s.assigned[id]; });
        if (Object.keys(kept).length) item.assigned = kept;
      }
      return item;
    });
}

// Put people on a subtask (an empty list for nobody).
export function setSubtaskAssignees(s, ids) {
  const { assignee_id, ...rest } = s;
  return { ...rest, assignee_ids: [...(ids || [])], assigned: stampAssigned(s.assigned, ids) };
}

// Give a subtask a due day, or none (null).
export function setSubtaskDue(s, date) {
  const { due_date, ...rest } = s;
  return date ? { ...rest, due_date: date } : rest;
}

// Move one subtask before/after another. Ticked ones still sink to the end.
export function moveSubtask(list, fromId, toId, after) {
  const next = [...list];
  const from = next.findIndex(s => s.id === fromId);
  if (from < 0 || fromId === toId) return list;
  const [item] = next.splice(from, 1);
  let to = next.findIndex(s => s.id === toId);
  if (to < 0) return list;
  if (after) to += 1;
  next.splice(to, 0, item);
  return sortSubtasks(next);
}

// Tick or untick one subtask, stamping when it was ticked.
export function setSubtaskDone(s, done) {
  if (done && !s.done) celebrate('subtask');
  const { done_at, ...rest } = s;
  return done ? { ...rest, done: true, done_at: done_at || new Date().toISOString() } : { ...rest, done: false };
}

/**
 * Everything finished, for completion stats: each completed task plus each
 * ticked subtask, as { date_completed, task, subtask? }. A subtask ticked
 * before done_at existed borrows its task's completion date, or is left out
 * if the task is still open (there's no way to know when it was ticked).
 */
export function completions(tasks) {
  const out = [];
  (tasks || []).forEach(t => {
    const taskDone = t.status === 'completed';
    if (taskDone) out.push({ date_completed: t.date_completed, task: t });
    asSubtasks(t.subtasks).forEach(s => {
      if (!s.done) return;
      const at = s.done_at || (taskDone ? t.date_completed : null);
      if (at) out.push({ date_completed: at, task: t, subtask: s });
    });
  });
  return out;
}

// { done, total, pct, allDone }
export function subtaskProgress(value) {
  const list = asSubtasks(value);
  const total = list.length;
  const done = list.filter(s => s.done).length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  return { done, total, pct, allDone: total > 0 && done === total };
}

// What actually gets saved. The editor deliberately keeps a blank row around
// while you type — pressing Enter after a subtask opens the next one, which is
// the whole point of the keyboard flow — but a blank row is scaffolding, not
// data. Every save path runs through here so a trailing empty row can't reach
// the database and come back as "(untitled)" on the card.
export function cleanSubtasks(value) {
  return asSubtasks(value)
    .map(s => ({ ...s, text: s.text.trim() }))
    .filter(s => s.text);
}

// Checked-off items sink to the bottom. Stable: within the done and not-done
// groups the author's original ordering is preserved, so toggling a box only
// ever moves that one row. Used by every checklist surface (card + detail) and
// persisted, so the stored order matches what's on screen.
export function sortSubtasks(value) {
  const list = Array.isArray(value) ? value : asSubtasks(value);
  return [...list.filter(s => !s.done), ...list.filter(s => s.done)];
}
