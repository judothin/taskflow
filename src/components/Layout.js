import React, { useEffect, useRef, useState } from 'react';
import { Outlet, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { useTheme } from '../context/ThemeContext';
import { useThemeCustomization } from '../context/ThemeCustomizationContext';
import { useNotifications } from '../context/NotificationContext';
import { ChatProvider, useChats } from '../context/ChatContext';
import { HeaderActionsProvider } from '../context/HeaderActionsContext';
import { useWaitingOnMeCount } from '../lib/reviews';
import useIsPhone from '../lib/useIsPhone';
import useReorder, { useSavedOrder } from '../lib/useReorder';
import { takePendingTheme } from '../lib/themeShare';
import { prefetchAll, prefetchRoute } from '../lib/pagePrefetch';
import {
  openNewTask, openQuickLog, openQuickContext, openSearch, openNoteScan, openContextMenu, copyText, openProjectDialog,
} from '../lib/events';
import { Icon, Avatar, ToastHost, fullName, Menu, MenuItem, MenuSep, MenuLabel, useMenu } from '../ui';
import ModalPortal from './ModalPortal';
import ScrollMemory from './ScrollMemory';
import GlobalSearch from './GlobalSearch';
import GlobalShortcuts from './GlobalShortcuts';
import ScanNotifier from './ScanNotifier';
import QuickContext from './QuickContext';
import NoteScan from './NoteScan';
import TaskContextMenu from './TaskContextMenu';
import ContextMenuHost from './ContextMenuHost';
import SendForReviewHost from './SendForReview';
import ProjectDialogHost, { projectMenu } from './ProjectDialog';
import SectionsDialogHost from './SectionsDialog';
import FieldsDialogHost from './CustomFields';
import AsanaImportHost from './AsanaImport';
import TeamPickGate from './TeamPickGate';
import { ProjectSwatch } from './ProjectSelect';
import { useProjects, projectPath } from '../lib/projects';
import TopBar, { TenurePill } from './TopBar';
import ErrorBoundary from './ErrorBoundary';
import { desktopApp } from '../lib/desktop';
import { useEscapeStack } from '../ui/Sheet';
import { ProjectsPop, TabBlob, OPEN_PHONE_MORE } from './Phone';

// A wordmark (wide) logo stands alone; an icon (squarish) logo sits beside
// the organization's name. The shape is remembered per logo so a reload
// doesn't flash the name in and out.
const WIDE_RATIO = 1.8;

// A one-colour logo (all white, all black) vanishes on a background of the
// same tone, so it's recoloured to suit light or dark mode. Colourful logos
// are left alone. Returns 'light', 'dark' or 'color'.
function logoTone(img) {
  try {
    const w = 64, h = Math.max(1, Math.round(64 * img.naturalHeight / img.naturalWidth));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    let n = 0, lum = 0, sat = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 64) continue;
      const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
      lum += (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      sat += mx ? (mx - mn) / mx : 0;
      n++;
    }
    if (!n) return 'color';
    if (sat / n > 0.25) return 'color';
    return lum / n > 150 ? 'light' : lum / n < 90 ? 'dark' : 'color';
  } catch { return 'color'; } // couldn't read the pixels (no CORS)
}
const shapeKey = (url) => `tf-logo-ratio:${url}`;
function useLogoShape(url) {
  const read = () => {
    if (!url) return null;
    const r = parseFloat(localStorage.getItem(shapeKey(url)));
    return Number.isFinite(r) ? r > WIDE_RATIO : null;
  };
  const [wide, setWide] = useState(read);
  useEffect(() => { setWide(read()); }, [url]);
  const setRatio = (ratio) => {
    if (!url || !Number.isFinite(ratio)) return;
    try { localStorage.setItem(shapeKey(url), String(ratio)); } catch { /* storage full or blocked */ }
    setWide(ratio > WIDE_RATIO);
  };
  return [wide, setRatio];
}

// The rail, top to bottom. `phone` = also a tab in the phone tab bar.
const NAV = [
  { to: '/inbox', label: 'Inbox', icon: 'bell', badge: 'inbox' },
  { to: '/messages', label: 'Messages', icon: 'message', badge: 'messages' },
  { to: '/context', label: 'Context', icon: 'book' },
  { to: '/submissions', label: 'Submissions', icon: 'inbox' },
];

// Badge counts are computed once, in the shell, and handed down — each count
// hook holds a realtime subscription, so one per nav item would be wasteful.
const BadgeContext = React.createContext({});
const useBadge = (kind) => React.useContext(BadgeContext)[kind] || 0;

// Right-click on a page in the rail or tab bar.
const navMenu = (e, navigate, to, label, extra = []) => openContextMenu(e, {
  title: label,
  items: [
    { icon: 'arrowRight', label: `Go to ${label}`, onClick: () => navigate(to) },
    { icon: 'external', label: 'Open in new tab', onClick: () => window.open(to, '_blank', 'noopener') },
    { icon: 'link', label: 'Copy link', onClick: () => copyText(`${window.location.origin}${to}`, 'Link copied') },
    ...extra,
  ],
});

// Lets anything in the rail offer "Reset sidebar order" in its right-click menu.
const RailOrderContext = React.createContext({ resetItems: [] });

function RailItem({ item }) {
  const count = useBadge(item.badge);
  const navigate = useNavigate();
  const { resetItems } = React.useContext(RailOrderContext);
  return (
    <NavLink
      to={item.to}
      className={({ isActive }) => `rail-item ${isActive ? 'is-on' : ''}`}
      aria-label={item.label}
      onContextMenu={(e) => navMenu(e, navigate, item.to, item.label, resetItems)}
    >
      <Icon name={item.icon} size={18} />
      <span className="rail-label">{item.label}</span>
      {count > 0 && <span key={count} className="rail-badge">{count > 99 ? '99+' : count}</span>}
      <span className="rail-tip">{item.label}</span>
    </NavLink>
  );
}

// The team's projects, under the pages (like Asana's sidebar).
function RailProjects({ headDrag }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { activeTeamId } = useTeam();
  const { user } = useAuth();
  const { projects: all } = useProjects();
  const { resetItems } = React.useContext(RailOrderContext);
  const openId = pathname.startsWith('/projects/') ? pathname.split('/')[2] : null;
  // Your own order of the projects, kept per organization in this browser.
  const ids = all.map(p => p.id);
  const [order, saveOrder, resetOrder, custom] = useSavedOrder(`tf-rail-projects:${user?.id}:${activeTeamId}`, ids);
  const byId = new Map(all.map(p => [p.id, p]));
  const projects = order.map(id => byId.get(id)).filter(Boolean);
  const { target, handle } = useReorder(order, saveOrder);
  const resetMore = [...(custom ? [{ icon: 'undo', label: 'Reset project order', onClick: resetOrder }] : []), ...resetItems];
  return (
    <>
      <div className="rail-section" {...headDrag} title="Drag to move this section">
        <span>Projects</span>
        <button type="button" className="rail-section-add" onClick={() => openProjectDialog()} title="New project" aria-label="New project">
          <Icon name="plus" size={14} stroke={2.2} />
        </button>
      </div>
      <div className="rail-projects">
        {projects.map(p => (
          <button
            key={p.id}
            type="button"
            {...target(p.id)}
            {...handle(p.id)}
            className={`rail-item ${openId === p.id ? 'is-on' : ''} ${target(p.id).className}`}
            data-prefetch={projectPath(p.id)}
            onClick={() => navigate(projectPath(p.id))}
            onContextMenu={(e) => projectMenu(e, p, { navigate, teamId: activeTeamId, extra: resetMore })}
            aria-label={p.name}
          >
            <ProjectSwatch project={p} size={12} markSize={20} />
            <span className="rail-label">{p.name}</span>
            <span className="rail-tip">{p.name}</span>
          </button>
        ))}
        {!projects.length && <span className="rail-empty">No projects yet</span>}
      </div>
    </>
  );
}

/** The rail's Create button: a menu of everything you can make. */
function CreateMenu() {
  const menu = useMenu();
  const navigate = useNavigate();
  return (
    <>
      <button
        ref={menu.anchorRef} type="button" className={`rail-create ${menu.open ? 'is-open' : ''}`}
        onClick={menu.toggle} aria-label="Create" aria-haspopup="menu" aria-expanded={menu.open}
      >
        <Icon name="plus" size={16} stroke={2.2} />
        <span className="rail-label">Create</span>
        <span className="rail-tip">Create</span>
      </button>
      <Menu {...menu.props} side="right" width={232} className="create-menu">
        <MenuItem icon="check" onClick={() => openNewTask()}>Task</MenuItem>
        <MenuItem icon="list" onClick={() => openProjectDialog()}>Project</MenuItem>
        <MenuItem icon="done" onClick={openQuickLog}>Quick log</MenuItem>
        <MenuItem icon="camera" onClick={openNoteScan}>Scan notebook notes</MenuItem>
        <MenuItem icon="book" onClick={openQuickContext}>Context</MenuItem>
        <MenuSep />
        <MenuItem icon="users" onClick={() => navigate('/organization?tab=settings')}>Invite</MenuItem>
      </Menu>
    </>
  );
}

function Rail({ nav }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { isAdmin, activeTeam, teams, switchTeam } = useTeam();
  const orgMenu = useMenu();
  const orgName = activeTeam?.name || 'Kordelo';
  const logo = activeTeam?.logo_url;
  const [logoWide, setLogoWide] = useLogoShape(logo);
  const [tone, setTone] = useState('color');

  // Everything in the rail is a block you can drag anywhere in it. The
  // spacer is the stretch that pins whatever is under it to the bottom.
  const foot = [
    { to: '/organization', label: 'Organization', tip: 'Organization & teams', icon: 'users' },
    { to: '/settings', label: 'Settings', icon: 'settings' },
  ];
  const defaults = ['brand', 'create', ...nav.map(n => n.to), 'projects', 'spacer', ...foot.map(n => n.to)];
  const [order, saveOrder, resetOrder, custom] = useSavedOrder(`tf-rail-order:${user?.id}`, defaults);
  const { target, handle, dragging } = useReorder(order, saveOrder);
  const resetItems = custom ? [{ icon: 'undo', label: 'Reset sidebar order', onClick: resetOrder }] : [];
  const railOrder = { resetItems };

  const wrap = (id, children, grab = true) => {
    const t = target(id);
    return (
      <div
        key={id}
        data-rail-block=""
        {...t}
        {...(grab ? handle(id, '[data-rail-block]') : {})}
        className={`rail-block rail-block-${id.replace(/\W/g, '')} ${t.className}`}
      >
        {children}
      </div>
    );
  };

  const render = (id) => {
    if (id === 'brand') {
      return wrap('brand', (
        <>
          <button
            ref={orgMenu.anchorRef} type="button" className={`rail-brand ${orgMenu.open ? 'is-open' : ''}`}
            onClick={orgMenu.toggle} aria-label={`${orgName}: switch organization`} title={orgName}
            aria-haspopup="menu" aria-expanded={orgMenu.open}
          >
            {logo ? (
              <>
                <img
                  key={logo}
                  className={`rail-org-logo ${logoWide ? 'is-wide' : 'is-icon'} tone-${tone}`}
                  src={logo}
                  crossOrigin="anonymous"
                  alt={logoWide ? orgName : ''}
                  onLoad={(e) => { const im = e.currentTarget; setLogoWide(im.naturalWidth / im.naturalHeight); setTone(logoTone(im)); }}
                />
                {logoWide === false && <span className="rail-word">{orgName}</span>}
              </>
            ) : (
              <>
                <span className="rail-word">{orgName}</span>
                <span className="rail-initial" aria-hidden="true">{(orgName || '?').trim().charAt(0).toUpperCase()}</span>
              </>
            )}
            <Icon name="chevronDown" size={13} className="rail-brand-caret" />
          </button>
          <Menu {...orgMenu.props} width={248} className="org-menu">
            <MenuLabel>Organizations</MenuLabel>
            {teams.map(t => (
              <MenuItem key={t.id} checked={t.id === activeTeam?.id} onClick={() => { if (t.id !== activeTeam?.id) { switchTeam(t.id); navigate('/dashboard'); } }}>
                <span className="org-menu-row">
                  <span className="org-menu-mark" aria-hidden="true">{(t.name || '?').trim().charAt(0).toUpperCase()}</span>
                  <span className="truncate">{t.name}</span>
                </span>
              </MenuItem>
            ))}
            <MenuSep />
            {isAdmin && <MenuItem icon="settings" onClick={() => navigate('/organization')}>Organization settings</MenuItem>}
            <MenuItem icon="plus" onClick={() => navigate('/organization?tab=settings')}>Add or join an organization</MenuItem>
          </Menu>
        </>
      ));
    }
    if (id === 'create') return wrap('create', <CreateMenu />);
    // The Projects heading is what you grab to move the whole section.
    if (id === 'projects') return wrap('projects', <RailProjects headDrag={handle('projects', '[data-rail-block]')} />, false);
    if (id === 'spacer') {
      const t = target('spacer');
      return <div key="spacer" {...t} className={`rail-spacer ${t.className}`} aria-hidden="true" />;
    }
    const item = nav.find(n => n.to === id);
    if (item) return wrap(id, <RailItem item={item} />);
    const f = foot.find(n => n.to === id);
    if (f) {
      return wrap(id, (
        <NavLink to={f.to} className={({ isActive }) => `rail-item ${isActive ? 'is-on' : ''}`} aria-label={f.label} onContextMenu={(e) => navMenu(e, navigate, f.to, f.label, resetItems)}>
          <Icon name={f.icon} size={18} />
          <span className="rail-label">{f.label}</span>
          <span className="rail-tip">{f.tip || f.label}</span>
        </NavLink>
      ));
    }
    return null;
  };

  return (
    <RailOrderContext.Provider value={railOrder}>
      <aside
        className={`rail ${dragging ? 'is-reordering' : ''}`}
        aria-label="Primary"
        onPointerOver={(e) => {
          // About to open a page: make sure its data is fresh and ready.
          const el = e.target.closest?.('a[href], [data-prefetch]');
          if (el) prefetchRoute(el.getAttribute('data-prefetch') || el.getAttribute('href'), { teamId: activeTeam?.id, userId: user?.id, isAdmin });
        }}
        onContextMenu={(e) => { if (custom) openContextMenu(e, { title: 'Sidebar', items: resetItems }); }}
      >
        {order.map(render)}
      </aside>
    </RailOrderContext.Provider>
  );
}

// ── Phone ────────────────────────────────────────────────────────

function CreateSheet({ onClose }) {
  useEscapeStack(onClose);
  const navigate = useNavigate();
  const go = (fn) => { onClose(); setTimeout(fn, 140); };
  const items = [
    { icon: 'check', label: 'Task', run: () => openNewTask() },
    { icon: 'list', label: 'Project', run: () => openProjectDialog() },
    { icon: 'done', label: 'Quick log', run: openQuickLog },
    { icon: 'camera', label: 'Scan notebook notes', run: openNoteScan },
    { icon: 'book', label: 'Save context', run: openQuickContext },
  ];
  return (
    <ModalPortal onDismiss={onClose}>
      <div className="more-sheet-overlay" onClick={onClose} />
      <div className="more-sheet stagger" role="dialog" aria-label="Create">
        <div className="more-grabber" />
        {items.map(it => (
          <button key={it.label} type="button" className="more-item" onClick={() => go(it.run)}>
            <Icon name={it.icon} size={19} />{it.label}
          </button>
        ))}
      </div>
    </ModalPortal>
  );
}

function MoreSheet({ nav, onClose, onCreate }) {
  useEscapeStack(onClose);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, profile, signOut } = useAuth();
  const { teams, activeTeam, switchTeam, isAdmin } = useTeam();
  const { mode } = useTheme();
  const { setThemeMode } = useThemeCustomization();
  const { unread: chatUnread } = useChats();
  const reviewCount = useBadge('review');
  const go = (to) => { onClose(); navigate(to); };
  const later = (fn) => { onClose(); setTimeout(fn, 140); };
  const nextMode = { light: 'dark', dark: 'system', system: 'light' }[mode];

  return (
    <ModalPortal onDismiss={onClose}>
      <div className="more-sheet-overlay" onClick={onClose} />
      <div className="more-sheet" role="dialog" aria-label="Menu">
        <div className="more-grabber" />
        <div className="more-head">
          <Avatar person={profile || { email: user?.email }} size={38} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="truncate" style={{ fontWeight: 600 }}>{fullName(profile) || 'You'}</div>
            <div className="truncate t-3" style={{ fontSize: 13 }}>{activeTeam?.name}</div>
          </div>
          <TenurePill />
        </div>
        <div className="stagger">
          {onCreate && (
            <button type="button" className="more-item" onClick={onCreate}>
              <Icon name="plus" size={19} />Create
            </button>
          )}
          <button type="button" className={`more-item ${pathname.startsWith('/review') ? 'is-on' : ''}`} onClick={() => go('/review')}>
            <Icon name="eye" size={19} />Ready for review
            {reviewCount > 0 && <span className="rail-badge">{reviewCount}</span>}
          </button>
          {nav.filter(item => !['/inbox', '/messages'].includes(item.to)).map(item => (
            <button key={item.to} type="button" className={`more-item ${pathname.startsWith(item.to) ? 'is-on' : ''}`} onClick={() => go(item.to)}>
              <Icon name={item.icon} size={19} />{item.label}
            </button>
          ))}
          {isAdmin && (
            <button type="button" className={`more-item ${pathname.startsWith('/organization') ? 'is-on' : ''}`} onClick={() => go('/organization')}>
              <Icon name="users" size={19} />Organization
            </button>
          )}
        </div>
        <div className="more-sep" />
        <button type="button" className={`more-item ${pathname.startsWith('/messages') ? 'is-on' : ''}`} onClick={() => go('/messages')}>
          <Icon name="message" size={19} />Messages
          {chatUnread > 0 && <span className="rail-badge">{chatUnread}</span>}
        </button>
        <button type="button" className="more-item" onClick={() => later(openSearch)}>
          <Icon name="search" size={19} />Search
        </button>
        <button type="button" className="more-item" onClick={() => setThemeMode(nextMode)}>
          <Icon name={mode === 'dark' ? 'moon' : mode === 'system' ? 'monitor' : 'sun'} size={19} />
          Theme: {mode.charAt(0).toUpperCase() + mode.slice(1)}
        </button>
        {teams.length > 1 && (
          <>
            <div className="more-sep" />
            {teams.map(t => (
              <button key={t.id} type="button" className={`more-item ${t.id === activeTeam?.id ? 'is-on' : ''}`} onClick={() => { switchTeam(t.id); onClose(); }}>
                <Icon name="users" size={19} />{t.name}
                {t.id === activeTeam?.id && <Icon name="check" size={16} style={{ marginLeft: 'auto' }} />}
              </button>
            ))}
          </>
        )}
        <div className="more-sep" />
        <button type="button" className="more-item" style={{ color: 'var(--danger)' }} onClick={async () => { onClose(); await signOut(); navigate('/login'); }}>
          <Icon name="logout" size={19} />Sign out
        </button>
      </div>
    </ModalPortal>
  );
}

// The phone's floating tab bar. The Home page's top-right button opens
// "More" (every other page); Projects opens a list of projects.
const ProjectsIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
    <rect x="3.5" y="7.5" width="14" height="13" rx="2.5" /><path d="M7 4.5h11a2.5 2.5 0 0 1 2.5 2.5v10" />
  </svg>
);
function TabBar({ nav }) {
  const [sheet, setSheet] = useState(null); // 'create' | 'more' | 'projects'
  const { pathname } = useLocation();
  const inboxCount = useBadge('inbox');
  useEffect(() => {
    const on = () => setSheet('more');
    window.addEventListener(OPEN_PHONE_MORE, on);
    return () => window.removeEventListener(OPEN_PHONE_MORE, on);
  }, []);
  useEffect(() => { setSheet(s => (s === 'projects' ? null : s)); }, [pathname]);
  const tab = (to, label, icon, count) => (
    <NavLink to={to} className={({ isActive }) => `tabbar-item ${isActive ? 'is-on' : ''}`}>
      <Icon name={icon} size={24} stroke={1.7} />
      {count > 0 && <span key={count} className="rail-badge">{count > 9 ? '9+' : count}</span>}
      {label}
    </NavLink>
  );
  const inProject = pathname.startsWith('/projects');
  const barRef = useRef(null);
  const at = (p) => pathname === p || pathname.startsWith(`${p}/`);
  const index = sheet === 'projects' ? 2 : sheet === 'more' ? -1
    : at('/home') ? 0 : at('/my-tasks') ? 1 : inProject ? 2 : at('/inbox') ? 3 : at('/settings') ? 4 : -1;
  return (
    <>
      <nav ref={barRef} className="tabbar" aria-label="Primary">
        <TabBlob barRef={barRef} index={index} />
        {tab('/home', 'Home', 'home')}
        {tab('/my-tasks', 'Tasks', 'done')}
        <button
          type="button"
          className={`tabbar-item ${sheet === 'projects' || (inProject && sheet !== 'more') ? 'is-on' : ''}`}
          onClick={() => setSheet(s => (s === 'projects' ? null : 'projects'))}
          aria-expanded={sheet === 'projects'}
        >
          <ProjectsIcon />Projects
        </button>
        {tab('/inbox', 'Inbox', 'bell', inboxCount)}
        {tab('/settings', 'Settings', 'settings')}
      </nav>
      {sheet === 'projects' && <ProjectsPop onClose={() => setSheet(null)} />}
      {sheet === 'create' && <CreateSheet onClose={() => setSheet(null)} />}
      {sheet === 'more' && <MoreSheet nav={nav} onCreate={() => setSheet('create')} onClose={() => setSheet(null)} />}
    </>
  );
}

// ── Shell ────────────────────────────────────────────────────────

// The phone's tabs, left to right: moving right slides the next page in from
// the right, moving left from the left. Anything else is "deeper" (right).
const TAB_ORDER = ['home', 'my-tasks', 'projects', 'inbox', 'settings'];
const tabRank = (section) => { const i = TAB_ORDER.indexOf(section.split('/')[0]); return i < 0 ? TAB_ORDER.length : i; };

function PageOutlet() {
  const { pathname } = useLocation();
  const isPhone = useIsPhone();
  const dir = useRef('fwd');
  // Inside a project the tabs animate themselves; only a different project remounts the page.
  const [, seg1 = 'dashboard', seg2] = pathname.split('/');
  const section = seg1 === 'projects' ? `projects/${seg2}` : seg1;
  // From one project straight to another: one quick fade for the whole
  // page, not the page, its view and every row each easing in (a flash).
  const prev = useRef(section);
  const swap = useRef(false);
  if (prev.current !== section) {
    swap.current = prev.current.startsWith('projects/') && section.startsWith('projects/');
    dir.current = tabRank(section) >= tabRank(prev.current) ? 'fwd' : 'back';
    prev.current = section;
  }
  // The phone header's title slides the same way (Phone.css).
  React.useLayoutEffect(() => { document.documentElement.dataset.navDir = dir.current; }, [section]);
  // Phones: arriving on a screen plays nothing. Whatever would animate in
  // (rows rising in turn, swatches and badges popping) starts finished,
  // before the first paint; endless ones (spinners) and the push itself run.
  const { search } = useLocation();
  React.useLayoutEffect(() => {
    if (!isPhone) return;
    const main = document.querySelector('.app-main');
    main?.getAnimations({ subtree: true }).forEach((a) => {
      const timing = a.effect?.getTiming?.();
      if (!timing || timing.iterations === Infinity || /^ng-/.test(a.animationName || '')) return;
      try { a.finish(); } catch { /* nothing to finish */ }
    });
  }, [pathname, search, isPhone]);
  const enter = swap.current ? 'page-swap' : isPhone ? `page-slide page-${dir.current}` : 'page-enter';
  return (
    <div key={section} className={`app-page ${enter}`}>
      <ErrorBoundary><Outlet /></ErrorBoundary>
    </div>
  );
}

export default function Layout() {
  return <ChatProvider><Shell /></ChatProvider>;
}

function Shell() {
  const { user } = useAuth();
  const { isAdmin, activeTeam } = useTeam();
  const reviewCount = useWaitingOnMeCount(activeTeam?.id, user?.id);
  const { unreadCount } = useNotifications();
  const { unread: chatUnread, setNavigate } = useChats();
  const badges = React.useMemo(() => ({ review: reviewCount, inbox: unreadCount, messages: chatUnread }), [reviewCount, unreadCount, chatUnread]);
  const isPhone = useIsPhone();
  const nav = NAV.filter(n => !n.adminOnly || isAdmin);
  const [scanOpen, setScanOpen] = useState(false);

  const navigateTo = useNavigate();
  useEffect(() => {
    const d = takePendingTheme();
    if (d) navigateTo(`/theme?d=${d}`);
  }, [navigateTo]);
  // Chat toasts ("Open") navigate from outside the router tree.
  useEffect(() => { setNavigate(navigateTo); }, [navigateTo, setNavigate]);
  // The desktop app: a clicked notification opens its page here.
  useEffect(() => desktopApp()?.onNavigate((to) => navigateTo(to)), [navigateTo]);
  // Once things are idle, load every page's data so each opens complete.
  useEffect(() => prefetchAll({ teamId: activeTeam?.id, userId: user?.id, isAdmin }), [activeTeam?.id, user?.id, isAdmin]);

  useEffect(() => {
    const onScan = () => setScanOpen(true);
    window.addEventListener('open-note-scan', onScan);
    return () => window.removeEventListener('open-note-scan', onScan);
  }, []);

  return (
    <BadgeContext.Provider value={badges}>
    <div className="app">
      <Rail nav={nav} />
      <main className="app-main">
        <HeaderActionsProvider>
          <ScrollMemory />
          <TopBar />
          <PageOutlet />
        </HeaderActionsProvider>
      </main>
      {isPhone && <TabBar nav={nav} />}

      <GlobalSearch />
      <GlobalShortcuts />
      <ScanNotifier />
      <QuickContext hideTrigger />
      <TaskContextMenu />
      <ContextMenuHost />
      <ProjectDialogHost />
      <SectionsDialogHost />
      <FieldsDialogHost />
      <AsanaImportHost />
      <SendForReviewHost />
      <TeamPickGate />
      {scanOpen && <NoteScan onClose={() => setScanOpen(false)} />}
      <ToastHost />
    </div>
    </BadgeContext.Provider>
  );
}
