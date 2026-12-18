import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { format, isSameMonth, eachDayOfInterval, startOfMonth, endOfMonth, isAfter, startOfDay, subMonths, getDate, getDaysInMonth } from 'date-fns';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { fetchTeamMembers, cachedTeamMembers } from '../lib/teams';
import { completeTask } from '../lib/completeTask';
import { leaveDone, finishSubtask } from '../lib/leaveDone';
import { celebrate } from '../lib/celebrate';
import useRefresh from '../lib/useRefresh';
import { toggleFold, withClass, hiding } from '../lib/fold';
import { taskTitle, pageLabel, taskBodyHtml, htmlToText, isUrl } from '../lib/taskText';
import { asSubtasks, makeSubtask, sortSubtasks, subtaskProgress, setSubtaskDone, setSubtaskAssignees, setSubtaskDue, completions } from '../lib/subtasks';
import { MonthChart } from '../components/MonthChart';
import MonthStats from '../components/MonthStats';
import { assigneesOf, creatorName, isAssignedTo, setTaskAssignees } from '../lib/assignees';
import AssigneeSelect, { OwnerSelect } from '../components/AssigneeSelect';
import useSubtaskDrag from '../lib/useSubtaskDrag';
import { useSortable, pointerDrag, noNativeDrag } from '../lib/sortable';
import DoneSubsToggle from '../components/DoneSubsToggle';
import { openSections, openFields, openAsanaImport, openTask, openTaskMenu, openNewTask, openContextMenu, copyText, tasksChanged, queueChanged, taskPatched, queuePatched, TASKS_CHANGED, QUEUE_CHANGED, TASK_PATCHED, QUEUE_PATCHED, sendForReview } from '../lib/events';
import TaskTable, { GROUPS, CardImage } from '../components/TaskTable';
import { useCommentImages, taskImageOf } from '../lib/taskImages';
import { useTaskOrder, inTaskOrder } from '../lib/taskOrder';
import BulkActionBar from '../components/BulkActionBar';
import ViewToggle, { useViewMode } from '../components/ViewToggle';
import useBulkSelect from '../lib/useBulkSelect';
import { fetchMyFocus, startTask, pauseTask, removeFromFocus, reorderFocus, addToFocus } from '../lib/focus';
import useFlipRows from '../lib/useFlipRows';
import { searchRank } from '../lib/fuzzySearch';
import { useProjectFields, fieldText, fieldValue } from '../lib/customFields';
import { useProjects, setCurrentProject } from '../lib/projects';
import { useProjectSections, sectionOf, statusInfo } from '../lib/sections';
import ProjectHeader, { PROJECT_VIEWS } from '../components/ProjectHeader';
import { useProjectTabs, isSectionTab, sectionKeyOf } from '../lib/projectTabs';
import ProjectBoard from '../components/ProjectBoard';
import { PhoneHome, PhoneMyTasks } from './PhoneHome';
import useIsPhone from '../lib/useIsPhone';
import ProjectGallery from '../components/ProjectGallery';
import ProjectCalendar from '../components/ProjectCalendar';
import ProjectStats from '../components/ProjectStats';
import Review from './Review';
import { warmImages } from '../lib/warmImages';
import { subtaskMenu } from '../lib/subtaskMenu';
import DatePicker from '../components/DatePicker';
import { setTaskDue } from '../lib/dueDates';
import SubtaskRename from '../components/SubtaskRename';
import { Icon, Menu, MenuItem, MenuSep, MenuLabel, useMenu, SearchInput, Tabs, Lightbox, shortDate, cap, toast, fullName } from '../ui';
import './Dashboard.css';
import { peek, keep } from '../lib/instant';
import { isIdle, onIdleChange } from '../lib/idle';
import { useReviewPosts } from '../lib/reviews';

const CACHE = 'tf-dash-cache-v3';

// The task list's tabs and sorts (this used to be the separate Tasks page).
const TABS = [
  { value: 'active', label: 'Active' },
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'on_hold', label: 'On hold' },
  { value: 'critical', label: 'Critical' },
  { value: 'review', label: 'Review' },
  { value: 'completed', label: 'Completed' },
  { value: 'all', label: 'All' },
];
const SORTS = [
  { value: 'date_desc', label: 'Newest first' },
  { value: 'date_asc', label: 'Oldest first' },
  { value: 'roi', label: 'Priority' },
  { value: 'due', label: 'Due date' },
  { value: 'manual', label: 'My order' },
];
const ROI_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
// In a project, pass its sections: a task whose status it doesn't have
// counts as being in the first one (where the board shows it).
const matchTab = (t, tab, sections) => {
  if (tab === 'all') return true;
  if (tab === 'active') return t.status !== 'completed';
  if (tab === 'completed') return t.status === 'completed';
  if (t.status === 'completed') return false;
  if (tab === 'review') return !!t._review;
  if (t._review) return false;
  if (tab === 'critical' && t.roi === 'critical') return true;
  return (sections ? sectionOf(t, sections) : t.status) === tab;
};
const loadCache = (team) => {
  try { const c = JSON.parse(localStorage.getItem(CACHE)); return c && c.team === team ? c : null; } catch { return null; }
};

// One line under a task title: page · priority · date
function TaskMeta({ t }) {
  const page = pageLabel(t.page);
  return (
    <span className="db-meta">
      {page && <span className="truncate">{page}</span>}
      {page && <span className="db-dot">·</span>}
      <span className={`prio prio-${t.roi}`}>{cap(t.roi || 'medium')}</span>
      <span className="db-dot">·</span>
      <span>{shortDate(t.date_received || t.created_at)}</span>
    </span>
  );
}

// A task's files, newest shape first: `attachments`, else the legacy `png_url`.
const taskFiles = (t) => (t.attachments?.length ? t.attachments : t.png_url ? [{ url: t.png_url, name: 'screenshot.png', kind: 'image' }] : []);
const isImage = (f) => f.kind === 'image' || /\.(png|jpe?g|gif|webp|avif|svg)(\?|$)/i.test(f.url || '');

// Shared lightbox state for every thumbnail on the dashboard.
const LightboxCtx = React.createContext(() => {});

/** Small image strip for a task row; click opens the lightbox. */
function Thumbs({ t, max = 3, fallback = null }) {
  const view = React.useContext(LightboxCtx);
  const own = taskFiles(t).filter(isImage).map(f => f.url).filter(Boolean);
  const imgs = own.length ? own : (fallback ? [fallback] : []);
  if (!imgs.length) return null;
  return (
    <span className="db-thumbs">
      {imgs.slice(0, max).map((u, i) => (
        <button key={u} type="button" className="db-thumb" onClick={(e) => { e.stopPropagation(); view(imgs, i); }} aria-label="View image">
          <img src={u} alt="" loading="lazy" />
          {i === max - 1 && imgs.length > max && <span className="db-thumb-more">+{imgs.length - max}</span>}
        </button>
      ))}
    </span>
  );
}

// A click on blank space in a focus card opens the task; clicks on things
// that already do something (buttons, links, fields, pickers, menus, drag
// handles) or that end a text selection are left alone.
const INTERACTIVE = 'button, a, input, textarea, select, label, summary, [role="button"], [role="menuitem"], [role="option"], [contenteditable="true"], .grip, .menu, .dp-menu';
function openOnBlank(e, t) {
  if (e.defaultPrevented || e.button !== 0) return;
  if (!e.currentTarget.contains(e.target)) return; // came through a portal (menus, pickers)
  if (e.target.closest(INTERACTIVE)) return;
  if (String(window.getSelection?.() || '').trim()) return;
  openTask(t);
}

/**
 * The ghost card under the Focus tab's cards: click it, find a task in this
 * project, and it joins your Up next.
 */
// A task's section (status) as a small coloured tag.
function SectionTag({ t }) {
  const s = statusInfo(t);
  return (
    <span className="db-fadd-sec" style={{ '--sec': s.color }}>
      <i aria-hidden="true" />{s.label}
    </span>
  );
}

function FocusAdd({ tasks, onAdd, flipRef }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const boxRef = useRef(null);
  const inputRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    inputRef.current?.focus();
    const onDown = (e) => { if (!boxRef.current?.contains(e.target)) { setOpen(false); setQ(''); } };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);
  const matches = useMemo(
    () => searchRank(tasks, q, t => [{ text: taskTitle(t), weight: 3 }, { text: t.page || '', weight: 1 }, { text: statusInfo(t).label, weight: 1 }]).slice(0, 8),
    [tasks, q],
  );
  if (!open) {
    return (
      <button ref={flipRef} type="button" className="db-fadd" onClick={() => setOpen(true)}>
        <Icon name="plus" size={16} />Add a task to your focus
      </button>
    );
  }
  const pick = (t) => { setOpen(false); setQ(''); onAdd(t); };
  return (
    <div ref={(el) => { boxRef.current = el; flipRef?.(el); }} className="db-fadd is-open">
      <div className="db-fadd-search">
        <Icon name="search" size={15} />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Find a task in this project…"
          aria-label="Find a task to add to your focus"
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); setQ(''); }
            else if (e.key === 'Enter' && matches[0]) { e.preventDefault(); pick(matches[0]); }
          }}
        />
      </div>
      {matches.length ? (
        <div className="db-fadd-list" role="listbox">
          {matches.map((t, i) => (
            <button key={t.id} type="button" role="option" aria-selected={i === 0 && !!q} className={`db-fadd-item ${i === 0 && q ? 'is-first' : ''}`} onClick={() => pick(t)}>
              <span className="truncate">{taskTitle(t)}</span>
              {t.page && <span className="db-fadd-page truncate">{t.page}</span>}
              <SectionTag t={t} />
            </button>
          ))}
        </div>
      ) : (
        <div className="db-fadd-none">{tasks.length ? 'No tasks match.' : 'Every open task here is already in your focus.'}</div>
      )}
    </div>
  );
}

function FocusRow({ t, index, actions, drag, img }) {
  return (
    <div
      {...(drag?.attrs || {})}
      data-task-id={t.id}
      className={`db-frow ${drag?.className || ''}`}
      onContextMenu={(e) => openTaskMenu(e, t)}
      onClick={(e) => openOnBlank(e, t)}
    >
      {drag && <span className="grip db-grip" aria-hidden="true"><Icon name="grip" size={14} stroke={2.4} /></span>}
      {index != null && <span className="db-fnum mono">{index}</span>}
      <button type="button" className="db-fmain" onClick={() => openTask(t)}>
        <span className="db-ftitle">{taskTitle(t)}</span>
        <TaskMeta t={t} />
      </button>
      <Thumbs t={t} fallback={img} />
      <div className="db-factions">{actions}</div>
    </div>
  );
}

/**
 * The task in focus's picture, beside its title: the same one its card
 * shows (its own image, else the newest picture from its comments). Click
 * for the lightbox, with all of the task's pictures.
 */
function FocusCover({ t, src }) {
  const view = React.useContext(LightboxCtx);
  const own = taskFiles(t).filter(isImage).map(f => f.url).filter(Boolean);
  const all = own.includes(src) ? own : [src, ...own];
  return (
    <button type="button" className="db-cover" onClick={(e) => { e.stopPropagation(); view(all, all.indexOf(src)); }} aria-label="View image">
      <CardImage src={src} eager className="db-cover-img" />
      {all.length > 1 && <span className="db-cover-count mono"><Icon name="image" size={12} />{all.length}</span>}
    </button>
  );
}

/**
 * Everything you need to work on the task in focus without opening it:
 * where, who owns it, the problem itself, the checklist (tick it off right
 * here), and any screenshots.
 */
function FocusDetail({ t, users, onPatch }) {
  const { user } = useAuth();
  const [renaming, setRenaming] = useState(null); // subtask id being renamed
  const [expanded, setExpanded] = useState(false);
  const problemRef = useRef(null);
  const subsRef = useRef(null);
  const problem = useMemo(() => htmlToText(taskBodyHtml(t)), [t]);
  const subtasks = useMemo(() => asSubtasks(t.subtasks), [t.subtasks]);
  const { done, total, pct } = subtaskProgress(subtasks);
  const view = React.useContext(LightboxCtx);
  const files = taskFiles(t);
  const imgs = files.filter(isImage).map(f => f.url).filter(Boolean);
  const long = problem.length > 420 || problem.split('\n').length > 6;
  const due = t.due_date ? new Date(`${t.due_date}T23:59:59`) : null;

  // Every subtask change shows at once and is put back if the save fails.
  const saveSubs = async (next) => {
    onPatch({ subtasks: next });
    const { error } = await supabase.from('tasks').update({ subtasks: next, updated_at: new Date().toISOString() }).eq('id', t.id);
    if (error) { toast(error.message, { icon: 'alert' }); onPatch({ subtasks }); return; }
    tasksChanged();
  };
  const toggleNow = (id) => saveSubs(sortSubtasks(subtasks.map(s => (s.id === id ? setSubtaskDone(s, !s.done) : s))));
  // Ticking one off plays it out first (finishSubtask), then saves from the
  // latest list, since other ticks may have landed meanwhile.
  const latestToggle = useRef(toggleNow);
  latestToggle.current = toggleNow;
  const toggle = (id, e) => {
    const s = subtasks.find(x => x.id === id);
    if (s && !s.done && !showDone && e) finishSubtask(e.currentTarget, () => latestToggle.current(id));
    else toggleNow(id);
  };
  const removeSub = (id) => saveSubs(subtasks.filter(s => s.id !== id));
  const subDrag = useSubtaskDrag(subtasks, saveSubs);
  // Ticked-off subtasks fold away under "N completed".
  const [showDone, setShowDone] = useState(false);
  const assignSub = (id, ids) => saveSubs(subtasks.map(s => (s.id === id ? setSubtaskAssignees(s, ids) : s)));
  const dueSub = (id, d) => saveSubs(subtasks.map(s => (s.id === id ? setSubtaskDue(s, d) : s)));
  // Type and press Enter: it's added under the open ones and the box stays
  // ready for the next.
  const [newSub, setNewSub] = useState('');
  // Who the next subtask goes to. Stays picked, so you can add a run for one person.
  // null = the task's people (the default); a list once you pick.
  const [newWho, setNewWho] = useState(null);
  const newPeople = newWho ?? assigneesOf(t);
  const newSubRef = useRef(null);
  const addSub = (e) => {
    e.preventDefault();
    const text = newSub.trim();
    if (!text) return;
    setNewSub('');
    saveSubs(sortSubtasks([...subtasks, makeSubtask(text, newPeople)]));
  };

  return (
    <div className="db-detail">
      <dl className="db-facts">
        {t.page && (
          <div className="db-fact">
            <dt>Page</dt>
            <dd>
              {isUrl(t.page)
                ? <a href={t.page} target="_blank" rel="noreferrer" className="db-link">{pageLabel(t.page)}<Icon name="external" size={12} /></a>
                : pageLabel(t.page)}
            </dd>
          </div>
        )}
        <div className="db-fact"><dt>Owner</dt><dd><OwnerSelect variant="inline" users={users} value={assigneesOf(t)} onChange={ids => setTaskAssignees(t, ids, onPatch)} placeholder="Set owner" className="db-assign" /></dd></div>
        <div className="db-fact"><dt>Priority</dt><dd className={`prio prio-${t.roi}`}>{cap(t.roi || 'medium')}</dd></div>
        {creatorName(t, users) && <div className="db-fact"><dt>Created by</dt><dd>{creatorName(t, users)}</dd></div>}
        <div className="db-fact"><dt>Posted</dt><dd>{shortDate(t.date_received || t.created_at)}</dd></div>
        <div className="db-fact"><dt>Due</dt><dd className="db-due"><DatePicker variant="inline" range value={t.due_date} start={t.due_start} onChange={(d, s) => setTaskDue(t, d, s, onPatch)} /></dd></div>
      </dl>

      {problem && (
        <section className="db-block">
          <div className="eyebrow">Problem</div>
          <p ref={problemRef} className={`db-problem ${long && !expanded ? 'is-clamped' : ''}`}>{problem}</p>
          {long && (
            <button type="button" className="db-more" onClick={() => toggleFold(problemRef.current, expanded, setExpanded, { closed: withClass('is-clamped') })}>
              {expanded ? 'Show less' : 'Show more'}
            </button>
          )}
        </section>
      )}

      <section className="db-block">
        <div className="db-sub-top">
          <span className="eyebrow">Subtasks</span>
          {total > 0 && (
            <>
              <span className="db-sub-track"><span className="db-sub-fill" style={{ width: `${pct}%` }} /></span>
              <span key={done} className="mono db-sub-count bump">{done}/{total}</span>
            </>
          )}
        </div>
        <ul ref={subsRef} className="db-subs">
          {subtasks.filter(s => !s.done || showDone).map(s => (
            <li
              key={s.id} {...subDrag.row(s)} className={`db-subrow ${s.done ? 'is-done' : ''} ${s.due_date ? 'has-due' : ''} ${subDrag.row(s).className}`}
              onContextMenu={(e) => subtaskMenu(e, s, { list: subtasks, save: saveSubs, uid: user?.id, onRename: () => setRenaming(s.id) })}
            >
              <span className="grip sub-grip db-sub-grip" {...subDrag.grip(s)}><Icon name="grip" size={14} stroke={2.4} /></span>
              {renaming === s.id ? (
                <span className="sub-rename-row">
                  <input type="checkbox" className="check" checked={s.done} onChange={(e) => toggle(s.id, e)} />
                  <SubtaskRename text={s.text} onSave={(text) => saveSubs(subtasks.map(x => (x.id === s.id ? { ...x, text } : x)))} onDone={() => setRenaming(null)} />
                </span>
              ) : (
                <label>
                  <input type="checkbox" className="check" checked={s.done} onChange={(e) => toggle(s.id, e)} />
                  <span>{s.text}</span>
                </label>
              )}
              <span className="db-sub-who"><DatePicker variant="badge" compact value={s.due_date || null} completed={s.done} onChange={d => dueSub(s.id, d)} /><AssigneeSelect multi variant="avatar" users={users} value={s.assignee_ids} onChange={ids => assignSub(s.id, ids)} /></span>
              <button type="button" className="db-sub-x" onClick={() => removeSub(s.id)} aria-label={`Remove “${s.text}”`} title="Remove">
                <Icon name="x" size={12} />
              </button>
            </li>
          ))}
        </ul>
        <DoneSubsToggle count={done} open={showDone} onToggle={() => toggleFold(subsRef.current, showDone, setShowDone, { closed: hiding('.is-done'), rows: '.is-done' })} />
        <form className={`db-sub-add sub-add ${newSub ? 'has-text' : ''}`} onSubmit={addSub}>
          <Icon name="plus" size={15} />
          <input
            ref={newSubRef}
            className="db-sub-input"
            value={newSub}
            onChange={e => setNewSub(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape' && newSub) { e.stopPropagation(); setNewSub(''); } }}
            placeholder="Add a subtask"
            aria-label="Add a subtask"
          />
          {newSub.trim() && <span className="db-sub-enter t-4">Enter ↵</span>}
          <AssigneeSelect multi variant="avatar" users={users} value={newPeople} onChange={(ids) => { setNewWho(ids); setTimeout(() => newSubRef.current?.focus(), 30); }} />
        </form>
      </section>

      {files.length > 0 && (
        <section className="db-block">
          <div className="eyebrow">Attachments <span className="count">{files.length}</span></div>
          <div className="db-files">
            {files.map((f, i) => (isImage(f)
              ? (
                <button key={f.url || i} type="button" className="db-file" title={f.name} onClick={() => view(imgs, imgs.indexOf(f.url))}>
                  <img src={f.url} alt={f.name || ''} loading="lazy" />
                </button>
              ) : (
                <a key={f.url || i} href={f.url} target="_blank" rel="noreferrer" className="db-file" title={f.name}>
                  <span className="db-file-doc"><Icon name="file" size={16} /><span className="truncate">{f.name || 'File'}</span></span>
                </a>
              )))}
          </div>
        </section>
      )}
    </div>
  );
}

// ── Instant updates (see pendingTasks in Dashboard) ──
const HOLD_MS = 15000;
const sameAs = (row, patch) => Object.keys(patch).every(k => (k === 'updated_at' ? true : k.startsWith('_') ? false
  : k === 'date_completed' ? !!row[k] === !!patch[k] : (row[k] ?? null) === (patch[k] ?? null)));
/** Fetched tasks with the changes still being saved laid over them. */
function overlayTasks(list, pending) {
  if (!pending.size) return list;
  const now = Date.now();
  return list.map(t => {
    const p = pending.get(t.id);
    if (!p) return t;
    if (p.until < now || sameAs(t, p.patch)) { pending.delete(t.id); return t; }
    return { ...t, ...p.patch };
  });
}
/** One focus change on a queue list. A new Now bumps the old one in its project. */
const NO_FIELDS = [];

function applyQueue(list, taskId, { change, projectId }, tasks) {
  if (change === null) return list.filter(q => q.task_id !== taskId);
  const proj = (id) => tasks.find(t => t.id === id)?.project_id ?? null;
  let out = list;
  if (change.now) {
    out = out.map(q => (q.now && q.task_id !== taskId && proj(q.task_id) === (projectId ?? null) ? { ...q, now: false, position: 0 } : q));
  }
  if (out.some(q => q.task_id === taskId)) return out.map(q => (q.task_id === taskId ? { ...q, now: !!change.now } : q));
  const row = { id: `tmp-${taskId}`, task_id: taskId, now: !!change.now, position: change.now ? 0 : 9999 };
  return change.now ? [row, ...out] : [...out, row];
}
function overlayQueue(list, pending, tasks) {
  if (!pending.size) return list;
  const now = Date.now();
  let out = list;
  pending.forEach((entry, taskId) => {
    const row = out.find(q => q.task_id === taskId);
    const settled = entry.change === null ? !row : !!row && !!row.now === !!entry.change.now;
    if (entry.until < now || settled) { pending.delete(taskId); return; }
    out = applyQueue(out, taskId, entry, tasks);
  });
  return out;
}

export default function Dashboard() {
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  // Full data from earlier this session (memory), else the saved snapshot.
  const fullKey = activeTeamId && `dash-full:${activeTeamId}:${user?.id}`;
  const full = peek(fullKey);
  const cached = full || loadCache(activeTeamId);
  // Two pages share this: Home (/dashboard: your focus and your tasks) and
  // a project (/projects/:projectId/:view, view = list | board | dashboard).
  const { projectId: routeProject, view: routeView } = useParams();
  const isProject = !!routeProject;
  const navigate = useNavigate();
  const isPhone = useIsPhone();
  const { pathname } = useLocation();
  const { projects } = useProjects();
  const project = projects.find(p => p.id === routeProject) || null;
  const { sections, canEdit: canEditSections } = useProjectSections(routeProject);
  const fields = useProjectFields(isProject ? routeProject : null);
  const secs = isProject ? sections : null;
  // A section can be a tab of its own (/projects/:id/s-<key>): a list of just it.
  const { first: firstTab } = useProjectTabs(routeProject);
  const tabSection = isSectionTab(routeView) ? sections.find(s => s.key === sectionKeyOf(routeView)) || null : null;
  const known = PROJECT_VIEWS.some(v => v.value === routeView) || !!tabSection;
  const pview = known ? routeView : 'home';
  const doneView = isProject && pview === 'completed';
  // Focus: just the tasks in your focus (your Now, then Up next), in that order.
  const focusView = isProject && pview === 'focus';
  const listView = !isProject || pview === 'list' || pview === 'home' || doneView || !!tabSection;
  // A project opens on your first tab (also for an old or unknown view).
  useEffect(() => {
    if (!isProject || known || !firstTab) return;
    // A section tab whose project hasn't loaded yet: wait for its sections.
    if (isSectionTab(routeView) && !project) return;
    navigate(`/projects/${routeProject}/${firstTab}`, { replace: true });
  }, [isProject, known, firstTab, routeView, project, routeProject, navigate]);
  const [params] = useSearchParams();
  const [tasks, setTasks] = useState(cached?.tasks || []);
  const [queue, setQueue] = useState(cached?.queue || []);
  const byFirstName = (list) => [...(list || [])].sort((a, b) => (a.first_name || '').localeCompare(b.first_name || ''));
  // People paint straight from the cached list; a fresh one loads on its own
  // (never waiting on the slower full task history).
  const [users, setUsers] = useState(() => byFirstName(cachedTeamMembers(activeTeamId)));
  useEffect(() => {
    let live = true;
    setUsers(byFirstName(cachedTeamMembers(activeTeamId)));
    fetchTeamMembers(activeTeamId).then(m => { if (live && m?.length) setUsers(byFirstName(m)); });
    return () => { live = false; };
  }, [activeTeamId]);
  const [loading, setLoading] = useState(!cached);
  const [fresh, setFresh] = useState(!!full); // full history loaded (the saved snapshot only holds this month)
  const [search, setSearch] = useState('');
  const [groupBy, setGroupBy] = useState(() => localStorage.getItem('tf-dash-group') || 'status');
  const [tab, setTab] = useState('active');
  const [roi, setRoi] = useState('all');
  const [assignee, setAssignee] = useState('all');
  // Remembered, so "My order" (what dragging tasks sets) stays put.
  const [sort, setSortState] = useState(() => localStorage.getItem('tf-dash-sort') || 'date_desc');
  const setSort = (v) => { setSortState(v); try { localStorage.setItem('tf-dash-sort', v); } catch { /* blocked */ } };
  const bulk = useBulkSelect();
  const [view, setView] = useViewMode('dashboard');
  const filterMenu = useMenu();
  const sortMenu = useMenu();

  const groupMenu = useMenu();
  const tableRef = useRef(null);
  const myName = fullName(profile);
  const [gallery, setGallery] = useState(null); // { images, index }
  const viewImages = React.useCallback((images, index = 0) => setGallery({ images, index: Math.max(0, index) }), []);

  // Changes made here show at once and stay put until the server agrees: a
  // reload that lands mid-save (the old state) doesn't move them back.
  const pendingTasks = useRef(new Map()); // task id → { patch, until }
  const pendingQueue = useRef(new Map()); // task id → { change, projectId, until }
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;

  const { run: fetchData, refresh } = useRefresh(async (isStale) => {
    if (!activeTeamId) { setTasks([]); setQueue([]); setLoading(false); return; }
    const [{ data: all }, { data: q }] = await Promise.all([
      supabase.from('tasks').select('*').eq('team_id', activeTeamId).order('date_received', { ascending: false }),
      fetchMyFocus(activeTeamId, user?.id).then(data => ({ data })),
    ]);
    if (isStale()) return;
    setTasks(overlayTasks(all || [], pendingTasks.current));
    setQueue(overlayQueue(q || [], pendingQueue.current, all || []));
    setLoading(false);
    setFresh(true);
    keep(fullKey, { tasks: all || [], queue: q || [] }, { persist: false });
    try {
      // Only the active tasks + this month's completions — enough to paint instantly next time.
      const keep = (all || []).filter(t => t.status !== 'completed' || (t.date_completed && isSameMonth(new Date(t.date_completed), new Date())));
      localStorage.setItem(CACHE, JSON.stringify({ team: activeTeamId, tasks: keep.slice(0, 400), queue: q || [] }));
    } catch { /* quota */ }
  });

  useEffect(() => {
    fetchData();
    // Someone else changed a task: reload all of them, but only for this
    // team's changes (it used to react to every team's), a burst of changes
    // makes one reload, and none happen while Kordelo is in the background.
    // You get one when you come back instead.
    let missed = false;
    let soon = 0;
    const onRemote = () => {
      if (isIdle()) { missed = true; return; }
      clearTimeout(soon);
      soon = setTimeout(refresh, 1500);
    };
    const offIdle = onIdleChange((idle) => { if (!idle && missed) { missed = false; refresh(); } });
    const teamFilter = activeTeamId ? `team_id=eq.${activeTeamId}` : undefined;
    const channel = supabase.channel(`dashboard-${Math.random().toString(36).slice(2, 7)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'queue', filter: teamFilter }, onRemote)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: teamFilter }, onRemote)
      // Supabase can't filter deletes by team, so listen for those separately (rare, and tiny).
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'tasks' }, onRemote)
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'queue' }, onRemote)
      .subscribe();
    window.addEventListener(TASKS_CHANGED, refresh);
    window.addEventListener(QUEUE_CHANGED, refresh);
    // Quick edits (a due date from a card) show before the reload lands.
    const onPatched = (e) => {
      const { id, patch } = e.detail || {};
      if (!id) return;
      const was = pendingTasks.current.get(id);
      pendingTasks.current.set(id, { patch: { ...(was?.patch || {}), ...patch }, until: Date.now() + HOLD_MS });
      setTasks(list => list.map(x => (x.id === id ? { ...x, ...patch } : x)));
    };
    const onQueue = (e) => {
      const { taskId, change, projectId } = e.detail || {};
      if (!taskId) return;
      const entry = { change, projectId, until: Date.now() + HOLD_MS };
      pendingQueue.current.set(taskId, entry);
      setQueue(list => applyQueue(list, taskId, entry, tasksRef.current));
    };
    window.addEventListener(TASK_PATCHED, onPatched);
    window.addEventListener(QUEUE_PATCHED, onQueue);
    return () => {
      window.removeEventListener(TASK_PATCHED, onPatched);
      window.removeEventListener(QUEUE_PATCHED, onQueue);
      clearTimeout(soon);
      offIdle();
      supabase.removeChannel(channel);
      window.removeEventListener(TASKS_CHANGED, refresh);
      window.removeEventListener(QUEUE_CHANGED, refresh);
    };
  }, [activeTeamId, user?.id, fetchData, refresh]);

  // Old links (/dashboard?project=…) open the project.
  useEffect(() => {
    const p = params.get('project');
    if (p) navigate(`/projects/${p}/list`, { replace: true });
  }, [params, navigate]);

  // The project you're in is where new tasks go, and which view you used last.
  useEffect(() => {
    if (routeProject && routeProject !== 'all') setCurrentProject(activeTeamId, routeProject);
  }, [routeProject, activeTeamId]);

  // A task sent for review lives on Ready for review until it's sent back
  // (Needs work brings it back here) or goes live.
  const { posts: reviewPosts } = useReviewPosts(activeTeamId);
  const inReview = useMemo(() => new Set(reviewPosts
    .filter(p => p.task_id && (p.status === 'pending' || p.status === 'approved'))
    .map(p => p.task_id)), [reviewPosts]);
  // (_inReview: just sent, before the review list catches up.)
  // status 'review': marked in review without a post (e.g. from Asana).
  const notInReview = React.useCallback((t) => t.status === 'completed' || (!t._inReview && !inReview.has(t.id) && t.status !== 'review'), [inReview]);
  const shownTasks = useMemo(() => tasks.filter(notInReview), [tasks, notInReview]);

  // A project shows its tasks. Home shows yours: assigned to you, or
  // completed with your name on it.
  // Stats (done today, the month, the Dashboard tab) count everything, in
  // review or not; the lists and board leave in-review tasks out.
  // Tasks waiting on a review are marked _review: they show in the locked
  // Review section (lists, board, stats), and not in your focus.
  const statTasks = useMemo(() => {
    const mine = isProject
      ? (routeProject === 'all' ? tasks : tasks.filter(t => t.project_id === routeProject))
      : (() => {
        const me = (myName || '').toLowerCase();
        return tasks.filter(t => isAssignedTo(t, user?.id)
          || (t.status === 'completed' && me && (t.completed_by || '').toLowerCase().split(',').map(x => x.trim()).includes(me)));
      })();
    // _reviewManual: in Review by its status alone, so it can be moved out like any task.
    return mine.map(t => (notInReview(t) ? t : { ...t, _review: true, _reviewManual: !t._inReview && !inReview.has(t.id) }));
  }, [tasks, isProject, routeProject, user?.id, myName, notInReview]);
  const projTasks = statTasks;
  // The month's chart: finished tasks and ticked subtasks alike.
  const month = new Date();
  const finished = useMemo(() => completions(statTasks), [statTasks]);
  const monthDone = finished.filter(c => c.date_completed && isSameMonth(new Date(c.date_completed), month));
  const active = useMemo(() => projTasks.filter(t => t.status !== 'completed'), [projTasks]);
  const completed = useMemo(() => projTasks.filter(t => t.status === 'completed'), [projTasks]);
  const byId = useMemo(() => new Map(shownTasks.map(t => [t.id, t])), [shownTasks]);
  // Your focus is yours, and per project: this project's Now and Up next.
  const inThisProject = React.useCallback((t) => !isProject || routeProject === 'all' || t.project_id === routeProject, [isProject, routeProject]);
  const inProgress = useMemo(() => queue.filter(q => q.now).map(q => byId.get(q.task_id))
    .filter(t => t && t.status !== 'completed' && inThisProject(t)), [queue, byId, inThisProject]);
  const upNext = useMemo(() => queue.filter(q => !q.now)
    .map(q => ({ q, t: byId.get(q.task_id) }))
    .filter(x => x.t && x.t.status !== 'completed' && inThisProject(x.t)), [queue, byId, inThisProject]);
  // The pictures their cards show, for tasks in your focus with none of their own.
  const focusTasks = useMemo(() => [...inProgress, ...upNext.map(x => x.t)], [inProgress, upNext]);
  const focusImages = useCommentImages(focusTasks);
  // ── Focus tab: one list of every task in your focus here, in your order
  // (your Now is in it too, marked), as cards in two columns. Drag to
  // reorder: while you drag, the card you hold is a grey slot where it
  // would land and the others slide aside (useFlipRows).
  const flip = useFlipRows();
  const [fdrag, setFdrag] = useState(null); // { id, index }
  const fdragRef = useRef(null);
  fdragRef.current = fdrag;
  const focusItems = useMemo(() => {
    let list = queue
      .map(q => ({ q, t: byId.get(q.task_id) }))
      .filter(x => x.t && x.t.status !== 'completed' && inThisProject(x.t))
      .sort((a, b) => (a.q.position ?? 0) - (b.q.position ?? 0) || (b.q.now ? 1 : 0) - (a.q.now ? 1 : 0));
    const item = fdrag && list.find(x => x.t.id === fdrag.id);
    if (item) {
      list = list.filter(x => x !== item);
      list.splice(Math.min(fdrag.index, list.length), 0, item);
    }
    return list;
  }, [queue, byId, inThisProject, fdrag]);
  const focusable = useMemo(() => {
    const inFocus = new Set(queue.map(q => q.task_id));
    return projTasks.filter(t => t.status !== 'completed' && !inFocus.has(t.id));
  }, [queue, projTasks]);


  // ── Focus actions ──
  const start = async (t) => {
    queuePatched(t.id, { now: true }, t.project_id ?? null);
    const { error } = await startTask({ taskId: t.id, teamId: activeTeamId, userId: user?.id });
    if (error) { pendingTasks.current.delete(t.id); pendingQueue.current.delete(t.id); toast(error.message, { icon: 'alert' }); refresh(); return; }
    toast('Started — it’s your Now');
    tasksChanged();
  };
  const finish = async (t) => {
    celebrate('task', t.id);
    await leaveDone(t.id);
    taskPatched(t.id, { status: 'completed', date_completed: new Date().toISOString() });
    queuePatched(t.id, null);
    await completeTask({ task: t, completedBy: [myName || 'Someone'], userId: user?.id, teamId: activeTeamId, wasQueued: true });
    toast('Nice — task completed');
  };
  const pause = async (t) => {
    queuePatched(t.id, null);
    await pauseTask({ taskId: t.id, userId: user?.id });
    tasksChanged();
  };
  const addFocus = async (t) => {
    flip.capture();
    queuePatched(t.id, { now: false }, t.project_id ?? null);
    const { error } = await addToFocus({ taskIds: [t.id], teamId: activeTeamId, userId: user?.id });
    if (error) { pendingQueue.current.delete(t.id); toast(error.message, { icon: 'alert' }); refresh(); return; }
    queueChanged();
  };
  const dequeue = async (q) => {
    queuePatched(q.task_id, null);
    await removeFromFocus({ taskIds: [q.task_id], userId: user?.id });
  };

  // The latest list, for a drag that started a few renders ago.
  const focusRef = useRef(focusItems);
  focusRef.current = focusItems;
  const fMoveTo = (index) => {
    const d = fdragRef.current;
    if (!d || d.index === index) return;
    flip.capture();
    const next = { ...d, index };
    fdragRef.current = next;
    setFdrag(next);
  };
  // The pointer is at x, y: over a card, land before or after it; over the
  // empty part of the grid, at the end.
  const fOverAt = (x, y) => {
    const d = fdragRef.current;
    if (!d) return;
    const hits = document.elementsFromPoint(x, y);
    const card = hits.map(n => n.closest?.('.db-focus-tab [data-focus-id]')).find(Boolean);
    if (card) {
      const id = card.getAttribute('data-focus-id');
      if (id === String(d.id)) return;
      const list = focusRef.current.filter(it => it.t.id !== d.id);
      const i = list.findIndex(it => String(it.t.id) === id);
      if (i < 0) return;
      const r = card.getBoundingClientRect();
      const g = card.parentElement.getBoundingClientRect();
      // Side by side in two columns: left or right half. One column: top or bottom.
      const after = r.width < g.width * 0.7 ? x > r.left + r.width / 2 : y > r.top + r.height / 2;
      fMoveTo(i + (after ? 1 : 0));
      return;
    }
    if (hits[0]?.classList?.contains('db-fgrid')) fMoveTo(focusRef.current.length - 1);
  };
  // Press the grip and move (lib/sortable's pointerDrag); let go to drop.
  const fStart = (e, t) => {
    const el = e.currentTarget.closest('.db-now-item');
    let frame = 0;
    pointerDrag(e, {
      el,
      resolve: () => document.querySelector(`.db-focus-tab [data-focus-id="${CSS.escape(String(t.id))}"]`),
      onStart: () => {
        const d = { id: t.id, index: focusRef.current.findIndex(x => x.t.id === t.id) };
        fdragRef.current = d;
        setFdrag(d);
      },
      onMove: (x, y) => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => fOverAt(x, y)); },
      onEnd: (x, y, cancel) => {
        cancelAnimationFrame(frame);
        if (cancel) { flip.capture(); fdragRef.current = null; setFdrag(null); return; }
        fOverAt(x, y);
        fDrop();
      },
    });
  };
  const fDrop = async () => {
    const d = fdragRef.current;
    if (!d) return;
    // The order with the card where it was let go (the list may not have
    // re-rendered with the very last spot yet).
    const others = focusRef.current.filter(x => x.t.id !== d.id);
    const mine = focusRef.current.find(x => x.t.id === d.id);
    if (mine) others.splice(Math.min(d.index, others.length), 0, mine);
    const rows = others.map(x => x.q);
    flip.capture();
    fdragRef.current = null;
    setFdrag(null);
    const pos = new Map(rows.map((r, i) => [r.id, i + 1]));
    setQueue(list => list.map(r => (pos.has(r.id) ? { ...r, position: pos.get(r.id) } : r)));
    await reorderFocus(rows.map(r => r.id).filter(id => !String(id).startsWith('tmp-')));
  };

  // One focus card: picture, title, actions, and the task's details with all
  // its subtasks. Your Now gets Pause / Review / Done; an Up next one (q) gets
  // Remove / Start. On the Focus tab (section set) it has a grip to drag it,
  // and Remove / Pause play it out before it goes.
  const focusCard = (t, q, section) => {
    const cover = taskImageOf(t, focusImages);
    const ghost = section && fdrag?.id === t.id;
    const leaveThen = async (fn) => { await leaveDone(t.id); fn(); };
    return (
      <div
        key={t.id}
        ref={section ? flip.rowRef(t.id) : undefined}
        data-task-id={t.id}
        data-focus-id={section ? t.id : undefined}
        className={`db-now-item ${cover ? 'has-cover' : ''} ${q ? 'is-next' : ''} ${ghost ? 'is-sort-ghost' : ''}`}
        onContextMenu={(e) => openTaskMenu(e, t)}
        onClick={(e) => openOnBlank(e, t)}
      >
        {cover && <FocusCover t={t} src={cover} />}
        <button type="button" className="db-headline db-headline-btn" onClick={() => openTask(t)}>{taskTitle(t)}</button>
        <div className="db-now-foot">
          {section ? (
            <span className="db-fgrip-wrap">
              <span className="grip db-fgrip" data-drag-handle="" onPointerDown={(e) => fStart(e, t)} onDragStart={noNativeDrag} title="Drag to move" aria-label="Drag to move">
                <Icon name="grip" size={14} stroke={2.4} />
              </span>
              {!q && <span className="db-fnow"><i aria-hidden="true" />Now</span>}
            </span>
          ) : <span className="db-now-hint t-3">Right-click for more</span>}
          <div className="db-now-actions">
            {q ? (
              <>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => leaveThen(() => dequeue(q))} title="Remove from my focus">Remove</button>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => { flip.capture(); start(t); }}><Icon name="play" size={13} />Start</button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => (section ? leaveThen(() => pause(t)) : pause(t))}>Pause</button>
                <button type="button" className="btn btn-sm" onClick={() => sendForReview(t)} title="Send it for review (R in its menu)">
                  <Icon name="eye" size={13} />Ready for review
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => finish(t)}>
                  <Icon name="check" size={13} stroke={2.4} />Done
                </button>
              </>
            )}
          </div>
        </div>
        <FocusDetail t={t} users={users} onPatch={(patch) => taskPatched(t.id, patch)} />
      </div>
    );
  };

  // Drag to reorder "Up next".
  const reorder = async (fromId, toId, after) => {
    const ids = upNext.map(x => x.q.id);
    const from = ids.indexOf(fromId);
    if (from < 0) return;
    ids.splice(from, 1);
    let to = ids.indexOf(toId);
    if (to < 0) return;
    if (after) to += 1;
    ids.splice(to, 0, fromId);
    const pos = new Map(ids.map((id, i) => [id, i + 1]));
    setQueue(list => [...list].map(q => (pos.has(q.id) ? { ...q, position: pos.get(q.id) } : q)).sort((a, b) => a.position - b.position));
    await reorderFocus(ids.filter(id => !String(id).startsWith('tmp-')));
  };
  const upSort = useSortable({ ids: upNext.map(x => x.q.id), axis: 'y', onMove: (from, to, after) => reorder(from, to, after) });
  const dragProps = (q) => ({
    className: upSort.ghost(q.id),
    attrs: { ...upSort.item(q.id), ...upSort.handle(q.id) },
  });

  // ── All tasks: tabs, search, filters, sort, bulk select ──
  const counts = useMemo(() => {
    const c = {};
    const tabs = secs ? [{ value: 'active' }, { value: 'completed' }, { value: 'review' }, ...secs.map(s => ({ value: s.key }))] : TABS;
    tabs.forEach(x => { c[x.value] = projTasks.filter(t => matchTab(t, x.value, secs)).length; });
    return c;
  }, [projTasks, secs]);

  // In a project the tabs are its sections, and finished tasks live in the
  // Completed tab, not here.
  const listTabs = secs ? [{ value: 'active', label: 'Active' }, ...secs.map(s => ({ value: s.key, label: s.label })), { value: 'review', label: 'Review' }] : TABS;
  const listTab = tabSection ? tabSection.key : (listTabs.some(x => x.value === tab) ? tab : 'active');

  // Your drag order (lib/taskOrder): per project, or 'mine' for your own list.
  const taskOrders = useTaskOrder(user?.id);
  const orderPlace = isProject ? routeProject : 'mine';
  // ?day=YYYY-MM-DD (from a chart bar): just what was finished that day.
  const doneDay = doneView ? params.get('day') : null;
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = projTasks.filter(t => matchTab(t, doneView ? 'completed' : listTab, secs)
      && (!doneDay || (t.date_completed && format(new Date(t.date_completed), 'yyyy-MM-dd') === doneDay))
      && (roi === 'all' || t.roi === roi)
      && (assignee === 'all' || (assignee === 'none' ? !assigneesOf(t).length : assigneesOf(t).includes(assignee)))
      && (!q || [taskTitle(t), t.page, t.noticed_by, t.feedback, t.completed_by, ...fields.map(f => fieldText(f, fieldValue(t, f), users))].some(v => (v || '').toLowerCase().includes(q))));
    const when = (t) => new Date((doneView ? t.date_completed : null) || t.date_received || 0);
    const sorted = [...list].sort((x, y) => {
      if (sort === 'date_asc') return when(x) - when(y);
      if (sort === 'roi') return (ROI_RANK[x.roi] ?? 4) - (ROI_RANK[y.roi] ?? 4);
      if (sort === 'due') return (x.due_date || '9999').localeCompare(y.due_date || '9999');
      return when(y) - when(x);
    });
    return sort === 'manual' ? inTaskOrder(sorted, taskOrders[orderPlace]) : sorted;
  }, [projTasks, listTab, roi, assignee, search, sort, doneView, doneDay, taskOrders, orderPlace, fields, users]);

  // The Completed tab can hold thousands: draw a page at a time, and the next
  // page as you near the bottom (or with "Show more").
  const DONE_PAGE = 50;
  const [doneLimit, setDoneLimit] = useState(DONE_PAGE);
  useEffect(() => { setDoneLimit(DONE_PAGE); }, [routeProject, roi, assignee, search, sort]);
  const paged = doneView ? shown.slice(0, doneLimit) : shown;
  const moreLeft = doneView ? Math.max(0, shown.length - doneLimit) : 0;
  const moreRef = useRef(null);
  // Card pictures are full-size screenshots: start fetching the ones on
  // this page as soon as it opens (in List too), so Cards shows them at once.
  useEffect(() => {
    if (!listView) return;
    warmImages(paged.slice(0, 40).map(t => t.png_url));
  }, [listView, paged]);
  // Anywhere in a project, the newest finished ones too, once things settle,
  // so the Completed tab's cards are ready before you open it.
  useEffect(() => {
    if (!isProject) return undefined;
    const t = setTimeout(() => {
      const done = projTasks.filter(x => x.status === 'completed' && x.png_url)
        .sort((a, b) => new Date(b.date_completed || 0) - new Date(a.date_completed || 0));
      warmImages(done.slice(0, 16).map(x => x.png_url));
    }, 1500);
    return () => clearTimeout(t);
  }, [isProject, projTasks]);
  useEffect(() => {
    const el = moreRef.current;
    if (!el || !moreLeft || !window.IntersectionObserver) return undefined;
    const io = new IntersectionObserver((es) => { if (es.some(x => x.isIntersecting)) setDoneLimit(l => l + DONE_PAGE); }, { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [moreLeft, doneLimit]);

  const filterCount = (roi !== 'all') + (assignee !== 'all');
  const allShownSelected = shown.length > 0 && shown.every(t => bulk.selectedIds.has(t.id));

  const setGroup = (g) => { setGroupBy(g); try { localStorage.setItem('tf-dash-group', g); } catch { /* ignore */ } };

  const hasFocus = inProgress.length > 0 || upNext.length > 0;

  // A phone: Home, My tasks, and a project as a board (components/Phone.js).
  if (isPhone && !isProject) {
    return pathname.startsWith('/my-tasks')
      ? <PhoneMyTasks tasks={projTasks} users={users} loading={loading && !tasks.length} onPatch={taskPatched} />
      : <PhoneHome tasks={projTasks} loading={loading && !tasks.length} />;
  }
  if (isPhone && routeProject !== 'all') {
    return <ProjectBoard tasks={projTasks} users={users} loading={loading && !tasks.length} onPatch={taskPatched} projectId={routeProject} />;
  }

  return (
    <LightboxCtx.Provider value={viewImages}>
    <div className="db">
      {gallery && (
        <Lightbox
          images={gallery.images}
          index={gallery.index}
          onIndex={(i) => setGallery(g => ({ ...g, index: i }))}
          onClose={() => setGallery(null)}
        />
      )}
      {isProject && (
        <ProjectHeader
          project={project}
          projectId={routeProject}
          view={pview}
          openCount={active.length}
          doneCount={completed.length}
        />
      )}

      <div key={isProject ? pview : 'mine'} className={isProject ? 'ph-view' : undefined}>
      {isProject && pview === 'gallery' && (
        <ProjectGallery tasks={projTasks} users={users} loading={loading && !tasks.length} onPatch={taskPatched} projectId={routeProject} />
      )}
      {isProject && pview === 'calendar' && (
        <ProjectCalendar tasks={projTasks} users={users} loading={loading && !tasks.length} projectId={routeProject} />
      )}
      {isProject && pview === 'board' && (
        <ProjectBoard tasks={projTasks} users={users} loading={loading && !tasks.length} onPatch={taskPatched} projectId={routeProject} />
      )}

      {isProject && pview === 'review' && <Review projectId={routeProject} />}

      {isProject && pview === 'dashboard' && (
        <ProjectStats tasks={statTasks} users={users} ready={fresh} color={project?.color} sections={sections} onEditSections={() => openSections(routeProject)} canEditSections={canEditSections} />
      )}

      {isProject && pview === 'home' && project && fresh && !loading && !projTasks.length && canEditSections && (
        <section className="db-import anim-rise">
          <div>
            <h2 className="section-title">Starting from Asana?</h2>
            <p className="t-3">Bring a project over with its sections, tasks, subtasks, notes and owners. Its sections replace this project’s.</p>
          </div>
          <button type="button" className="btn" onClick={() => openAsanaImport({ projectId: project.id })}>
            <Icon name="upload" size={14} />Import from Asana
          </button>
        </section>
      )}

      {focusView && (
      <section className="db-focus db-focus-tab anim-rise">
        {!focusTasks.length && !fdrag ? (
          <div className="card db-empty">
            <h3>Nothing in focus here</h3>
            <p>Add tasks below, or right-click any task and choose Add to my focus. You can have as many as you like, and your focus is only yours.</p>
          </div>
        ) : (
          <div className="db-now db-fgrid">
            {focusItems.map(({ q, t }) => focusCard(t, q.now ? null : q, 'focus'))}
          </div>
        )}
        <FocusAdd tasks={focusable} onAdd={addFocus} flipRef={flip.rowRef('__add')} />
      </section>
      )}

      {(!isProject || pview === 'home') && (
      <div className="db-top">
        <section className="db-focus anim-rise">
          <div className="eyebrow">My focus</div>
          {!hasFocus ? (
            <>
              <h1 className="db-headline">Nothing in focus yet.</h1>
              <p className="db-lede">Start a task or add one to your focus and it shows up here. Your focus is only yours.</p>
            </>
          ) : (
            <>
              {inProgress.length > 0 ? (
                <div className="db-now stagger">
                  {inProgress.map(t => focusCard(t))}
                </div>
              ) : (
                <>
                  <h1 className="db-headline">Ready for the next one.</h1>
                  <p className="db-lede">Start whatever’s at the top of your Up next.</p>
                </>
              )}
              {upNext.length > 0 && (
                <>
                  <div className="db-sub-head"><span className="eyebrow">Up next</span><span className="count">{upNext.length}</span></div>
                  <div className="db-flist stagger">
                    {upNext.map(({ q, t }, i) => (
                      <FocusRow
                        key={q.id} t={t} index={i + 1} drag={dragProps(q)} img={taskImageOf(t, focusImages)}
                        actions={<>
                          <button type="button" className="btn btn-ghost btn-sm btn-icon db-x" onClick={() => dequeue(q)} title="Remove from my focus" aria-label="Remove from my focus">
                            <Icon name="x" size={13} />
                          </button>
                          <button type="button" className="btn" onClick={() => start(t)}>Start</button>
                        </>}
                      />
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </section>

        {/* The bars and three simple tiles; the full stats are on the Dashboard tab. */}
        <section className="db-month anim-rise" style={{ animationDelay: '60ms' }}>
          <div className="db-month-box">
            <div className="eyebrow">{isProject ? 'Completed' : 'You completed'} in {format(month, 'MMMM')}</div>
            <div className="db-month-row">
              <span key={monthDone.length} className="db-big num">{monthDone.length}</span>
            </div>
            <MonthChart completed={monthDone} month={month} color={profile?.color} />
          </div>
          <MonthStats finished={finished} monthDone={monthDone} />
        </section>
      </div>
      )}

      {listView && (
      <section className="db-all" ref={tableRef}>
        <div className="db-all-head">
          <h2 className="section-title">
            {doneView ? 'Completed' : tabSection ? tabSection.label : isProject ? 'Tasks' : 'My tasks'}
            <span className="db-all-sub t-3">{tabSection ? `${counts[tabSection.key] || 0} task${counts[tabSection.key] === 1 ? '' : 's'}` : doneView ? (doneDay ? `${shown.length} finished that day` : `${counts.completed} task${counts.completed === 1 ? '' : 's'}, newest first`) : isProject ? `${counts.active} active` : `${counts.active} active · ${counts.completed} completed`}</span>
          </h2>
        </div>

        <div className="db-toolbar">
          {doneView ? (doneDay ? (
            <button
              type="button" className="chip-toggle is-on db-day-chip anim-pop"
              onClick={() => navigate(`/projects/${routeProject}/completed`, { replace: true })}
              title="Show every completed task"
            >
              Completed {format(new Date(`${doneDay}T00:00`), 'EEE d MMM')}<Icon name="x" size={13} stroke={2.4} />
            </button>
          ) : <span />) : tabSection ? <span /> : (
            <span className="db-tabs">
              <Tabs value={listTab} onChange={setTab} items={listTabs.map(x => ({ ...x, count: counts[x.value] }))} />
              {isProject && (
                <button type="button" className="db-sec-edit" onClick={() => openSections(routeProject)} title={canEditSections ? 'Edit sections' : 'Reorder sections'} aria-label={canEditSections ? 'Edit sections' : 'Reorder sections'}>
                  <Icon name="edit" size={13} />
                </button>
              )}
            </span>
          )}
          <div className="db-toolbar-right">
            <SearchInput value={search} onChange={setSearch} placeholder="Search tasks" className="db-search" />
            {bulk.selectMode && (
              <button type="button" className="btn btn-ghost anim-pop" onClick={() => bulk.toggleAll(shown.map(t => t.id))}>
                {allShownSelected ? 'Clear all' : 'Select all'}
              </button>
            )}
            <button ref={filterMenu.anchorRef} type="button" className="btn" onClick={filterMenu.toggle}>
              <Icon name="filter" size={14} />Filter
              {filterCount > 0 && <span key={filterCount} className="db-badge bump">{filterCount}</span>}
            </button>
            <button ref={sortMenu.anchorRef} type="button" className="btn" onClick={sortMenu.toggle}>
              {SORTS.find(x => x.value === sort)?.label}<Icon name="chevronDown" size={13} />
            </button>
            {isProject && (fields.length > 0 || canEditSections) && (
              <button type="button" className="btn hide-phone" onClick={() => openFields(routeProject, fields.length ? undefined : { add: true })} title="This project's custom fields">
                <Icon name="tag" size={14} />Fields{fields.length > 0 && <span className="db-badge">{fields.length}</span>}
              </button>
            )}
            {!doneView && !tabSection && (
              <button ref={groupMenu.anchorRef} type="button" className="btn hide-phone" onClick={groupMenu.toggle}>
                Group: {GROUPS.find(g => g.value === groupBy)?.label}
              </button>
            )}
            <ViewToggle value={view} onChange={setView} />
          </div>
        </div>

        <Menu {...filterMenu.props} align="end" width={240}>
          <MenuLabel>Priority</MenuLabel>
          {['all', 'critical', 'high', 'medium', 'low'].map(r => (
            <MenuItem key={r} checked={roi === r} onClick={() => setRoi(r)} keepOpen>{r === 'all' ? 'Any priority' : cap(r)}</MenuItem>
          ))}
          <MenuSep />
          <MenuLabel>Owner</MenuLabel>
          <MenuItem checked={assignee === 'all'} onClick={() => setAssignee('all')} keepOpen>Anyone</MenuItem>
          <MenuItem checked={assignee === 'none'} onClick={() => setAssignee('none')} keepOpen>No owner</MenuItem>
          {users.map(u => <MenuItem key={u.id} checked={assignee === u.id} onClick={() => setAssignee(u.id)} keepOpen>{fullName(u)}</MenuItem>)}
          {filterCount > 0 && (<><MenuSep /><MenuItem icon="x" onClick={() => { setRoi('all'); setAssignee('all'); }}>Clear filters</MenuItem></>)}
        </Menu>
        <Menu {...sortMenu.props} align="end" width={180}>
          {SORTS.map(x => <MenuItem key={x.value} checked={sort === x.value} onClick={() => setSort(x.value)}>{x.label}</MenuItem>)}
        </Menu>
        <Menu {...groupMenu.props} align="end" width={180}>
          {GROUPS.map(g => <MenuItem key={g.value} checked={groupBy === g.value} onClick={() => setGroup(g.value)}>{g.label}</MenuItem>)}
        </Menu>

        <TaskTable
          tasks={paged}
          users={users}
          fields={isProject && !doneView ? fields : NO_FIELDS}
          groupBy={doneView || tabSection ? 'none' : groupBy}
          sections={secs}
          loading={loading && !tasks.length}
          columns={doneView ? ['task', 'page', 'priority', 'assignee', 'doneby', 'done'] : ['task', 'page', 'status', 'priority', 'assignee', 'due', 'posted']}
          select={bulk.selectMode ? { ids: bulk.selectedIds, toggle: bulk.toggle } : null}
          view={view}
          place={orderPlace}
          onReordered={() => { if (sort !== 'manual') setSort('manual'); }}
          empty={search || filterCount ? 'Nothing matches those filters.' : doneView ? 'Nothing completed in this project yet.' : (listTab === 'active' ? (isProject ? 'No active tasks. Enjoy it.' : 'Nothing assigned to you right now.') : 'No tasks here yet.')}
        />
        {moreLeft > 0 && (
          <div ref={moreRef} className="db-more-row">
            <button type="button" className="btn btn-sm" onClick={() => setDoneLimit(l => l + DONE_PAGE)}>
              Show more <span className="count">{moreLeft} left</span>
            </button>
          </div>
        )}
      </section>
      )}
      </div>

      {bulk.selectMode && (
        <BulkActionBar
          selectedTasks={tasks.filter(t => bulk.selectedIds.has(t.id))}
          users={users}
          onChanged={refresh}
          onClear={bulk.clear}
          onExit={bulk.exitSelectMode}
        />
      )}
    </div>
    </LightboxCtx.Provider>
  );
}
