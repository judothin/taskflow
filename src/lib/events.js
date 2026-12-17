// App-wide "open this" events. The things they open (task sheet, quick
// log, context sheet, search, notifications, note scan) are mounted once,
// in the shell, so any page or button can ask for them without owning one.

import { toast } from '../ui';
export const OPEN_NEW_TASK = 'open-new-task';          // detail: prefill | undefined
export const OPEN_TASK = 'open-task';                  // detail: { id } | { task }
export const OPEN_TASK_MENU = 'open-task-menu';        // detail: { task } | { id }, x, y
export const OPEN_QUICK_LOG = 'open-quick-log';
export const OPEN_QUICK_CONTEXT = 'open-quick-context';
export const OPEN_SEARCH = 'open-global-search';
export const OPEN_NOTIFICATIONS = 'open-notifications';
export const OPEN_NOTE_SCAN = 'open-note-scan';
export const TASKS_CHANGED = 'tasks-changed';
export const QUEUE_CHANGED = 'queue-changed';

const fire = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));

export const openNewTask = (prefill) => fire(OPEN_NEW_TASK, prefill);
export const openTask = (taskOrId) => fire(OPEN_TASK, typeof taskOrId === 'object' ? { task: taskOrId } : { id: taskOrId });
export const openQuickLog = () => fire(OPEN_QUICK_LOG);
export const openQuickContext = () => fire(OPEN_QUICK_CONTEXT);
export const openSearch = () => fire(OPEN_SEARCH);
export const openNotifications = () => fire(OPEN_NOTIFICATIONS);
export const openNoteScan = () => fire(OPEN_NOTE_SCAN);
export const tasksChanged = () => fire(TASKS_CHANGED);
export const queueChanged = () => fire(QUEUE_CHANGED);
// A quick edit to one task (e.g. its due date from a list): lists showing it
// apply the patch at once instead of waiting for a reload.
export const TASK_PATCHED = 'task-patched';
export const taskPatched = (id, patch) => fire(TASK_PATCHED, { id, patch });
// The same for your focus: change = { now: true|false } (added or moved) or
// null (left your focus). `projectId` lets a new Now bump the old one.
export const QUEUE_PATCHED = 'queue-patched';
export const queuePatched = (taskId, change, projectId) => fire(QUEUE_PATCHED, { taskId, change, projectId });

// Right-click menu for a task, from anywhere. Use as an onContextMenu handler:
//   onContextMenu={(e) => openTaskMenu(e, task)}
// A task object shows the menu instantly; an id works too (it's fetched).
export const openTaskMenu = (e, taskOrId) => {
  if (!taskOrId) return;
  e.preventDefault();
  e.stopPropagation();
  const ref = typeof taskOrId === 'object' ? { task: taskOrId } : { id: taskOrId };
  fire(OPEN_TASK_MENU, { ...ref, x: e.clientX, y: e.clientY });
};

// A right-click menu for anything else. Use as an onContextMenu handler:
//   onContextMenu={(e) => openContextMenu(e, { title, sub, items: [...] })}
// items: { icon, label, onClick, danger, hint, disabled } or '-' for a rule.
// Rendered by components/ContextMenuHost. Shift + right-click keeps the
// browser's own menu everywhere.
export const OPEN_CONTEXT_MENU = 'open-context-menu';
export const openContextMenu = (e, menu) => {
  if (e.shiftKey) return;
  e.preventDefault();
  e.stopPropagation();
  fire(OPEN_CONTEXT_MENU, { ...menu, x: e.clientX, y: e.clientY });
};

// Small helper for "Copy …" items.
export const copyText = async (text, done = 'Copied') => {
  try { await navigator.clipboard.writeText(text); toast(done); } catch { toast('Couldn’t copy', { icon: 'alert' }); }
};

// Create a project, or edit one: openProjectDialog() / openProjectDialog(project).
// ProjectDialogHost (components/ProjectDialog.js, in the shell) owns the dialog.
export const OPEN_PROJECT_DIALOG = 'open-project-dialog';
export const openProjectDialog = (project) => fire(OPEN_PROJECT_DIALOG, project || null);

// Mark a task ready for review: SendForReviewHost (components/SendForReview.js,
// in the shell) asks who should review it and makes the review post.
// The sections editor for a project; focus = a section key to start on, or 'new'.
export const OPEN_SECTIONS = 'open-sections';
export const openSections = (projectId, focus) => fire(OPEN_SECTIONS, { projectId, focus: focus || null });

// The custom fields editor for a project (components/CustomFields.js); add = start a new field.
export const OPEN_FIELDS = 'open-fields';
export const openFields = (projectId, opts) => fire(OPEN_FIELDS, { projectId, ...(opts || {}) });

export const OPEN_SEND_FOR_REVIEW = 'open-send-for-review';
export const sendForReview = (task) => fire(OPEN_SEND_FOR_REVIEW, task);

// Import a project from Asana: { projectId } to fill an empty project, or
// nothing for a new one.
export const OPEN_ASANA_IMPORT = 'open-asana-import';
export const openAsanaImport = (opts) => fire(OPEN_ASANA_IMPORT, opts || {});
