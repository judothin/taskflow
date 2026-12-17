// ============================================================
// Custom fields: each project's own extra fields on its tasks (Asana's
// custom fields). The project holds the fields, in order; each task holds
// its values by field id.
//
//   projects.custom_fields  [{ id, name, type, options? }]
//   tasks.custom            { <field id>: value }
//
// Types and the value each stores:
//   text      string            number    number
//   select    option id         date      'yyyy-MM-dd'
//   person    user id           checkbox  true (absent when off)
//
// Needs supabase-custom-fields-migration.sql.
// ============================================================
import { useMemo } from 'react';
import { format, parseISO } from 'date-fns';
import { supabase } from './supabase';
import { updateProject, useProjects, cachedProject } from './projects';
import { taskPatched, tasksChanged } from './events';
import { toast, fullName } from '../ui';

export const FIELD_TYPES = [
  { value: 'select', label: 'Dropdown', icon: 'chevronDown' },
  { value: 'text', label: 'Text', icon: 'edit' },
  { value: 'number', label: 'Number', icon: 'hash' },
  { value: 'date', label: 'Date', icon: 'calendar' },
  { value: 'person', label: 'Person', icon: 'user' },
  { value: 'checkbox', label: 'Checkbox', icon: 'check' },
];
export const FIELD_COLORS = ['#64748b', '#3b82f6', '#06b6d4', '#10b981', '#84cc16', '#eab308', '#f97316', '#ef4444', '#ec4899', '#8b5cf6'];
export const MAX_FIELDS = 20;
export const MAX_OPTIONS = 30;
export const MAX_NAME = 40;

const rid = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const newFieldId = () => rid('f');
export const newOptionId = () => rid('o');
const TYPES = new Set(FIELD_TYPES.map(t => t.value));

/** A project's fields, tidied (anything malformed dropped). */
export function fieldsOf(project) {
  const raw = project?.custom_fields;
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  return raw
    .filter(f => f && typeof f.id === 'string' && TYPES.has(f.type) && !seen.has(f.id) && seen.add(f.id))
    .map(f => ({
      id: f.id,
      name: String(f.name || 'Untitled').slice(0, MAX_NAME),
      type: f.type,
      ...(f.type === 'select' ? {
        options: (Array.isArray(f.options) ? f.options : [])
          .filter(o => o && typeof o.id === 'string')
          .map(o => ({ id: o.id, label: String(o.label || '').slice(0, MAX_NAME), color: o.color || FIELD_COLORS[0] })),
      } : {}),
    }));
}

/** This project's fields, kept current as projects reload. */
export function useProjectFields(projectId) {
  const { projects } = useProjects();
  const project = projects.find(p => p.id === projectId) || null;
  return useMemo(() => fieldsOf(project), [project]);
}

/** A task's value for a field (undefined when empty). */
export const fieldValue = (task, field) => {
  const v = task?.custom?.[field.id];
  return v === '' || v === null ? undefined : v;
};

/** The option a select field's value points at. */
export const optionOf = (field, v) => (field.options || []).find(o => o.id === v) || null;

/** A value as text, for lists, search and sorting. */
export function fieldText(field, v, users = []) {
  if (v === undefined || v === null || v === '') return '';
  switch (field.type) {
    case 'select': return optionOf(field, v)?.label || '';
    case 'number': return Number.isFinite(Number(v)) ? Number(v).toLocaleString() : '';
    case 'date': try { return format(parseISO(v), 'MMM d, yyyy'); } catch { return ''; }
    case 'person': { const u = users.find(x => x.id === v); return u ? fullName(u) : ''; }
    case 'checkbox': return v ? 'Yes' : '';
    default: return String(v);
  }
}

/** A cleaned value for a field, or undefined to clear it. */
export function cleanValue(field, v) {
  if (v === undefined || v === null || v === '') return undefined;
  switch (field.type) {
    case 'number': { const n = Number(v); return Number.isFinite(n) ? n : undefined; }
    case 'checkbox': return v ? true : undefined;
    case 'select': return optionOf(field, v) ? v : undefined;
    case 'date': return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
    default: return String(v).slice(0, 2000);
  }
}

/** Set one value on a values object, without mutating it. */
export function withValue(custom, field, v) {
  const next = { ...(custom || {}) };
  const clean = cleanValue(field, v);
  if (clean === undefined) delete next[field.id]; else next[field.id] = clean;
  return next;
}

const friendly = (m) => (/custom/.test(m || '') && /column|schema cache/.test(m || '')
  ? 'Custom fields need supabase-custom-fields-migration.sql run in Supabase first.'
  : m || 'Couldn’t save that');

/** Save a project's field list. Resolves to an error message or null. */
export async function saveFields(project, list) {
  const clean = list.map(f => ({
    id: f.id,
    name: f.name.trim().slice(0, MAX_NAME) || 'Untitled',
    type: f.type,
    ...(f.type === 'select' ? { options: (f.options || []).filter(o => o.label.trim()).map(o => ({ id: o.id, label: o.label.trim().slice(0, MAX_NAME), color: o.color })) } : {}),
  }));
  const { error } = await updateProject(project.id, { custom_fields: clean });
  return error ? friendly(error.message) : null;
}

/**
 * Change one field on a task from any view: shows at once everywhere
 * (taskPatched), merges into the latest saved values so someone else's
 * edit to another field isn't lost, and puts it back if the save fails.
 */
export async function setTaskField(task, field, v) {
  const before = task.custom || {};
  taskPatched(task.id, { custom: withValue(before, field, v) });
  const { data } = await supabase.from('tasks').select('custom').eq('id', task.id).maybeSingle();
  const next = withValue(data?.custom || before, field, v);
  const { error } = await supabase.from('tasks').update({ custom: next, updated_at: new Date().toISOString() }).eq('id', task.id);
  if (error) {
    taskPatched(task.id, { custom: before });
    toast(friendly(error.message), { icon: 'alert' });
    return false;
  }
  taskPatched(task.id, { custom: next });
  tasksChanged();
  return true;
}

/** Fields for a task, looked up from its project. */
export const taskFields = (task) => fieldsOf(cachedProject(task?.project_id));
