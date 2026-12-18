import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTeam } from '../context/TeamContext';
import { useProjects, projectPath } from '../lib/projects';
import { sectionsOf, sectionOf, sectionColor, REVIEW, COMPLETED } from '../lib/sections';
import { openTask, openTaskMenu, openNewTask, openProjectDialog } from '../lib/events';
import { taskTitle } from '../lib/taskText';
import { dueLabel } from '../lib/dueDates';
import { Card } from '../components/ProjectBoard';
import { ProjectTile, recentProjects, navPush } from '../components/Phone';
import { Icon, Menu, MenuItem, useMenu } from '../ui';
import TaskDots from '../components/TaskDots';

/*
 * The phone's own pages: Home (your projects and your tasks) and My tasks
 * (your tasks as a board). Dashboard renders these on a phone, with the
 * tasks it already loaded.
 */

const dayOf = (d) => {
  if (!d) return null;
  const x = new Date(String(d).length === 10 ? `${d}T00:00:00` : d);
  if (Number.isNaN(x.getTime())) return null;
  x.setHours(0, 0, 0, 0);
  return x;
};
const byDue = (a, b) => {
  const da = dayOf(a.due_date); const db = dayOf(b.due_date);
  if (da && db) return da - db;
  if (da || db) return da ? -1 : 1;
  return new Date(b.date_received || b.created_at || 0) - new Date(a.date_received || a.created_at || 0);
};

function sectionInfo(t, projects) {
  const p = projects.find(x => x.id === t.project_id);
  const list = sectionsOf(p);
  const key = t._review ? 'review' : sectionOf(t, list);
  const s = [...list, REVIEW, COMPLETED].find(x => x.key === key);
  return { label: s?.label || 'Open', color: sectionColor(s) };
}

const SORTS = [
  { value: 'recent', label: 'Recents' },
  { value: 'name', label: 'A–Z' },
  { value: 'new', label: 'Newest' },
];

export function PhoneHome({ tasks, loading }) {
  const navigate = useNavigate();
  const { activeTeamId } = useTeam();
  const { projects } = useProjects();
  const [sort, setSortState] = useState(() => localStorage.getItem('tf-phone-proj-sort') || 'recent');
  const setSort = (v) => { setSortState(v); try { localStorage.setItem('tf-phone-proj-sort', v); } catch { /* storage off */ } };
  const sortMenu = useMenu();

  const shownProjects = useMemo(() => {
    const list = [...projects];
    if (sort === 'name') list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    else if (sort === 'new') list.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
    else {
      const rank = recentProjects(activeTeamId);
      const at = (id) => { const i = rank.indexOf(id); return i < 0 ? 999 : i; };
      list.sort((a, b) => at(a.id) - at(b.id));
    }
    return list.slice(0, 4);
  }, [projects, sort, activeTeamId]);

  const open = useMemo(() => tasks.filter(t => t.status !== 'completed').sort(byDue), [tasks]);
  const shown = open.slice(0, 8);

  return (
    <div className="phome">
      <section className="pcard anim-rise">
        <header className="pcard-head">
          <h2>Projects</h2>
          <button ref={sortMenu.anchorRef} type="button" className="pcard-sort" onClick={sortMenu.toggle}>
            {SORTS.find(s => s.value === sort)?.label}<Icon name="chevronDown" size={13} />
          </button>
          <Menu {...sortMenu.props} width={160} align="end">
            {SORTS.map(s => <MenuItem key={s.value} checked={sort === s.value} onClick={() => setSort(s.value)}>{s.label}</MenuItem>)}
          </Menu>
        </header>
        <div className="pcard-rows stagger">
          {shownProjects.map(p => (
            <button key={p.id} type="button" className="pproj-row" onClick={() => { navPush('fwd'); navigate(projectPath(p.id)); }}>
              <ProjectTile project={p} />
              <span className="truncate">{p.name}</span>
            </button>
          ))}
          <button type="button" className="pproj-row is-new" onClick={() => openProjectDialog()}>
            <span className="ptile ptile-new" aria-hidden="true"><Icon name="plus" size={13} /></span>
            <span>New Project</span>
          </button>
        </div>
      </section>

      <section className="pcard pcard-tasks anim-rise" style={{ animationDelay: '60ms' }}>
        <header className="pcard-head">
          <h2>Tasks</h2>
          {open.length > shown.length && (
            <button type="button" className="pcard-sort" onClick={() => navigate('/my-tasks')}>See all {open.length}</button>
          )}
        </header>
        <div className="pcard-rows stagger">
          {loading && !tasks.length && [0, 1, 2].map(i => <span key={i} className="skel ptask-skel" />)}
          {!loading && !open.length && <p className="pcard-empty">Nothing on your plate. Tasks assigned to you show up here.</p>}
          {shown.map(t => {
            const sec = sectionInfo(t, projects);
            return (
              <button key={t.id} type="button" className="ptask-row" onClick={() => openTask(t)} onContextMenu={(e) => openTaskMenu(e, t)}>
                <Icon name="done" size={15} className="ptask-check" />
                <span className="ptask-title truncate">{taskTitle(t)}</span>
                <span className="ptask-due truncate">Due: {t.due_date ? dueLabel(t.due_start, t.due_date, {}) : 'no due date'}</span>
                <span className="ptask-sec truncate"><i style={{ '--c': sec.color }} />{sec.label}</span>
                <TaskDots />
              </button>
            );
          })}
          {!loading && (
            <button type="button" className="ptask-row is-new" onClick={() => openNewTask()}>
              <Icon name="plus" size={15} className="ptask-check" />
              <span className="ptask-title">New task</span>
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

// My tasks, in columns by when they're due (like Asana's My tasks).
const MINE = [
  { key: 'recent', label: 'Recently assigned' },
  { key: 'today', label: 'Do today' },
  { key: 'week', label: 'Do next week' },
  { key: 'later', label: 'Do later' },
];
function columnOf(t) {
  const due = dayOf(t.due_date);
  if (!due) return 'recent';
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.round((due - today) / 86400000);
  if (days <= 0) return 'today';
  if (days <= 7) return 'week';
  return 'later';
}

export function PhoneMyTasks({ tasks, users, loading, onPatch }) {
  const cols = useMemo(() => {
    const m = Object.fromEntries(MINE.map(c => [c.key, []]));
    tasks.forEach(t => { if (t.status !== 'completed') m[columnOf(t)].push(t); });
    Object.values(m).forEach(list => list.sort(byDue));
    return m;
  }, [tasks]);

  return (
    <div className="pb pb-mine">
      {MINE.map((c, ci) => (
        <section key={c.key} className="pb-col" style={{ '--ci': ci }}>
          <header className="pb-head">
            <span className="pb-name">{c.label}</span>
            <button type="button" className="pb-add-top" onClick={() => openNewTask()} aria-label={`Add a task to ${c.label}`}>
              <Icon name="plus" size={14} />
            </button>
          </header>
          <div className="pb-cards">
            {loading && !tasks.length && [0, 1].map(i => <div key={i} className="skel pb-skel" />)}
            {cols[c.key].map((t, i) => (
              <Card key={t.id} t={t} users={users} onPatch={onPatch} locked index={i} col={ci} />
            ))}
            <button type="button" className="pb-add" onClick={() => openNewTask()}>
              <Icon name="plus" size={14} />Add task
            </button>
          </div>
        </section>
      ))}
    </div>
  );
}
