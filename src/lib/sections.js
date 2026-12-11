// ============================================================
// Sections — the columns a project's tasks move between (Open, In progress,
// On hold, Critical, or whatever the project's owner sets up). A task's
// `status` is the key of its section. "Completed" is always there, last,
// and can't be renamed or removed: the Completed tab and every stat count
// on it. "Review" is locked the same way: it holds tasks waiting on a
// review (sent with Ready for review, not yet sent back or live). Those
// keep their own status underneath; views mark them with _review.
//
//   const { sections, canEdit } = useProjectSections(projectId);
//   statusInfo(task) → { key, label, color } for any task, from any page.
//
// Stored on projects.sections (supabase-project-sections-migration.sql);
// null means the defaults. Only the project's creator or the
// organization's owners and admins can change them (the database checks).
// ============================================================
import { useMemo } from 'react';
import { supabase } from './supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { useProjects, cachedProject, updateProject } from './projects';
import { tasksChanged } from './events';
import { useSectionOrder, inOrder } from './sectionOrder';

export const DEFAULT_SECTIONS = [
  { key: 'open', label: 'Open' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'on_hold', label: 'On hold' },
  { key: 'critical', label: 'Critical' },
];
export const COMPLETED = { key: 'completed', label: 'Completed', color: 'var(--st-completed)' };
export const REVIEW = { key: 'review', label: 'Review', color: '#8b5cf6' };
// Keys the locked sections own; a custom section can't use them.
export const LOCKED_KEYS = ['review', 'completed'];

// The built-in sections keep their theme colours unless someone picks one.
const BUILTIN_COLOR = {
  open: 'var(--st-open)', in_progress: 'var(--st-inprogress)', on_hold: 'var(--st-onhold)',
  critical: 'var(--st-critical)', completed: 'var(--st-completed)',
};
const BUILTIN_LABEL = { ...Object.fromEntries(DEFAULT_SECTIONS.map(s => [s.key, s.label])), completed: 'Completed' };

export const SECTION_COLORS = [
  '#3b82f6', '#8b5cf6', '#ec4899', '#ef4444', '#f97316',
  '#eab308', '#22c55e', '#14b8a6', '#06b6d4', '#64748b',
];

export const MAX_SECTIONS = 12;
export const MAX_LABEL = 40;

export const sectionColor = (s) => (s && (s.color || BUILTIN_COLOR[s.key])) || '#94a3b8';

export const newSectionKey = () => `s_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/**
 * A project's sections in the project's order (never Review or Completed),
 * tidied. Each carries `i`, its place in that shared order, which stays
 * put when someone views them in their own order.
 */
export function sectionsOf(project) {
  const raw = project?.sections;
  if (!Array.isArray(raw) || !raw.length) return DEFAULTS_INDEXED;
  const seen = new Set();
  const list = raw
    .filter(s => s && typeof s.key === 'string' && s.key && !LOCKED_KEYS.includes(s.key) && !seen.has(s.key) && seen.add(s.key))
    .map((s, i) => ({ key: s.key, label: String(s.label || BUILTIN_LABEL[s.key] || 'Untitled').slice(0, MAX_LABEL), ...(s.color ? { color: s.color } : {}), i }));
  return list.length ? list : DEFAULTS_INDEXED;
}
const DEFAULTS_INDEXED = DEFAULT_SECTIONS.map((s, i) => ({ ...s, i }));

/**
 * The section a status lands in. A key the project doesn't have (its
 * section was deleted, or the task came from another project) shows in the
 * project's first section: first in the project's order, whatever order
 * you view them in.
 */
export function effectiveStatus(status, sections) {
  if (status === 'completed') return 'completed';
  if (sections.some(s => s.key === status)) return status;
  const first = sections.reduce((a, s) => (!a || (s.i ?? 0) < (a.i ?? 0) ? s : a), null);
  return first?.key || 'open';
}

/**
 * Waiting on a review: it has an open review post, or its status says so
 * ('review': brought in as in review, e.g. from Asana, with no post here).
 */
export const isInReview = (task) => !!(task && task.status !== 'completed' && (task._review || task._inReview || task.status === 'review'));

/** The section a task shows in: Completed, Review, or one of the project's. */
export function sectionOf(task, sections) {
  if (task.status === 'completed') return 'completed';
  if (isInReview(task)) return 'review';
  return effectiveStatus(task.status, sections);
}

/** { key, label, color } for a task's section, looked up from its project. */
export function statusInfo(task) {
  if (!task) return { key: 'open', label: 'Open', color: BUILTIN_COLOR.open };
  if (task.status === 'completed') return COMPLETED;
  if (isInReview(task)) return REVIEW;
  const sections = sectionsOf(cachedProject(task.project_id));
  const key = effectiveStatus(task.status, sections);
  const s = sections.find(x => x.key === key);
  return { key, label: s?.label || BUILTIN_LABEL[key] || 'Open', color: sectionColor(s || { key }) };
}

/** The locked sections, in the order they follow the project's own. */
export const LOCKED_SECTIONS = [REVIEW, COMPLETED];

/** Sections plus Completed, for pickers that can also complete a task. */
export const withCompleted = (sections) => [...sections, COMPLETED];

export function canEditSections(project, uid, isAdmin) {
  return !!project && (isAdmin || (!!uid && project.created_by === uid));
}

/**
 * A project's sections in your own order (lib/sectionOrder), and whether
 * you can change the sections themselves. Anyone can reorder.
 */
export function useProjectSections(projectId) {
  const { projects } = useProjects();
  const { user } = useAuth();
  const { isAdmin } = useTeam();
  const orders = useSectionOrder(user?.id);
  const project = projects.find(p => p.id === projectId) || null;
  const mine = orders[projectId];
  const sections = useMemo(() => inOrder(sectionsOf(project), mine), [project, mine]);
  // The board's columns: your sections plus Review, which you can place anywhere too.
  const columns = useMemo(() => inOrder([...sectionsOf(project), REVIEW], mine), [project, mine]);
  return { project, sections, columns, canEdit: canEditSections(project, user?.id, isAdmin) };
}

const friendly = (error) => {
  const m = error?.message || 'Could not save sections';
  if (/sections/.test(m) && /column|schema cache/.test(m)) return 'Sections need supabase-project-sections-migration.sql run in Supabase first.';
  return m;
};

/** Save a project's section list. Resolves to an error message or null. */
export async function saveSections(project, list) {
  const clean = list.map(s => ({ key: s.key, label: s.label.trim().slice(0, MAX_LABEL) || 'Untitled', ...(s.color ? { color: s.color } : {}) }));
  const { error } = await updateProject(project.id, { sections: clean });
  return error ? friendly(error) : null;
}

/**
 * How many of a project's unfinished tasks sit in each section, as the
 * board shows them (tasks waiting on a review count under Review).
 */
export async function countBySection(project) {
  const [{ data }, { data: posts }] = await Promise.all([
    supabase.from('tasks').select('id, status').eq('project_id', project.id).neq('status', 'completed'),
    supabase.from('review_posts').select('task_id').eq('team_id', project.team_id).in('status', ['pending', 'approved']).not('task_id', 'is', null),
  ]);
  const inReview = new Set((posts || []).map(r => r.task_id));
  const sections = sectionsOf(project);
  const out = {};
  (data || []).forEach(t => { const k = sectionOf({ ...t, _review: inReview.has(t.id) }, sections); out[k] = (out[k] || 0) + 1; });
  return out;
}

/**
 * Save an edited section list. `moves` maps each removed section's key to
 * the section its tasks go to. The list is saved first (that's the step the
 * database may refuse), then the tasks move. A task whose status the
 * project no longer has shows in the first section anyway, so a half-done
 * move never hides anything.
 */
export async function applySections(project, list, moves = {}) {
  if (!list.length) return 'A project needs at least one section besides Completed.';
  const err = await saveSections(project, list);
  if (err) return err;
  const at = new Date().toISOString();
  for (const [from, to] of Object.entries(moves)) {
    if (!to || from === to) continue;
    const { error } = await supabase.from('tasks').update({ status: to, updated_at: at })
      .eq('project_id', project.id).eq('status', from);
    if (error) return friendly(error);
  }
  tasksChanged();
  return null;
}
