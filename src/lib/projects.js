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
  const { error } = await supabase.storage.from('task-images').upload(path, file, { contentType: file.type });
  if (error) throw new Error(error.message);
  return supabase.storage.from('task-images').getPublicUrl(path).data.publicUrl;
}

export const PROJECTS_CHANGED = 'projects-changed';
const CURRENT_CHANGED = 'tf-current-project';
const ALL = 'all';

const cache = new Map(); // team id → projects
const announce = () => window.dispatchEvent(new CustomEvent(PROJECTS_CHANGED));

async function load(teamId) {
  const { data, error } = await supabase
    .from('projects')
    .select('id, team_id, name, color, icon, image_url, description, position, created_at')
    .eq('team_id', teamId)
    .eq('archived', false)
    .order('position')
    .order('created_at');
  if (error) return { list: [], missing: true };
  return { list: data || [], missing: false };
}

/** The active team's projects, kept live. `missing` = the table isn't there yet. */
export function useProjects() {
  const { activeTeamId } = useTeam();
  const [projects, setProjects] = useState(() => cache.get(activeTeamId) || []);
  const [loading, setLoading] = useState(!cache.has(activeTeamId));
  const [missing, setMissing] = useState(false);

  const reload = useCallback(async () => {
    if (!activeTeamId) { setProjects([]); setLoading(false); return; }
    const { list, missing: m } = await load(activeTeamId);
    cache.set(activeTeamId, list);
    setProjects(list);
    setMissing(m);
    setLoading(false);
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

export async function deleteProject(id) {
  const { error } = await supabase.from('projects').delete().eq('id', id);
  if (!error) announce();
  return { error };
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
  { value: 'board', label: 'Board', icon: 'columns' },
  { value: 'completed', label: 'Completed', icon: 'done' },
  { value: 'dashboard', label: 'Dashboard', icon: 'chart' },
  { value: 'review', label: 'Review', icon: 'eye' },
];

const VIEW_KEY = 'tf-project-view';
export const rememberProjectView = (v) => { try { localStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ } };
const lastView = () => {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return PROJECT_VIEWS.some(x => x.value === v) ? v : 'home';
  } catch { return 'home'; }
};
/** Where a project link goes: the view you used last. */
export const projectPath = (id, view) => `/projects/${id}/${view || lastView()}`;
