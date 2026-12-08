// ============================================================
// Teams inside an organization, and which teams see which project.
//
// The organization is the `teams` table (activeTeamId everywhere). Inside it:
//   org_teams          its teams (Design, Dev, …)
//   org_team_members   who's on which team
//   project_teams      which teams see a project (none = everyone)
// Owners and admins manage all of it; people pick their own team once,
// when they join (pickMyTeam). Tables: supabase-org-teams-migration.sql.
//
//   const { teams, projectTeams, loading, missing, reload } = useOrgTeams(orgId);
//   teams        → [{ id, name, color, position, members: [userId…] }]
//   projectTeams → Map(projectId → [orgTeamId…])
// ============================================================
import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { peek, keep } from './instant';

export const ORG_TEAMS_CHANGED = 'org-teams-changed';
const announce = () => window.dispatchEvent(new CustomEvent(ORG_TEAMS_CHANGED));

async function load(orgId) {
  const { data: teams, error } = await supabase
    .from('org_teams')
    .select('id, name, color, position, created_at, org_team_members(user_id)')
    .eq('org_id', orgId)
    .order('position')
    .order('created_at');
  if (error) return { teams: [], projectTeams: new Map(), missing: true };
  const ids = (teams || []).map(t => t.id);
  const { data: pt } = ids.length
    ? await supabase.from('project_teams').select('project_id, org_team_id').in('org_team_id', ids)
    : { data: [] };
  const projectTeams = new Map();
  (pt || []).forEach(r => projectTeams.set(r.project_id, [...(projectTeams.get(r.project_id) || []), r.org_team_id]));
  return {
    teams: (teams || []).map(({ org_team_members: m, ...t }) => ({ ...t, members: (m || []).map(x => x.user_id) })),
    projectTeams,
    missing: false,
  };
}

/** An organization's teams and project access, kept live. */
export function useOrgTeams(orgId) {
  const [state, setState] = useState(() => peek(`org:${orgId}`) || { teams: [], projectTeams: new Map(), missing: false, loading: true });

  const reload = useCallback(async () => {
    if (!orgId) { setState({ teams: [], projectTeams: new Map(), missing: false, loading: false }); return; }
    const next = { ...(await load(orgId)), loading: false };
    keep(`org:${orgId}`, next, { persist: false });
    setState(next);
  }, [orgId]);

  useEffect(() => {
    const had = peek(`org:${orgId}`);
    if (had) setState(had);
    reload();
    const ch = supabase.channel(`org-teams-${Math.random().toString(36).slice(2, 7)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'org_teams' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'org_team_members' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'project_teams' }, reload)
      .subscribe();
    window.addEventListener(ORG_TEAMS_CHANGED, reload);
    return () => {
      supabase.removeChannel(ch);
      window.removeEventListener(ORG_TEAMS_CHANGED, reload);
    };
  }, [reload]);

  return { ...state, reload };
}

const done = (res) => { if (res.error) throw new Error(res.error.message); announce(); return res.data; };

export async function createOrgTeam(orgId, { name, color, position = 0 }) {
  return done(await supabase.from('org_teams').insert({ org_id: orgId, name: name.trim().slice(0, 60), color, position }).select().single());
}
export async function updateOrgTeam(id, patch) {
  return done(await supabase.from('org_teams').update(patch).eq('id', id));
}
export async function deleteOrgTeam(id) {
  return done(await supabase.from('org_teams').delete().eq('id', id));
}
export async function addToTeam(orgTeamId, userId) {
  return done(await supabase.from('org_team_members').upsert({ org_team_id: orgTeamId, user_id: userId }, { onConflict: 'org_team_id,user_id', ignoreDuplicates: true }));
}
export async function removeFromTeam(orgTeamId, userId) {
  return done(await supabase.from('org_team_members').delete().eq('org_team_id', orgTeamId).eq('user_id', userId));
}
/** Which teams see a project. An empty list opens it to everyone. */
export async function setProjectTeams(projectId, teamIds) {
  const del = await supabase.from('project_teams').delete().eq('project_id', projectId);
  if (del.error) throw new Error(del.error.message);
  if (teamIds.length) {
    const ins = await supabase.from('project_teams').insert(teamIds.map(id => ({ project_id: projectId, org_team_id: id })));
    if (ins.error) throw new Error(ins.error.message);
  }
  announce();
  window.dispatchEvent(new CustomEvent('projects-changed'));
}
/** Your own first pick, right after joining. */
export async function pickMyTeam(orgTeamId) {
  const { error } = await supabase.rpc('pick_my_team', { p_org_team_id: orgTeamId });
  if (error) throw new Error(error.message);
  announce();
  window.dispatchEvent(new CustomEvent('projects-changed'));
}
