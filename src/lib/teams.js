import { supabase } from './supabase';
import fitLogo from './fitLogo';

export async function fetchMyTeams(userId) {
  if (!userId) return [];
  const { data, error } = await supabase
    .from('team_members')
    .select('team_id, role, joined_at, teams(*)')
    .eq('user_id', userId)
    .order('joined_at');
  if (error || !data) return [];
  return data
    .filter(r => r.teams)
    .map(r => ({ ...r.teams, role: r.role, joined_at: r.joined_at }));
}

// ── Members, cached ──
// Every page that shows people asks for the organization's members. The
// last list is kept in memory and in localStorage so avatars and names paint
// at once (cachedTeamMembers), while a fresh copy loads behind. Calls made at
// the same moment share one request, and avatar photos are warmed into the
// browser cache so they don't pop in one by one.
const MEMBERS_KEY = (teamId) => `tf-members:${teamId}`;
const memberCache = new Map(); // teamId -> list
const inFlight = new Map();    // teamId -> promise
const warmed = new Set();

export function cachedTeamMembers(teamId) {
  if (!teamId) return [];
  if (memberCache.has(teamId)) return memberCache.get(teamId);
  try {
    const list = JSON.parse(localStorage.getItem(MEMBERS_KEY(teamId)));
    if (Array.isArray(list)) { memberCache.set(teamId, list); warmAvatars(list); return list; }
  } catch { /* ignore */ }
  return [];
}

function warmAvatars(list) {
  list.forEach(p => {
    const url = p?.avatar_url;
    if (!url || warmed.has(url)) return;
    warmed.add(url);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
  });
}

export async function fetchTeamMembers(teamId) {
  if (!teamId) return [];
  if (inFlight.has(teamId)) return inFlight.get(teamId);
  const run = (async () => {
    const { data, error } = await supabase
      .from('team_members')
      .select('user_id, role, joined_at, profiles(*)')
      .eq('team_id', teamId)
      .order('joined_at');
    if (error || !data) return memberCache.get(teamId) || [];
    const list = data
      .filter(r => r.profiles)
      .map(r => ({ ...r.profiles, role: r.role, joined_at: r.joined_at }));
    memberCache.set(teamId, list);
    warmAvatars(list);
    try { localStorage.setItem(MEMBERS_KEY(teamId), JSON.stringify(list)); } catch { /* quota */ }
    return list;
  })();
  inFlight.set(teamId, run);
  try { return await run; } finally { inFlight.delete(teamId); }
}

export async function fetchGuestTeamInfo(slug) {
  if (!slug) return null;
  const { data } = await supabase
    .from('team_guest_info')
    .select('*')
    .eq('slug', slug)
    .maybeSingle();
  return data || null;
}

export async function createTeam(name) {
  const { data, error } = await supabase.rpc('create_team', { p_name: name });
  if (error) throw error;
  return data;
}

export async function joinTeamByCode(code) {
  const { data, error } = await supabase.rpc('join_team_by_code', { p_code: code });
  if (error) throw error;
  return data;
}

export async function renameTeam(teamId, name) {
  const { data, error } = await supabase.rpc('rename_team', { p_team_id: teamId, p_name: name });
  if (error) throw error;
  return data;
}

export async function regenerateInviteCode(teamId) {
  const { data, error } = await supabase.rpc('regenerate_invite_code', { p_team_id: teamId });
  if (error) throw error;
  return data;
}

export async function setMemberRole(teamId, userId, role) {
  const { error } = await supabase.rpc('set_member_role', { p_team_id: teamId, p_user_id: userId, p_role: role });
  if (error) throw error;
}

export async function removeMember(teamId, userId) {
  const { error } = await supabase.rpc('remove_team_member', { p_team_id: teamId, p_user_id: userId });
  if (error) throw error;
}

export async function setTeamGamification(teamId, enabled) {
  const { error } = await supabase.rpc('set_team_gamification', { p_team_id: teamId, p_enabled: enabled });
  if (error) throw error;
}

/** Upload an organization logo and set it for everyone (owners/admins). */
export async function setOrgLogo(teamId, file) {
  let url = null;
  if (file) {
    // Cleared background, cropped tight and sized for the top-left.
    file = await fitLogo(file);
    const path = `org-logos/${teamId}/${Date.now()}.png`;
    const { error: upErr } = await supabase.storage.from('task-images').upload(path, file, { contentType: file.type });
    if (upErr) throw upErr;
    url = supabase.storage.from('task-images').getPublicUrl(path).data.publicUrl;
  }
  const { error } = await supabase.rpc('set_org_logo', { p_team_id: teamId, p_url: url });
  if (error) throw error;
  return url;
}
