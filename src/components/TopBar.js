import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { format, differenceInDays, differenceInMonths } from 'date-fns';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { usePets } from '../context/PetContext';
import { useTheme } from '../context/ThemeContext';
import { useThemeCustomization } from '../context/ThemeCustomizationContext';
import { useHeaderActions } from '../context/HeaderActionsContext';
import { useNotifications } from '../context/NotificationContext';
import { userXpToNext } from '../lib/xp';
import { useDoneToday } from '../lib/doneToday';
import { openSearch, OPEN_NOTIFICATIONS } from '../lib/events';
import NotificationPopout from './NotificationCenter';
import { hotkeyLabel } from '../lib/hotkeys';
import { useProjects, PROJECT_VIEWS, projectPath } from '../lib/projects';
import { sectionsOf } from '../lib/sections';
import { SETTINGS_SECTIONS } from '../lib/settingsSections';
import { ProjectSwatch } from './ProjectSelect';
import { useOrgTeams } from '../lib/orgTeams';
import { Icon, Avatar, Menu, MenuItem, MenuSep, MenuLabel, useMenu, fullName } from '../ui';

// First path segment → the page name in the breadcrumb.
const TITLES = {
  dashboard: 'Dashboard', inbox: 'Inbox', messages: 'Messages', tasks: 'Tasks', review: 'Ready for review',
  context: 'Context', organization: 'Organization', 'team-activity': 'Team activity', submissions: 'Submissions',
  settings: 'Settings',
};
export const routeTitle = (pathname) => {
  const seg = pathname.split('/').filter(Boolean)[0] || 'dashboard';
  return TITLES[seg] || seg.charAt(0).toUpperCase() + seg.slice(1);
};

/** "6 mo" — how long you've been on Kordelo (profile start date, else signup). */
export function tenureLabel(since) {
  if (!since) return null;
  const d = new Date(since);
  if (Number.isNaN(d.getTime())) return null;
  const days = Math.max(0, differenceInDays(new Date(), d));
  if (days < 30) return `${days} d`;
  const months = differenceInMonths(new Date(), d);
  if (months < 12) return `${months} mo`;
  const yrs = Math.floor(months / 12);
  const rem = months % 12;
  return rem ? `${yrs} yr ${rem} mo` : `${yrs} yr`;
}

/** Level pill: a ring that fills toward the next level, "Lv 45". */
export function LevelPill() {
  const { userLevel, gamificationEnabled } = usePets();
  const [pulse, setPulse] = useState(0);
  const [gain, setGain] = useState(null);

  useEffect(() => {
    const on = (e) => {
      const n = e.detail?.userXpGained;
      if (!n) return;
      setPulse(p => p + 1);
      setGain({ n, k: Date.now() });
    };
    window.addEventListener('xp-awarded', on);
    return () => window.removeEventListener('xp-awarded', on);
  }, []);

  if (!gamificationEnabled) return null;
  const level = userLevel?.level || 1;
  const xp = userLevel?.xp || 0;
  const next = userXpToNext(level);
  const pct = Math.max(0, Math.min(1, xp / Math.max(1, next)));
  const r = 7;
  const c = 2 * Math.PI * r;
  return (
    <span
      key={pulse}
      className={`pill pill-level ${pulse ? 'is-pulsing' : ''}`}
      style={{ position: 'relative' }}
      title={`Level ${level} · ${Math.round(xp)}/${next} XP to level ${level + 1}`}
    >
      <svg className="ring" viewBox="0 0 18 18" aria-hidden="true">
        <circle className="ring-track" cx="9" cy="9" r={r} strokeWidth="2.2" />
        <circle
          className="ring-fill" cx="9" cy="9" r={r} strokeWidth="2.2"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct)}
          transform="rotate(-90 9 9)"
        />
      </svg>
      Lv {level}
      {gain && <span key={gain.k} className="xp-float" onAnimationEnd={() => setGain(null)}>+{gain.n} XP</span>}
    </span>
  );
}

/** "12 today": the tasks and subtasks you finished today. */
export function DoneTodayPill() {
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  const n = useDoneToday(user?.id, fullName(profile), activeTeamId);
  if (n == null) return null;
  return (
    <span key={n} className="pill pill-mono pill-done" title={`You finished ${n} task${n === 1 ? '' : 's'} and subtasks today`}>
      <Icon name="check" size={13} />{n} today
    </span>
  );
}

export function TenurePill() {
  const { user, profile } = useAuth();
  const label = tenureLabel(profile?.start_date || user?.created_at);
  if (!label) return null;
  return (
    <span className="pill pill-mono" title="Time on Kordelo">
      <Icon name="clock" size={13} />{label}
    </span>
  );
}

export function AccountMenu() {
  const { user, profile, signOut } = useAuth();
  const { teams, activeTeam, switchTeam } = useTeam();
  const { mode } = useTheme();
  const { setThemeMode } = useThemeCustomization();
  const navigate = useNavigate();
  const menu = useMenu();
  const me = profile || { email: user?.email };

  return (
    <>
      <button ref={menu.anchorRef} type="button" className="me-btn" onClick={menu.toggle} aria-label="Account menu" aria-expanded={menu.open}>
        <Avatar person={me} size={32} />
      </button>
      <Menu {...menu.props} align="end" width={264}>
        <div className="menu-head">
          <Avatar person={me} size={34} />
          <div style={{ minWidth: 0 }}>
            <div className="truncate" style={{ fontWeight: 600, fontSize: 14 }}>{fullName(profile) || 'You'}</div>
            <div className="truncate t-3" style={{ fontSize: 12.5 }}>{user?.email}</div>
          </div>
        </div>
        <MenuSep />
        {teams.length > 0 && <MenuLabel>Organization</MenuLabel>}
        {teams.map(t => (
          <MenuItem key={t.id} icon="users" checked={t.id === activeTeam?.id} onClick={() => switchTeam(t.id)}>{t.name}</MenuItem>
        ))}
        <MenuSep />
        <MenuLabel>Theme</MenuLabel>
        <MenuItem icon="sun" checked={mode === 'light'} onClick={() => setThemeMode('light')} keepOpen>Light</MenuItem>
        <MenuItem icon="moon" checked={mode === 'dark'} onClick={() => setThemeMode('dark')} keepOpen>Dark</MenuItem>
        <MenuItem icon="monitor" checked={mode === 'system'} onClick={() => setThemeMode('system')} keepOpen>System</MenuItem>
        <MenuSep />
        <MenuItem icon="search" kbd={hotkeyLabel('search') || undefined} onClick={openSearch}>Search</MenuItem>
        <MenuItem icon="settings" onClick={() => navigate('/settings')}>Settings</MenuItem>
        {activeTeam?.slug && (
          <MenuItem icon="external" onClick={() => window.open(`/submit/${activeTeam.slug}`, '_blank', 'noopener')}>Guest portal</MenuItem>
        )}
        <MenuSep />
        <MenuItem icon="logout" danger onClick={async () => { await signOut(); navigate('/login'); }}>Sign out</MenuItem>
      </Menu>
    </>
  );
}

// The bell. It owns the popout, which anything can open with openNotifications().
function NotifButton() {
  const { unreadCount } = useNotifications();
  const ref = useRef(null);
  // false | 'open' | 'closing' (plays the exit, then unmounts)
  const [state, setState] = useState(false);
  const open = state === 'open';
  const close = useCallback(() => setState(s => (s === 'open' ? 'closing' : s)), []);
  const closed = useCallback(() => setState(s => (s === 'closing' ? false : s)), []);
  useEffect(() => {
    const onOpen = () => setState('open');
    window.addEventListener(OPEN_NOTIFICATIONS, onOpen);
    return () => window.removeEventListener(OPEN_NOTIFICATIONS, onOpen);
  }, []);
  return (
    <>
      <button
        ref={ref} type="button" className={`topbar-icon ${open ? 'is-open' : ''}`} onClick={() => (open ? close() : setState('open'))}
        aria-label="Notifications" title="Notifications" aria-haspopup="dialog" aria-expanded={open}
      >
        <Icon name="bell" size={17} />
        {unreadCount > 0 && <span key={unreadCount} className="rail-badge">{unreadCount > 9 ? '9+' : unreadCount}</span>}
      </button>
      {state && <NotificationPopout anchorRef={ref} onClose={close} closing={state === 'closing'} onClosed={closed} />}
    </>
  );
}

/**
 * Where you are: organization › project › view, or organization › page
 * (› settings section). Earlier steps are links; the last one is the page.
 */
function Breadcrumbs() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { activeTeam, activeTeamId, isAdmin } = useTeam();
  const { projects } = useProjects();
  // First step: the team(s) you're on inside the organization; the
  // organization itself when you aren't on one.
  const { teams } = useOrgTeams(activeTeamId);
  const mine = teams.filter(t => t.members.includes(user?.id));
  const [, seg1, seg2, seg3] = pathname.split('/');

  const steps = [];
  if (seg1 === 'projects') {
    const project = projects.find(p => p.id === seg2);
    // A section tab (s-<key>) shows the section's name.
    const sec = seg3?.startsWith('s-') && project ? sectionsOf(project).find(x => `s-${x.key}` === seg3) : null;
    const view = sec ? { value: seg3, label: sec.label } : (PROJECT_VIEWS.find(v => v.value === seg3) || PROJECT_VIEWS[0]);
    steps.push({
      key: `p-${seg2}`,
      label: seg2 === 'all' ? 'All projects' : (project?.name || 'Project'),
      mark: project ? <ProjectSwatch project={project} size={10} markSize={18} /> : null,
      to: projectPath(seg2),
    });
    steps.push({ key: `v-${view.value}`, label: view.label });
  } else {
    steps.push({ key: seg1 || 'home', label: routeTitle(pathname), to: seg1 === 'settings' && params.get('section') ? '/settings' : null });
    if (seg1 === 'settings') {
      const section = SETTINGS_SECTIONS.find(s => s.id === params.get('section'));
      if (section) steps.push({ key: `s-${section.id}`, label: section.label });
    }
  }

  return (
    <nav className="crumb" aria-label="Breadcrumb">
      <button
        type="button" className="crumb-org" onClick={() => isAdmin && navigate('/organization')}
        disabled={!isAdmin} title={isAdmin ? 'Teams and organization settings' : mine.map(t => t.name).join(', ') || activeTeam?.name}
      >
        {mine.length ? mine.map((t, i) => (
          <span key={t.id} className="crumb-team" style={{ '--c': t.color }}>
            {i > 0 && <span className="crumb-team-and" aria-hidden="true">,</span>}
            <span className="crumb-team-dot" aria-hidden="true" />
            <span className="truncate">{t.name}</span>
          </span>
        )) : <span className="truncate">{activeTeam?.name || 'Kordelo'}</span>}
      </button>
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        return (
          <React.Fragment key={s.key}>
            <Icon name="chevronRight" size={14} className="crumb-sep" />
            {last || !s.to ? (
              <span key={s.key} className={`crumb-step ${last ? 'is-current' : ''}`} aria-current={last ? 'page' : undefined}>
                {s.mark}<span className="truncate">{s.label}</span>
              </span>
            ) : (
              <button type="button" className="crumb-step crumb-link" onClick={() => navigate(s.to)}>
                {s.mark}<span className="truncate">{s.label}</span>
              </button>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

// The bar across the top of every page: where you are, the page's own
// actions, then your level, tenure, notifications and account.
export default function TopBar() {
  const actions = useHeaderActions();
  const { activeTeam } = useTeam();
  const orgName = activeTeam?.name || '';
  return (
    <header className="topbar">
      {activeTeam?.logo_url
        ? <img className="mobile-logo mobile-logo-img" src={activeTeam.logo_url} alt={orgName} />
        : <span className="mobile-logo" aria-hidden="true">{orgName.trim().charAt(0).toUpperCase() || '·'}</span>}
      <Breadcrumbs />
      <div className="topbar-right">
        <span className="topbar-date">{format(new Date(), 'EEE d MMM')}</span>
        {actions && <div className="topbar-actions">{actions}</div>}
        <span className="topbar-sep" />
        <DoneTodayPill />
        <LevelPill />
        <span className="hide-phone"><TenurePill /></span>
        <button type="button" className="topbar-icon hide-phone" onClick={openSearch} aria-label="Search" title="Search (/)">
          <Icon name="search" size={17} />
        </button>
        <NotifButton />
        <AccountMenu />
      </div>
    </header>
  );
}
