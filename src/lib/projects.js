// ============================================================
// Projects — a team's projects (like Asana's sidebar list), and which one
// you have open. Every task has a project (tasks.project_id); a database
// trigger files any task made without one into the team's first project.
//
//   const { projects, loading } = useProjects();
//   const [current, setCurrent] = useCurrentProject(); // id, or 'all'
//
// The table comes from supabase-projects-migration.sql.
// ============================================================
import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { uploadFile, removeFiles, fileRefOf } from './files';
import { useTeam } from '../context/TeamContext';

export const PROJECT_COLORS = [
  '#4f7cff', '#8b5cf6', '#ec4899', '#ef4444', '#f97316',
  '#eab308', '#22c55e', '#14b8a6', '#06b6d4', '#64748b',
];

// Icons a project can wear (names from ui/Icon), drawn white on its colour.
export const PROJECT_ICONS = [
  'list', 'rocket', 'globe', 'palette', 'camera', 'pen', 'image', 'chart',
  'folder', 'calendar', 'users', 'trophy', 'sparkle', 'tag', 'book', 'fileCode',
  'message', 'bell', 'inbox', 'monitor', 'home', 'eye', 'tasks', 'tasks',
].filter((v, i, a) => a.indexOf(v) === i);

/** Upload a project image; resolves to its public URL. */
export async function uploadProjectImage(teamId, file) {
  const ext = (file.name?.split('.').pop() || file.type.split('/')[1] || 'png').toLowerCase();
  const path = `projects/${teamId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  return uploadFile(path, file);
}

export const PROJECTS_CHANGED = 'projects-changed';
const CURRENT_CHANGED = 'tf-current-project';
const ALL = 'all';

const cache = new Map(); // team id → projects
const announce = () => window.dispatchEvent(new CustomEvent(PROJECTS_CHANGED));

const COLS = 'id, team_id, name, color, icon, image_url, description, position, created_at, created_by';
// sections comes from supabase-project-sections-migration.sql and
// custom_fields from supabase-custom-fields-migration.sql; until they're
// run, load without them (default sections, no custom fields).
let hasSections = true;
let hasFields = true;

async function loadNow(teamId) {
  const query = (cols) => supabase
    .from('projects')
    .select(cols)
    .eq('team_id', teamId)
    .eq('archived', false)
    .order('position')
    .order('created_at');
  // Several views load at once, so decide per call: one that asked for
  // sections and failed retries without, whatever the others found.
  const triedSections = hasSections;
  let data, error;
  if (triedSections && hasFields) {
    ({ data, error } = await query(`${COLS}, sections, custom_fields`));
    if (error) hasFields = false;
  }
  if (!data) ({ data, error } = await query(triedSections ? `${COLS}, sections` : COLS));
  if (error && triedSections) {
    // Most likely the column isn't there yet; if the error was something
    // else, the plain query fails the same way.
    hasSections = false;
    ({ data, error } = await query(COLS));
  }
  if (error) return { list: [], missing: true };
  return { list: data || [], missing: false };
}

// Every view that shows projects loads them; ones that ask at the same time
// share one request.
const inflight = new Map();
function load(teamId) {
  if (!inflight.has(teamId)) {
    inflight.set(teamId, loadNow(teamId).finally(() => inflight.delete(teamId)));
  }
  return inflight.get(teamId);
}

/** A loaded project by id, from any team (null if not loaded yet). */
export function cachedProject(id) {
  if (!id) return null;
  for (const list of cache.values()) {
    const p = list.find(x => x.id === id);
    if (p) return p;
  }
  return null;
}

/** The active team's projects, kept live. `missing` = the table isn't there yet. */
export function useProjects() {
  const { activeTeamId } = useTeam();
  const [projects, setProjects] = useState(() => cache.get(activeTeamId) || []);
  const [loading, setLoading] = useState(!cache.has(activeTeamId));
  const [missing, setMissing] = useState(false);

  const reload = useCallback(async () => {
    if (!activeTeamId) { setProjects([]); setLoading(false); return; }
    try {
      const { list, missing: m } = await load(activeTeamId);
      cache.set(activeTeamId, list);
      setProjects(list);
      setMissing(m);
    } finally {
      setLoading(false); // never leave the page on a spinner
    }
  }, [activeTeamId]);

  useEffect(() => {
    setProjects(cache.get(activeTeamId) || []);
    reload();
    const ch = supabase.channel(`projects-${Math.random().toString(36).slice(2, 7)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'projects' }, reload)
      .subscribe();
    window.addEventListener(PROJECTS_CHANGED, reload);
    return () => {
      supabase.removeChannel(ch);
      window.removeEventListener(PROJECTS_CHANGED, reload);
    };
  }, [activeTeamId, reload]);

  return { projects, loading, missing, reload };
}

export async function createProject({ teamId, name, color, icon = null, image_url = null }) {
  const list = cache.get(teamId) || [];
  const position = list.length ? Math.max(...list.map(p => p.position || 0)) + 1 : 0;
  const { data, error } = await supabase
    .from('projects')
    .insert({ team_id: teamId, name: name.trim().slice(0, 80), color, icon, image_url, position })
    .select()
    .single();
  if (!error) announce();
  return { project: data, error };
}

export async function updateProject(id, patch) {
  const { error } = await supabase
    .from('projects')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (!error) announce();
  return { error };
}

// ── Deleting a project takes everything in it ──
const urlsIn = (list) => (Array.isArray(list) ? list : []).map(a => (typeof a === 'string' ? a : a?.url)).filter(Boolean);
/** Every row (the API hands out at most 1000 at a time). Throws if any page fails. */
async function allRows(make) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make().range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

/** What deleting a project would remove: { tasks, comments, posts, files }. */
export async function projectContents(project) {
  const tasks = await allRows(() => supabase.from('tasks').select('id, attachments, png_url').eq('project_id', project.id).order('id'));
  const ids = (tasks || []).map(t => t.id);
  const comments = [];
  for (const part of chunks(ids, 100)) {
    const { data } = await supabase.from('task_comments').select('attachments').in('task_id', part);
    comments.push(...(data || []));
  }
  const posts = await allRows(() => supabase.from('review_posts').select('id, screenshots').eq('project_id', project.id).order('id'));
  const urls = new Set([
    project.image_url,
    ...(tasks || []).flatMap(t => [t.png_url, ...urlsIn(t.attachments)]),
    ...comments.flatMap(c => urlsIn(c.attachments)),
    ...(posts || []).flatMap(p => urlsIn(p.screenshots)),
  ].filter(Boolean));
  return { taskIds: ids, postIds: (posts || []).map(p => p.id), urls: [...urls], tasks: ids.length, posts: (posts || []).length, files: [...urls].filter(fileRefOf).length };
}

/**
 * Delete a project and everything in it: its tasks (their comments go with
 * them), its review posts, and their uploaded files. A file something
 * else still uses (another project's task or review post) is kept.
 */
export async function deleteProject(id) {
  const { data: project, error: readErr } = await supabase.from('projects').select('*').eq('id', id).single();
  if (readErr) return { error: readErr };
  let c;
  try { c = await projectContents(project); } catch (e) { return { error: e }; }

  for (const part of chunks(c.postIds, 100)) {
    const { error } = await supabase.from('review_posts').delete().in('id', part);
    if (error) return { error };
  }
  for (const part of chunks(c.taskIds, 100)) {
    const { error } = await supabase.from('tasks').delete().in('id', part);
    if (error) return { error };
  }
  const { error } = await supabase.from('projects').delete().eq('id', id);
  if (error) return { error };
  announce();

  // Files: only those nothing left behind still points at.
  let removed = 0;
  const candidates = c.urls.filter(fileRefOf);
  if (candidates.length) {
    // If the check can't be completed, keep every file rather than guess.
    let kept = null;
    try {
      const [tasks, posts] = await Promise.all([
        allRows(() => supabase.from('tasks').select('attachments, png_url').eq('team_id', project.team_id).order('id')),
        allRows(() => supabase.from('review_posts').select('screenshots').eq('team_id', project.team_id).order('id')),
      ]);
      kept = new Set();
      tasks.forEach(t => [t.png_url, ...urlsIn(t.attachments)].forEach(u => u && kept.add(u)));
      posts.forEach(p => urlsIn(p.screenshots).forEach(u => kept.add(u)));
    } catch { kept = null; }
    try { removed = await removeFiles(kept ? candidates.filter(u => !kept.has(u)) : []); } catch { removed = 0; }
  }
  return { error: null, tasks: c.tasks, posts: c.posts, files: removed };
}

// ── Which project you have open (per person, per team, this browser) ──
const keyFor = (teamId) => `tf-project:${teamId || 'none'}`;

export function getCurrentProject(teamId) {
  try { return localStorage.getItem(keyFor(teamId)) || null; } catch { return null; }
}

export function setCurrentProject(teamId, id) {
  try { localStorage.setItem(keyFor(teamId), id || ALL); } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent(CURRENT_CHANGED, { detail: { teamId, id } }));
}

/**
 * [id | 'all', set]. Falls back to the first project when nothing (or a
 * project that's gone) was picked.
 */
export function useCurrentProject() {
  const { activeTeamId } = useTeam();
  const { projects, loading } = useProjects();
  const [stored, setStored] = useState(() => getCurrentProject(activeTeamId));

  useEffect(() => {
    setStored(getCurrentProject(activeTeamId));
    const on = (e) => { if (e.detail?.teamId === activeTeamId) setStored(e.detail.id || ALL); };
    window.addEventListener(CURRENT_CHANGED, on);
    return () => window.removeEventListener(CURRENT_CHANGED, on);
  }, [activeTeamId]);

  let current = stored;
  if (current !== ALL && !projects.some(p => p.id === current)) {
    current = loading && current ? current : (projects[0]?.id || ALL);
  }
  const set = useCallback((id) => setCurrentProject(activeTeamId, id), [activeTeamId]);
  return [current, set, projects];
}

/** The project new tasks go into: the one you have open, else the first. */
export function defaultProjectId(teamId) {
  const list = cache.get(teamId) || [];
  const cur = getCurrentProject(teamId);
  if (cur && cur !== ALL && list.some(p => p.id === cur)) return cur;
  return list[0]?.id || null;
}

export const projectById = (teamId, id) => (cache.get(teamId) || []).find(p => p.id === id) || null;

// ── A project's views (tabs on its page) ──
export const PROJECT_VIEWS = [
  { value: 'home', label: 'Home', icon: 'home' },
  { value: 'list', label: 'List', icon: 'list' },
  { value: 'focus', label: 'Focus', icon: 'queue' },
  { value: 'board', label: 'Board', icon: 'grid' },
  { value: 'gallery', label: 'Gallery', icon: 'image' },
  { value: 'calendar', label: 'Calendar', icon: 'calendar' },
  { value: 'completed', label: 'Completed', icon: 'done' },
  { value: 'dashboard', label: 'Dashboard', icon: 'chart' },
  { value: 'review', label: 'Review', icon: 'eye' },
];

/** Where a project link goes; with no view, the project opens on your first tab. */
export const projectPath = (id, view) => (view ? `/projects/${id}/${view}` : `/projects/${id}`);
