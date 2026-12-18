import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { useAuth } from './AuthContext';
import { fetchMyTeams } from '../lib/teams';
import { fetchUserPrefs, saveUserPrefs } from '../lib/userPrefs';
import { peek, keep } from '../lib/instant';

const TeamContext = createContext({});
export const useTeam = () => useContext(TeamContext);

const activeKey = (uid) => `tf-active-team-${uid || 'anon'}`;
// Your teams as last loaded, so the app opens with them straight away
// (lib/instant; cleared on sign-out). The server's list replaces them.
const teamsKey = (uid) => (uid ? `teams:${uid}` : null);
const lastTeams = (uid) => {
  const v = peek(teamsKey(uid));
  return v?.teams?.length ? v : null;
};

export function TeamProvider({ children }) {
  const { user, loading: authLoading } = useAuth();
  const uid = user?.id;

  const [teams, setTeams] = useState(() => lastTeams(uid)?.teams || []);
  const [activeTeamId, setActiveTeamId] = useState(() => lastTeams(uid)?.active || null);
  const [loading, setLoading] = useState(() => !lastTeams(uid));

  const refreshTeams = useCallback(async () => {
    if (!uid) return;
    const list = await fetchMyTeams(uid);
    setTeams(list);
    setActiveTeamId(prev => (prev && list.some(t => t.id === prev)) ? prev : (list[0]?.id || null));
    return list;
  }, [uid]);

  useEffect(() => {
    // Wait for auth's own session restore before deciding anything — on a
    // fresh page load `uid` is briefly `undefined` before it resolves, and
    // treating that the same as "confirmed logged out" (teams=[], loading
    // false) briefly looked like a zero-team account, which could flash
    // RequireTeam into /onboarding for existing users (same bug class as
    // the pet-spin-on-refresh issue — see PetContext.js).
    if (authLoading) return undefined;
    if (!uid) { setTeams([]); setActiveTeamId(null); setLoading(false); return undefined; }
    let cancelled = false;
    // This person's teams as last loaded (the same objects the first render
    // used, so nothing redraws); none kept: wait for the server.
    const kept = lastTeams(uid);
    if (kept) {
      setTeams(kept.teams);
      setActiveTeamId(kept.active);
      setLoading(false);
    } else {
      setTeams([]);
      setLoading(true);
    }
    let retry = 0;
    let wait = 2000;
    (async function loadTeams() {
      let list;
      let prefs;
      try {
        [list, prefs] = await Promise.all([fetchMyTeams(uid), fetchUserPrefs(uid).catch(() => null)]);
      } catch {
        // A failed request mustn't read as "no teams" (that would send you
        // to onboarding) or leave the spinner up: try again, waiting longer
        // each time (2s, 4s, 8s… up to a minute) so an outage or a blocked
        // Supabase project isn't hammered by every open tab.
        if (!cancelled) { retry = setTimeout(loadTeams, wait); wait = Math.min(wait * 2, 60000); }
        return;
      }
      if (cancelled) return;
      let remembered = prefs?.active_team_id || null;
      if (!remembered) {
        try { remembered = localStorage.getItem(activeKey(uid)); } catch { /* noop */ }
      }
      const resolved = (remembered && list.some(t => t.id === remembered)) ? remembered : (list[0]?.id || null);
      // Unchanged lists keep their objects, so nothing redraws.
      setTeams(prev => (JSON.stringify(prev) === JSON.stringify(list) ? prev : list));
      setActiveTeamId(resolved);
      setLoading(false);
      keep(teamsKey(uid), { teams: list, active: resolved });
    })();
    return () => { cancelled = true; clearTimeout(retry); };
  }, [uid, authLoading]);

  const switchTeam = useCallback((teamId) => {
    setActiveTeamId(teamId);
    // Open on this organization next launch.
    const kept = lastTeams(uid);
    if (kept) keep(teamsKey(uid), { ...kept, active: teamId });
    try { localStorage.setItem(activeKey(uid), teamId); } catch { /* noop */ }
    saveUserPrefs(uid, { active_team_id: teamId });
  }, [uid]);

  const activeTeam = teams.find(t => t.id === activeTeamId) || null;
  const isOwner = activeTeam?.role === 'owner';
  const isAdmin = activeTeam?.role === 'owner' || activeTeam?.role === 'admin';

  return (
    <TeamContext.Provider value={{
      teams, activeTeam, activeTeamId, loading,
      switchTeam, refreshTeams, isOwner, isAdmin,
    }}>
      {children}
    </TeamContext.Provider>
  );
}
