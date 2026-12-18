import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { useHeaderActions } from '../context/HeaderActionsContext';
import { useProjects, projectPath } from '../lib/projects';
import { cachedTeamMembers, fetchTeamMembers } from '../lib/teams';
import { openProjectDialog, openSections, openNewTask, openSearch } from '../lib/events';
import { Icon, Avatar } from '../ui';
import { useEscapeStack } from '../ui/Sheet';
import ModalPortal from './ModalPortal';
import { ProjectGlyph } from './ProjectSelect';
import { routeTitle } from '../lib/routeTitle';
import { SETTINGS_SECTIONS } from '../lib/settingsSections';
import './Phone.css';

/*
 * The phone layout: a big date-and-title header at the top of each page,
 * a floating glass tab bar at the bottom, and bottom sheets for menus.
 * Desktop never renders any of this.
 */

export const OPEN_PHONE_MORE = 'phone-more';
export const openPhoneMore = () => window.dispatchEvent(new CustomEvent(OPEN_PHONE_MORE));

// ── Recently opened projects (this device) ──
const recentKey = (teamId) => `tf-recent-projects:${teamId || 'none'}`;
export function recentProjects(teamId) {
  try { return JSON.parse(localStorage.getItem(recentKey(teamId)) || '[]'); } catch { return []; }
}
function noteRecent(teamId, id) {
  if (!id || id === 'all') return;
  try {
    const list = [id, ...recentProjects(teamId).filter(x => x !== id)].slice(0, 20);
    localStorage.setItem(recentKey(teamId), JSON.stringify(list));
  } catch { /* storage off */ }
}

export function greeting(name) {
  const h = new Date().getHours();
  const part = h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening';
  return `Good ${part}${name ? `, ${name}` : ''}`;
}

/** A project's colour tile with its icon (or picture). */
export function ProjectTile({ project, size = 34 }) {
  if (project?.image_url) return <img className="ptile ptile-img" src={project.image_url} alt="" style={{ width: size, height: size }} aria-hidden="true" />;
  return (
    <span className="ptile" style={{ '--proj': project?.color || 'var(--text-4)', width: size, height: size }} aria-hidden="true">
      <ProjectGlyph icon={project?.icon || 'list'} size={Math.round(size * 0.5)} stroke={2.2} />
    </span>
  );
}

/** A sheet that slides up from the bottom. */
export function PhoneSheet({ onClose, label, children, className = '' }) {
  useEscapeStack(onClose);
  return (
    <ModalPortal onDismiss={onClose}>
      <div className="psheet-overlay" onClick={onClose} />
      <div className={`psheet ${className}`} role="dialog" aria-label={label}>
        <div className="psheet-grabber" />
        {children}
      </div>
    </ModalPortal>
  );
}

function ProjectSheet({ project, onClose }) {
  const later = (fn) => { onClose(); setTimeout(fn, 160); };
  return (
    <PhoneSheet onClose={onClose} label={project.name} className="psheet-project">
      <div className="psheet-list stagger">
        <button type="button" className="psheet-item" onClick={() => later(() => openProjectDialog(project))}>Edit Project</button>
        <button type="button" className="psheet-item" onClick={() => later(() => openSections(project.id, 'new'))}>Add Section</button>
      </div>
      <button type="button" className="psheet-item psheet-danger" onClick={() => later(() => openProjectDialog({ ...project, _delete: true }))}>Delete Project</button>
    </PhoneSheet>
  );
}

function TasksSheet({ onClose }) {
  const later = (fn) => { onClose(); setTimeout(fn, 160); };
  return (
    <PhoneSheet onClose={onClose} label="My tasks">
      <div className="psheet-list stagger">
        <button type="button" className="psheet-item" onClick={() => later(() => openNewTask())}>New Task</button>
        <button type="button" className="psheet-item" onClick={() => later(openSearch)}>Search</button>
      </div>
    </PhoneSheet>
  );
}

function useTeamPeople() {
  const { activeTeamId } = useTeam();
  const [people, setPeople] = useState(() => cachedTeamMembers(activeTeamId) || []);
  useEffect(() => {
    let live = true;
    setPeople(cachedTeamMembers(activeTeamId) || []);
    fetchTeamMembers(activeTeamId).then(m => { if (live && m?.length) setPeople(m); });
    return () => { live = false; };
  }, [activeTeamId]);
  return people;
}

/** The top of every page on a phone: today's date, then the page's title. */
export function PhoneTop() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { activeTeamId } = useTeam();
  const { projects } = useProjects();
  const actions = useHeaderActions();
  const people = useTeamPeople();
  const [sheet, setSheet] = useState(null);
  const [, seg1, seg2] = pathname.split('/');
  const project = seg1 === 'projects' ? projects.find(p => p.id === seg2) : null;
  useEffect(() => { if (project) noteRecent(activeTeamId, project.id); }, [project, activeTeamId]);

  let title = routeTitle(pathname);
  let right = actions ? <div className="ptop-actions">{actions}</div> : null;
  let back = null;
  const setting = seg1 === 'settings' && SETTINGS_SECTIONS.find(s => s.id === new URLSearchParams(search).get('section'));
  if (setting) {
    title = setting.label;
    back = (
      <button type="button" className="ptop-back" onClick={() => navigate('/settings')}>
        <Icon name="chevronLeft" size={20} />Settings
      </button>
    );
  }
  if (seg1 === 'home') {
    title = greeting(profile?.first_name);
    right = (
      <button type="button" className="ptop-btn" onClick={openPhoneMore} aria-label="More pages">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /><path d="M17.5 3v7M14 6.5h7" />
        </svg>
      </button>
    );
  } else if (seg1 === 'my-tasks') {
    title = 'My tasks';
    right = <button type="button" className="ptop-btn" onClick={() => setSheet('tasks')} aria-label="Menu"><Icon name="more" size={22} /></button>;
  } else if (seg1 === 'projects') {
    title = seg2 === 'all' ? 'All projects' : (project?.name || '');
    right = project ? (
      <>
        <span className="ptop-people" aria-label={`${people.length} people`}>
          {people.slice(0, 3).map(p => <Avatar key={p.id} person={p} size={27} />)}
        </span>
        <button type="button" className="ptop-btn" onClick={() => setSheet('project')} aria-label="Project menu"><Icon name="more" size={22} /></button>
      </>
    ) : null;
  }

  return (
    <header className="ptop">
      <div className="ptop-row">
        {back || <span className="ptop-date">{format(new Date(), 'EEE, MMMM d')}</span>}
        <div className="ptop-right">{right}</div>
      </div>
      <h1 key={title} className="ptop-title truncate">{title || <span className="skel" style={{ width: 120, height: 26, display: 'inline-block' }} />}</h1>
      {sheet === 'project' && project && <ProjectSheet project={project} onClose={() => setSheet(null)} />}
      {sheet === 'tasks' && <TasksSheet onClose={() => setSheet(null)} />}
    </header>
  );
}

const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * The tab bar's highlight: one blob behind the current tab that glides to
 * the next on a spring. It stretches with its speed and squashes as it
 * settles, so it moves like jelly, smoothly, with no stops between steps.
 * index -1 hides it (a page that isn't a tab).
 */
export function TabBlob({ barRef, index }) {
  const ref = useRef(null);
  const sim = useRef({ x: null, v: 0, target: 0, raf: 0 });
  useLayoutEffect(() => {
    const bar = barRef.current;
    const el = ref.current;
    if (!bar || !el) return undefined;
    const s = sim.current;
    const draw = () => {
      // Faster = longer and flatter; it keeps its area, roughly.
      const stretch = Math.min(0.45, Math.abs(s.v) / 2600);
      el.style.transform = `translateX(${s.x}px) scale(${1 + stretch}, ${1 - stretch * 0.55})`;
    };
    const step = (() => {
      let last = 0;
      const tick = (now) => {
        const dt = Math.min(0.032, last ? (now - last) / 1000 : 0.016);
        last = now;
        // A soft, slightly underdamped spring: it overshoots a touch and wobbles in.
        const k = 230; const c = 19;
        const a = -k * (s.x - s.target) - c * s.v;
        s.v += a * dt;
        s.x += s.v * dt;
        draw();
        if (Math.abs(s.v) < 4 && Math.abs(s.x - s.target) < 0.3) {
          s.x = s.target; s.v = 0; draw(); s.raf = 0; last = 0; return;
        }
        s.raf = requestAnimationFrame(tick);
      };
      return () => { if (!s.raf) { last = 0; s.raf = requestAnimationFrame(tick); } };
    })();
    const place = (animate) => {
      const it = bar.querySelectorAll('.tabbar-item')[index];
      if (!it) { el.style.opacity = '0'; s.x = null; return; }
      el.style.width = `${it.offsetWidth}px`;
      el.style.height = `${it.offsetHeight}px`;
      el.style.top = `${it.offsetTop}px`;
      s.target = it.offsetLeft;
      // A re-measure mid-glide just moves where it's heading.
      if (!animate && s.raf) return;
      const appearing = s.x === null;
      el.style.opacity = '1';
      if (appearing || !animate || calm()) {
        s.x = s.target; s.v = 0; draw();
        if (appearing && animate && !calm()) {
          el.animate([{ opacity: 0, scale: '0.6' }, { opacity: 1, scale: '1' }], { duration: 420, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' });
        }
        return;
      }
      step();
    };
    place(true);
    const ro = new ResizeObserver(() => place(false));
    ro.observe(bar);
    return () => ro.disconnect();
  }, [barRef, index]);
  useEffect(() => () => cancelAnimationFrame(sim.current.raf), []);
  return <span ref={ref} className="tabbar-blob" aria-hidden="true" />;
}

/** The Projects tab: a small glass list of the team's projects above the bar. */
export function ProjectsPop({ onClose }) {
  useEscapeStack(onClose);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { projects } = useProjects();
  const go = (to) => { onClose(); navigate(to); };
  return (
    <ModalPortal onDismiss={onClose}>
      <div className="ppop-overlay" onClick={onClose} />
      <div className="ppop" role="menu" aria-label="Projects">
        <div className="ppop-list stagger">
          {projects.map(p => (
            <button key={p.id} type="button" role="menuitem" className={`ppop-item ${pathname.startsWith(`/projects/${p.id}`) ? 'is-on' : ''}`} onClick={() => go(projectPath(p.id))}>
              <ProjectTile project={p} />
              <span className="truncate">{p.name}</span>
            </button>
          ))}
          <button type="button" role="menuitem" className="ppop-item is-new" onClick={() => { onClose(); setTimeout(() => openProjectDialog(), 160); }}>
            <span className="ptile ptile-new" aria-hidden="true"><Icon name="plus" size={13} /></span>
            <span>New Project</span>
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}

// ── Elastic edges and pull to refresh ──

const OVERLAYS = '.psheet-overlay, .more-sheet-overlay, .dialog-overlay, .sheet-overlay, .ppop-overlay, .menu';
const NO_PULL = 'input, textarea, select, [contenteditable="true"], .tabbar';
const PULL_AT = 80; // how far (after the stretch) a pull must go to refresh
const PULL_FINGER = 150; // and how far the finger itself must travel

/** A hard refresh: fetch the newest app, not the copy the offline cache kept. */
const REFRESHED = 'tf-refreshed';

// What the app's background looks like right now: its picture, the filter
// on it, where it sits and the tint over it, so the refresh cover can be an
// exact copy of it (public/index.html), not a flat colour.
function coverLook() {
  const body = getComputedStyle(document.body);
  const bg = body.getPropertyValue('--bg').trim() || getComputedStyle(document.documentElement).backgroundColor;
  const layer = document.getElementById('tf-bg-layer');
  if (!layer || !document.body.classList.contains('has-bg-image') || !layer.style.backgroundImage) return { bg };
  const ls = getComputedStyle(layer);
  // An inline picture (the saved copy in localStorage, lib/themeColors) is
  // too big to pass along: the new page reads that same saved copy.
  const img = layer.style.backgroundImage.includes('data:') ? 'cache' : layer.style.backgroundImage;
  return {
    bg,
    img,
    filter: ls.filter !== 'none' ? ls.filter : '',
    pos: ls.backgroundPosition,
    tint: getComputedStyle(document.body, '::after').backgroundColor,
  };
}
const COVER = 'tf-refresh-cover';
const COVER_VARS = ['--tf-cover', '--tf-cover-img', '--tf-cover-filter', '--tf-cover-pos', '--tf-cover-tint'];

// The picture's average colour, so the instant before the new page has
// decoded it shows its own colour, not the theme's (often near-black) one.
async function averageColour(cssUrl) {
  const m = /url\("?(.*?)"?\)$/.exec(cssUrl || '');
  if (!m) return null;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = m[1];
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  } catch { return null; } // another site's picture without CORS
}

export async function hardRefresh() {
  // On the way out the screen dissolves into the theme's background colour;
  // the new page starts under that same colour (public/index.html) and
  // PullToRefresh fades it away once the app is ready. No boot flashes.
  const root = document.documentElement;
  const look = coverLook();
  const imgCss = look.img === 'cache' ? document.getElementById('tf-bg-layer')?.style.backgroundImage : look.img;
  try { sessionStorage.setItem(REFRESHED, '1'); } catch { /* storage off */ }
  const save = () => { try { sessionStorage.setItem(COVER, JSON.stringify(look)); } catch { /* storage off */ } };
  save();
  averageColour(imgCss).then(avg => { if (avg) { look.bg = avg; save(); } });
  const vars = { '--tf-cover': look.bg, '--tf-cover-img': imgCss, '--tf-cover-filter': look.filter, '--tf-cover-pos': look.pos, '--tf-cover-tint': look.tint };
  Object.entries(vars).forEach(([k, v]) => { if (v) root.style.setProperty(k, v); });
  root.classList.add('tf-cover', 'tf-uncover');
  void root.offsetHeight; // start from clear…
  root.classList.remove('tf-uncover'); // …and fade in
  const out = new Promise(r => setTimeout(r, 450));
  try {
    const regs = await navigator.serviceWorker?.getRegistrations?.();
    await Promise.all((regs || []).map(r => r.update().catch(() => {})));
    const keys = await window.caches?.keys?.();
    await Promise.all((keys || []).map(k => window.caches.delete(k)));
  } catch { /* nothing cached, or caches are blocked: a plain reload still works */ }
  await out;
  window.location.reload();
}

// Can something between the finger and the page scroll this way itself?
function innerScrolls(target, down) {
  for (let el = target; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    const oy = getComputedStyle(el).overflowY;
    if (/(auto|scroll)/.test(oy) && el.scrollHeight > el.clientHeight + 1) {
      if (down ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true;
    }
  }
  return false;
}

// The farther you pull, the less it follows: like iOS's rubber band.
const stretch = (x) => { const c = window.innerHeight * 0.7; return (1 - 1 / ((x * 0.45) / c + 1)) * c; };

/**
 * On a phone: the page stretches a little past its top and bottom and
 * springs back; pull far enough at the top and it refreshes the app.
 */
export function PullToRefresh() {
  const ring = useRef(null);
  const [state, setState] = useState(() => {
    try { return sessionStorage.getItem(REFRESHED) ? 'done' : 'idle'; } catch { return 'idle'; }
  }); // idle | pull | ready | busy | done
  // Just refreshed: a welcome back, then back to normal.
  useEffect(() => {
    if (state !== 'done') return undefined;
    try { sessionStorage.removeItem(REFRESHED); sessionStorage.removeItem(COVER); } catch { /* storage off */ }
    const root = document.documentElement;
    let gone = false;
    const timers = [];
    const done = () => {
      root.classList.remove('tf-cover', 'tf-uncover');
      COVER_VARS.forEach(k => root.style.removeProperty(k));
      setState('idle');
    };
    // Lift the cover only once what's under it is finished: the page has
    // content, no loader is spinning, and the real background has decoded
    // and faded all the way in. Then it's a pure cross-fade, nothing moves.
    const ready = async () => {
      const layer = document.getElementById('tf-bg-layer');
      const page = document.querySelector('.app-page');
      if (!page || !page.children.length || document.querySelector('.route-loader, .page-loading')) return false;
      if (!layer || !document.body.classList.contains('has-bg-image')) return !root.style.getPropertyValue('--tf-cover-img');
      if (getComputedStyle(layer).opacity !== '1') return false;
      const m = /url\("?(.*?)"?\)$/.exec(layer.style.backgroundImage);
      if (m) { const img = new Image(); img.src = m[1]; try { await img.decode(); } catch { /* show it anyway */ } }
      return true;
    };
    const started = Date.now();
    const check = async () => {
      if (gone) return;
      if (!(await ready()) && Date.now() - started < 2500) { timers.push(setTimeout(check, 80)); return; }
      if (gone) return;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (gone) return;
        root.classList.add('tf-uncover');
        timers.push(setTimeout(done, 800));
      }));
    };
    check();
    return () => { gone = true; timers.forEach(clearTimeout); };
  }, [state]);
  useEffect(() => {
    const main = document.querySelector('.app-main');
    if (!main) return undefined;
    let start = null; // { x, y }
    let origin = 0; // where the finger first went down (y)
    let wasTop = false; // the page was already at its top when it did
    let mode = null; // 'top' | 'bottom' | 'none'
    let dist = 0;
    let armed = false; // pulled far enough: letting go now refreshes
    let busy = false;
    const show = (d) => {
      main.style.transform = d ? `translateY(${d}px)` : '';
      const el = ring.current;
      if (!el) return;
      const p = Math.min(1, Math.max(0, d / PULL_AT));
      el.style.opacity = mode === 'top' ? String(p) : '0';
      el.style.transform = `translate(-50%, ${Math.max(0, d) * 0.55 - 10}px) rotate(${p * 270}deg) scale(${0.6 + p * 0.4})`;
    };
    const settle = (to = 0) => {
      main.style.transition = 'transform 0.55s cubic-bezier(0.22, 1, 0.36, 1)';
      if (ring.current) ring.current.style.transition = 'transform 0.55s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.3s ease';
      show(to);
      setTimeout(() => {
        main.style.transition = '';
        if (ring.current) ring.current.style.transition = '';
      }, 560);
    };
    const onStart = (e) => {
      if (busy || e.touches.length !== 1) { start = null; return; }
      if (e.target.closest?.(NO_PULL) || document.querySelector(OVERLAYS)) { start = null; return; }
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY };
      origin = t.clientY;
      wasTop = window.scrollY <= 0;
      mode = null;
      dist = 0;
      armed = false;
    };
    const onMove = (e) => {
      if (!start) return;
      const t = e.touches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (!mode) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        const doc = document.documentElement;
        const atTop = window.scrollY <= 0;
        const atBottom = window.innerHeight + window.scrollY >= doc.scrollHeight - 1;
        if (Math.abs(dx) > Math.abs(dy)) mode = 'none';
        else if (dy > 0 && atTop && wasTop && !innerScrolls(e.target, true)) mode = 'top';
        else if (dy < 0 && atBottom && !innerScrolls(e.target, false)) mode = 'bottom';
        else mode = 'none';
        if (mode !== 'none') { start = { x: t.clientX, y: t.clientY }; return; }
      }
      if (mode === 'none') return;
      e.preventDefault();
      dist = mode === 'top' ? stretch(Math.max(0, dy)) : -stretch(Math.max(0, -dy));
      show(dist);
      if (mode === 'top') {
        // Armed only while both the stretch and the finger are far enough;
        // easing back up before letting go disarms it.
        armed = dist >= PULL_AT && t.clientY - origin >= PULL_FINGER;
        setState(armed ? 'ready' : 'pull');
      }
    };
    const onEnd = (e) => {
      if (!start || !mode || mode === 'none') { start = null; return; }
      start = null;
      if (mode === 'top' && armed && e.type === 'touchend') {
        busy = true;
        setState('busy');
        settle(56);
        setTimeout(hardRefresh, 350);
        return;
      }
      armed = false;
      setState('idle');
      settle(0);
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
      main.style.transform = '';
    };
  }, []);
  return (
    <div ref={ring} className={`ptr ptr-${state}`} aria-hidden="true">
      {state === 'busy' ? <span className="ptr-spin" /> : <Icon name="refresh" size={18} />}
    </div>
  );
}
