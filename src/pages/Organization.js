import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { format, formatDistanceToNowStrict } from 'date-fns';
import { supabase, ON_NEON } from '../lib/supabase';
import { copyText } from '../lib/events';
import { useTeam } from '../context/TeamContext';
import { fetchTeamMembers, cachedTeamMembers } from '../lib/teams';
import { useProjects, PROJECT_COLORS } from '../lib/projects';
import {
  useOrgTeams, createOrgTeam, updateOrgTeam, deleteOrgTeam, addToTeam, removeFromTeam, setProjectTeams,
} from '../lib/orgTeams';
import { ProjectSwatch } from '../components/ProjectSelect';
import TeamSettings from '../components/TeamSettings';
import TeamActivity from './TeamActivity';
import {
  Avatar, Icon, Tabs, PageHeader, Empty, ConfirmDialog, Menu, MenuItem, MenuLabel, useMenu, toast, fullName,
} from '../ui';
import './Settings.css';
import './Organization.css';

const TABS = [
  { value: 'teams', label: 'Teams' },
  { value: 'activity', label: 'Activity' },
  { value: 'access', label: 'Project access' },
  { value: 'settings', label: 'Members & invites' },
  // Only while people are still moving from the old sign-in.
  ...(ON_NEON ? [{ value: 'moves', label: 'Sign-in move' }] : []),
];

const oops = (err) => toast(err.message || 'Something went wrong', { icon: 'alert' });

/** "Add person" on a team card: everyone in the org who isn't on it yet. */
function AddPerson({ team, people }) {
  const menu = useMenu();
  const others = people.filter(p => !team.members.includes(p.id));
  return (
    <>
      <button ref={menu.anchorRef} type="button" className="btn btn-ghost btn-sm org-add" onClick={menu.toggle} disabled={!others.length}>
        <Icon name="plus" size={13} />Add person
      </button>
      <Menu {...menu.props} width={250}>
        <MenuLabel>Add to {team.name}</MenuLabel>
        {others.map(p => (
          <button key={p.id} type="button" className="menu-item" data-menu-close onClick={() => addToTeam(team.id, p.id).catch(oops)}>
            <Avatar person={p} size={22} />
            <span className="truncate" style={{ flex: 1 }}>{fullName(p)}</span>
          </button>
        ))}
      </Menu>
    </>
  );
}

function ColorPick({ team }) {
  const menu = useMenu();
  return (
    <>
      <button ref={menu.anchorRef} type="button" className="org-dot" style={{ '--c': team.color }} onClick={menu.toggle} aria-label="Team colour" title="Colour" />
      <Menu {...menu.props} width={196}>
        <div className="org-colors">
          {PROJECT_COLORS.map(c => (
            <button
              key={c} type="button" data-menu-close className={`org-color ${c === team.color ? 'is-on' : ''}`} style={{ '--c': c }}
              onClick={() => updateOrgTeam(team.id, { color: c }).catch(oops)} aria-label={c}
            />
          ))}
        </div>
      </Menu>
    </>
  );
}

function TeamCard({ team, people, onDelete, delay }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(team.name);
  const members = team.members.map(id => people.find(p => p.id === id)).filter(Boolean);
  const save = () => {
    setEditing(false);
    const n = name.trim();
    if (n && n !== team.name) updateOrgTeam(team.id, { name: n }).catch(oops);
    else setName(team.name);
  };
  return (
    <section className="org-team" style={{ animationDelay: `${delay}ms` }}>
      <header className="org-team-head">
        <ColorPick team={team} />
        {editing ? (
          <input
            className="input org-team-name-input" value={name} autoFocus maxLength={60}
            onChange={e => setName(e.target.value)} onBlur={save}
            onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { e.stopPropagation(); setName(team.name); setEditing(false); } }}
          />
        ) : (
          <button type="button" className="org-team-name" onClick={() => setEditing(true)} title="Rename">{team.name}</button>
        )}
        <span className="count">{members.length}</span>
        <span className="spacer" />
        <button type="button" className="btn btn-ghost btn-sm btn-icon org-del" onClick={onDelete} aria-label={`Delete ${team.name}`} title="Delete team">
          <Icon name="trash" size={13} />
        </button>
      </header>
      <ul className="org-people">
        {members.map(p => (
          <li key={p.id} className="org-person">
            <Avatar person={p} size={26} />
            <span className="truncate">{fullName(p)}</span>
            <span className={`tag tag-${p.role === 'owner' ? 'purple' : p.role === 'admin' ? 'blue' : 'gray'} org-role`}>{p.role}</span>
            <button type="button" className="org-x" onClick={() => removeFromTeam(team.id, p.id).catch(oops)} aria-label={`Take ${fullName(p)} off ${team.name}`} title="Take off this team">
              <Icon name="x" size={12} />
            </button>
          </li>
        ))}
        {!members.length && <li className="org-none t-3">Nobody yet.</li>}
      </ul>
      <AddPerson team={team} people={people} />
    </section>
  );
}

function TeamsPanel({ orgId, teams, people }) {
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const onTeam = new Set(teams.flatMap(t => t.members));
  const loose = people.filter(p => !onTeam.has(p.id));

  const add = async (e) => {
    e.preventDefault();
    const n = draft.trim();
    if (!n) return;
    setAdding(true);
    try {
      await createOrgTeam(orgId, { name: n, color: PROJECT_COLORS[teams.length % PROJECT_COLORS.length], position: teams.length });
      setDraft('');
    } catch (err) { oops(err); }
    setAdding(false);
  };

  return (
    <div className="org-panel">
      <p className="org-lede t-3">
        Everyone in the organization is on a team. People pick theirs when they join; you can move anyone here.
        Owners and admins see every project whatever team they’re on.
      </p>
      <form className="org-new" onSubmit={add}>
        <Icon name="plus" size={15} />
        <input className="org-new-input" value={draft} onChange={e => setDraft(e.target.value)} placeholder="New team, e.g. Design" maxLength={60} aria-label="New team name" />
        {draft.trim() && <button type="submit" className="btn btn-primary btn-sm" disabled={adding}>{adding ? <span className="spinner" /> : 'Add team'}</button>}
      </form>

      {!teams.length ? (
        <Empty icon="users" title="No teams yet">Add your first team above. Until there are teams, everyone sees every project.</Empty>
      ) : (
        <div className="org-grid">
          {teams.map((t, i) => <TeamCard key={t.id} team={t} people={people} delay={i * 30} onDelete={() => setConfirm(t)} />)}
        </div>
      )}

      {loose.length > 0 && teams.length > 0 && (
        <section className="org-loose">
          <h2 className="st-group-title">Not on a team <span className="count">{loose.length}</span></h2>
          <p className="st-group-sub">They’ll be asked to pick one next time they open Kordelo. Until then they only see projects open to everyone.</p>
          <div className="org-loose-list">
            {loose.map(p => (
              <span key={p.id} className="org-chip"><Avatar person={p} size={20} />{fullName(p)}</span>
            ))}
          </div>
        </section>
      )}

      {confirm && (
        <ConfirmDialog
          title={`Delete ${confirm.name}?`}
          text="Its people stay in the organization without this team. Projects only this team could see become open to everyone, unless other teams are on them."
          confirmLabel="Delete team"
          danger
          onClose={() => setConfirm(null)}
          onConfirm={async () => { try { await deleteOrgTeam(confirm.id); toast('Team deleted'); } catch (err) { oops(err); } setConfirm(null); }}
        />
      )}
    </div>
  );
}

function AccessPanel({ teams, projectTeams }) {
  const { projects } = useProjects();
  const toggle = (projectId, teamId) => {
    const cur = projectTeams.get(projectId) || [];
    const next = cur.includes(teamId) ? cur.filter(x => x !== teamId) : [...cur, teamId];
    setProjectTeams(projectId, next).catch(oops);
  };
  if (!teams.length) {
    return <Empty icon="lock" title="Add teams first">Once the organization has teams, choose here which of them can see each project.</Empty>;
  }
  return (
    <div className="org-panel">
      <p className="org-lede t-3">
        A project open to <b>Everyone</b> is seen by the whole organization. Pick teams to limit it to them; owners and admins always see it.
      </p>
      <div className="org-access">
        {projects.map((p, i) => {
          const on = projectTeams.get(p.id) || [];
          return (
            <div key={p.id} className="org-access-row" style={{ animationDelay: `${i * 25}ms` }}>
              <span className="org-access-proj"><ProjectSwatch project={p} size={12} markSize={20} /><span className="truncate">{p.name}</span></span>
              <div className="org-access-chips">
                <button
                  type="button" className={`chip-toggle ${!on.length ? 'is-on' : ''}`} aria-pressed={!on.length}
                  onClick={() => on.length && setProjectTeams(p.id, []).catch(oops)}
                >
                  <Icon name="globe" size={13} />Everyone
                </button>
                {teams.map(t => (
                  <button
                    key={t.id} type="button" className={`chip-toggle org-team-chip ${on.includes(t.id) ? 'is-on' : ''}`} aria-pressed={on.includes(t.id)}
                    style={{ '--c': t.color }} onClick={() => toggle(p.id, t.id)}
                  >
                    <span className="org-chip-dot" />{t.name}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        {!projects.length && <p className="t-3">No projects yet.</p>}
      </div>
    </div>
  );
}

const REMINDER = 'Hi! Kordelo has moved to a new sign-in. Just sign in once with your usual email and password at https://ellva.vercel.app and your projects and tasks come with you.';

/**
 * Who has signed in since the move to Neon (their account moves over the
 * first time they do), and who still needs to. Once everyone has, the old
 * Supabase project can be shut off.
 */
function MovesPanel({ teamId, people }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    supabase.rpc('account_moves', { p_team: teamId }).then(({ data, error: err }) => {
      if (!live) return;
      if (err) setError(err.message); else setRows(data || []);
    });
    return () => { live = false; };
  }, [teamId]);

  if (error) return <p className="notice notice-error"><Icon name="alert" size={15} />{error}</p>;
  if (!rows) return <div className="org-panel"><span className="spinner" /></div>;
  const byId = new Map(people.map(p => [p.id, p]));
  const list = rows
    .map(r => ({ ...r, person: byId.get(r.user_id) }))
    .sort((a, b) => (a.moved - b.moved) || fullName(a.person || {}).localeCompare(fullName(b.person || {})));
  const done = list.filter(r => r.moved).length;
  const left = list.length - done;
  const when = (iso) => (iso ? formatDistanceToNowStrict(new Date(iso), { addSuffix: true }) : '');

  return (
    <div className="org-panel">
      <div className="org-moves-head">
        <div className="org-moves-count"><span className="num">{done}</span> of {list.length} moved</div>
        <div className="org-moves-bar"><span style={{ width: `${list.length ? (done / list.length) * 100 : 0}%` }} /></div>
      </div>
      <p className="org-lede t-3">
        {left
          ? <>Everyone’s account moves over the first time they sign in to the new Kordelo. <b>{left} still {left === 1 ? 'needs' : 'need'} to sign in once.</b> Keep the old Supabase project running until they have.</>
          : <>Everyone has signed in since the move. <b>The old Supabase project can be shut off.</b></>}
      </p>
      {left > 0 && (
        <button type="button" className="btn btn-sm org-moves-copy" onClick={() => copyText(REMINDER, 'Reminder copied')}>
          <Icon name="copy" size={14} />Copy a reminder to send them
        </button>
      )}
      <div className="org-access">
        {list.map((r, i) => (
          <div key={r.user_id} className="org-access-row org-move-row" style={{ animationDelay: `${i * 25}ms` }}>
            <span className="org-access-proj">
              {r.person ? <Avatar person={r.person} size={22} /> : <Icon name="user" size={16} />}
              <span className="truncate">{r.person ? fullName(r.person) : 'Someone'}</span>
            </span>
            <span className="org-move-state">
              {r.moved
                ? <span className="tag tag-green"><Icon name="check" size={12} />Moved {r.moved_at ? format(new Date(r.moved_at), 'MMM d') : ''}</span>
                : <span className="tag tag-gray">Not signed in yet</span>}
              {r.moved && r.last_sign_in && <span className="t-3 org-move-seen">Last signed in {when(r.last_sign_in)}</span>}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Organization & team settings: owners and admins only (sidebar, above Settings). */
export default function Organization() {
  const { activeTeam, activeTeamId, isAdmin } = useTeam();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(t => t.value === params.get('tab')) ? params.get('tab') : 'teams';
  const { teams, projectTeams, missing } = useOrgTeams(activeTeamId);
  const [people, setPeople] = useState(() => [...cachedTeamMembers(activeTeamId)].sort((a, b) => fullName(a).localeCompare(fullName(b))));

  useEffect(() => {
    let live = true;
    fetchTeamMembers(activeTeamId).then(m => { if (live) setPeople((m || []).sort((a, b) => fullName(a).localeCompare(fullName(b)))); });
    return () => { live = false; };
  }, [activeTeamId, teams]);

  const items = useMemo(() => TABS.map(t => ({ ...t, count: t.value === 'teams' ? teams.length || null : null })), [teams.length]);

  // Everyone else: the members list, invites, and switching, creating or
  // joining organizations (what used to be Settings → Organizations).
  if (!isAdmin) {
    return (
      <div className="page org">
        <PageHeader eyebrow="Organization" title={activeTeam?.name || 'Organization'} sub="Who’s in it, and switching, creating or joining organizations." />
        <TeamSettings />
      </div>
    );
  }

  return (
    <div className="page org">
      <PageHeader eyebrow="Organization" title={activeTeam?.name || 'Organization'} sub="Its teams, who’s on them, what everyone’s been doing, and which projects each team can see." />
      <Tabs className="org-tabs" value={tab} onChange={(v) => setParams(v === 'teams' ? {} : { tab: v }, { replace: true })} items={items} />
      {missing && tab !== 'settings' && tab !== 'activity' && tab !== 'moves' && (
        <p className="notice notice-error"><Icon name="alert" size={15} />Teams aren’t set up in the database yet (run supabase-org-teams-migration.sql).</p>
      )}
      <div key={tab} className="org-body">
        {tab === 'teams' && <TeamsPanel orgId={activeTeamId} teams={teams} people={people} />}
        {tab === 'activity' && <TeamActivity />}
        {tab === 'access' && <AccessPanel teams={teams} projectTeams={projectTeams} />}
        {tab === 'settings' && <TeamSettings />}
        {tab === 'moves' && <MovesPanel teamId={activeTeamId} people={people} />}
      </div>
    </div>
  );
}
