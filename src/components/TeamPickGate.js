import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { useOrgTeams, pickMyTeam } from '../lib/orgTeams';
import { Dialog, Icon, toast } from '../ui';
import '../pages/Organization.css';

/**
 * Asks someone which team they're on when their organization has teams and
 * they aren't on one yet (right after joining, or when teams are added
 * later). Owners and admins aren't asked; they see everything anyway and
 * set their own team on the Organization page.
 */
export default function TeamPickGate() {
  const { user } = useAuth();
  const { activeTeam, activeTeamId, isAdmin } = useTeam();
  const { teams, loading } = useOrgTeams(isAdmin ? null : activeTeamId);
  const [busy, setBusy] = useState(null);

  if (isAdmin || loading || !teams.length || !user) return null;
  if (teams.some(t => t.members.includes(user.id))) return null;

  const pick = async (t) => {
    setBusy(t.id);
    try {
      await pickMyTeam(t.id);
      toast(`You’re on ${t.name}`);
    } catch (err) {
      toast(err.message, { icon: 'alert' });
    }
    setBusy(null);
  };

  return (
    <Dialog
      title="Which team are you on?"
      text={<>Teams in <strong>{activeTeam?.name}</strong> each see their own projects. An owner or admin can move you later.</>}
      onClose={() => {}}
    >
      <div className="tpg-list">
        {teams.map((t, i) => (
          <button key={t.id} type="button" className="tpg-team" style={{ '--c': t.color, animationDelay: `${i * 40}ms` }} onClick={() => pick(t)} disabled={!!busy}>
            <span className="org-dot" />
            <span className="tpg-name truncate">{t.name}</span>
            <span className="t-3 tpg-count">{busy === t.id ? <span className="spinner" /> : <>{t.members.length} {t.members.length === 1 ? 'person' : 'people'}<Icon name="arrowRight" size={13} /></>}</span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}
