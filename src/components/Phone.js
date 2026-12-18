import React, { useEffect, useState } from 'react';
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
export function ProjectTile({ project, size = 28 }) {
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
  const { pathname } = useLocation();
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
          {people.slice(0, 3).map(p => <Avatar key={p.id} person={p} size={22} />)}
        </span>
        <button type="button" className="ptop-btn" onClick={() => setSheet('project')} aria-label="Project menu"><Icon name="more" size={22} /></button>
      </>
    ) : null;
  }

  return (
    <header className="ptop">
      <div className="ptop-row">
        <span className="ptop-date">{format(new Date(), 'EEE, MMMM d')}</span>
        <div className="ptop-right">{right}</div>
      </div>
      <h1 key={title} className="ptop-title truncate">{title || <span className="skel" style={{ width: 120, height: 26, display: 'inline-block' }} />}</h1>
      {sheet === 'project' && project && <ProjectSheet project={project} onClose={() => setSheet(null)} />}
      {sheet === 'tasks' && <TasksSheet onClose={() => setSheet(null)} />}
    </header>
  );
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
