import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import useStillOnSwap from '../lib/useStillOnSwap';
import useAutoFlip from '../lib/useAutoFlip';
import { FieldDisplay } from './CustomFields';
import { fieldValue } from '../lib/customFields';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { completeTask } from '../lib/completeTask';
import { taskTitle, pageLabel } from '../lib/taskText';
import { useCommentImages, taskImageOf, isImageReady } from '../lib/taskImages';
import useTaskDrag from '../lib/taskDrag';
import { saveTaskOrder } from '../lib/taskOrder';
import { subtaskProgress } from '../lib/subtasks';
import { openTask, openTaskMenu, tasksChanged, taskPatched } from '../lib/events';
import { leaveDone } from '../lib/leaveDone';
import { Avatar, Empty, Icon, StatusLabel, SkeletonRows, shortDate, cap, fullName, toast, STATUS_LABEL } from '../ui';
import TaskDots from './TaskDots';

import './TaskTable.css';
import { OwnerSelect } from './AssigneeSelect';
import DatePicker from './DatePicker';
import { setTaskDue } from '../lib/dueDates';
import { assigneesOf, creatorName, setTaskAssignees } from '../lib/assignees';
import { statusInfo } from '../lib/sections';

const STATUS_ORDER = ['critical', 'in_progress', 'open', 'on_hold', 'completed'];
const ROI_ORDER = ['critical', 'high', 'medium', 'low'];

export const GROUPS = [
  { value: 'status', label: 'Status' },
  { value: 'roi', label: 'Priority' },
  { value: 'page', label: 'Page' },
  { value: 'assignee', label: 'Owner' },
  { value: 'none', label: 'None' },
];

// Every column the table knows how to draw. Pages pick a subset, in order.
const COLUMNS = {
  task: { label: 'Task', width: 'minmax(260px, 3fr)' },
  page: { label: 'Page', width: 'minmax(120px, 1.25fr)' },
  status: { label: 'Status', width: '130px' },
  priority: { label: 'Priority', width: '100px' },
  assignee: { label: 'Owner', width: 'minmax(120px, 1fr)' },
  noticed: { label: 'Created by', width: 'minmax(120px, 1fr)' },
  due: { label: 'Due', width: '128px' },
  posted: { label: 'Posted', width: '86px' },
  doneby: { label: 'Completed by', width: 'minmax(130px, 1fr)' },
  done: { label: 'Completed', width: '96px' },
};

const isLate = (t) => t.due_date && t.status !== 'completed' && new Date(`${t.due_date}T23:59:59`) < new Date();

/**
 * The round check in front of every task: one click marks it done (credited
 * to you, with Undo in the toast). Completed tasks show it filled; clicking
 * it then reopens the task (Undo in the toast too).
 */
function CompleteCheck({ t, done, onComplete, onReopen }) {
  if (done) {
    if (!onReopen || t.status !== 'completed') {
      return (
        <span className="tt-check is-done" title="Completed" aria-label="Completed">
          <Icon name="check" size={12} stroke={3} />
        </span>
      );
    }
    return (
      <button
        type="button"
        className="tt-check is-done is-reopenable"
        title="Mark not complete"
        aria-label={`Mark “${taskTitle(t)}” not complete`}
        onClick={(e) => { e.stopPropagation(); onReopen(t); }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <Icon name="check" size={12} stroke={3} />
      </button>
    );
  }
  return (
    <button
      type="button"
      className="tt-check"
      title="Mark complete"
      aria-label={`Mark “${taskTitle(t)}” complete`}
      onClick={(e) => { e.stopPropagation(); onComplete(t); }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <Icon name="check" size={12} stroke={3} />
    </button>
  );
}

// A project custom field as a column: 'cf:<field id>'.
const fieldCol = (f) => ({ label: f.name, width: f.type === 'checkbox' ? '76px' : f.type === 'text' ? 'minmax(120px, 1fr)' : '130px', field: f });

function Cell({ col, t, users, lead, colInfo }) {
  if (colInfo?.field) {
    return <div className="table-cell tt-cf"><FieldDisplay field={colInfo.field} value={fieldValue(t, colInfo.field)} users={users} /></div>;
  }
  switch (col) {
    case 'task': {
      const { done, total } = subtaskProgress(t.subtasks);
      return (
        <div className="table-cell tt-task">
          {lead}
          <span className="table-title tt-title">{taskTitle(t)}</span>
          {total > 0 && <span className={`tt-sub-count mono ${done === total ? 'is-done' : ''}`}>{done}/{total}</span>}
          {(t.attachments?.length > 0 || t.png_url) && <Icon name="paperclip" size={13} className="t-4" />}
        </div>
      );
    }
    case 'page': return <div className="table-cell"><span className="truncate t-2">{pageLabel(t.page) || <span className="t-4">—</span>}</span></div>;
    case 'status': { const s = statusInfo(t); return <div className="table-cell"><StatusLabel status={s.key} label={s.label} color={s.color} /></div>; }
    case 'priority': return <div className="table-cell"><span className={`prio prio-${t.roi}`}>{cap(t.roi || 'medium')}</span></div>;
    case 'assignee':
      return (
        <div className="table-cell tt-assign">
          <OwnerSelect variant="inline" users={users} value={assigneesOf(t)} onChange={ids => setTaskAssignees(t, ids)} placeholder="Set owner" />
        </div>
      );
    case 'noticed': return <div className="table-cell"><span className="truncate t-2">{creatorName(t, users) || '—'}</span></div>;
    case 'due':
      return (
        <div className="table-cell tt-due">
          <DatePicker variant="cell" range value={t.due_date} start={t.due_start} completed={t.status === 'completed'} onChange={(d, s) => setTaskDue(t, d, s)} />
        </div>
      );
    case 'posted': return <div className="table-cell mono">{shortDate(t.date_received || t.created_at)}</div>;
    case 'doneby': return <div className="table-cell"><span className="truncate t-2">{t.completed_by || <span className="t-4">—</span>}</span></div>;
    case 'done': return <div className="table-cell mono">{t.date_completed ? shortDate(t.date_completed) : <span className="t-4">—</span>}</div>;
    default: return null;
  }
}

// A card's picture: the first rows load straight away, the rest just before
// they scroll in; each fades in once it's ready (cached ones show at once).
export function CardImage({ src, eager, className = '' }) {
  const ref = useRef(null);
  // Fetched ahead (lib/taskImages): shows with its card, no fade.
  const [state, setState] = useState(() => (isImageReady(src) ? 'ready' : 'loading')); // 'loading' | 'ready' | 'failed'
  useLayoutEffect(() => {
    const im = ref.current;
    if (im?.complete) setState(im.naturalWidth ? 'ready' : 'failed');
  }, [src]);
  if (state === 'failed') return null;
  return (
    <div className={`tt-card-img ${className} ${state === 'ready' ? 'is-ready' : ''}`}>
      <img
        ref={ref} src={src} alt=""
        loading={eager ? 'eager' : 'lazy'} fetchpriority={eager ? 'high' : undefined} decoding="async"
        onLoad={() => setState('ready')} onError={() => setState('failed')}
      />
    </div>
  );
}

/** One task as a card (the Cards view). */
function TaskCard({ t, users, lead, selected, done, onOpen, onContextMenu, eager, img, dragProps, still, index = 0 }) {
  const { done: subDone, total } = subtaskProgress(t.subtasks);
  const page = pageLabel(t.page);
  return (
    <div
      {...dragProps}
      {...still}
      data-task-id={t.id}
      className={`tt-card ${selected ? 'is-selected' : ''} ${done ? 'is-done' : ''}`}
      style={{ '--i': Math.min(index, 16) }}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter') openTask(t); }}
      onContextMenu={onContextMenu}
    >
      <TaskDots className="is-corner" />
      <div className="tt-card-body">
        {/* The picture sits beside the title only, so the details below keep the full width. */}
        <div className="tt-card-head">
          <div className="tt-card-main">
            <div className="tt-card-top">
              {lead}
              <span className="tt-card-title">{taskTitle(t)}</span>
            </div>
            {page && <div className="tt-card-page truncate"><Icon name="link" size={12} />{page}</div>}
          </div>
          {img && <CardImage key={img} src={img} eager={eager} className="tt-thumb" />}
        </div>
        <div className="tt-card-meta">
          {/* Details wrap among themselves; the people stay pinned right. */}
          <div className="tt-card-tags">
            {(() => { const s = statusInfo(t); return <StatusLabel status={s.key} label={s.label} color={s.color} />; })()}
            <span className={`prio prio-${t.roi}`}>{cap(t.roi || 'medium')}</span>
            {total > 0 && <span className={`tt-sub-count mono ${subDone === total ? 'is-done' : ''}`}>{subDone}/{total}</span>}
            <DatePicker variant="badge" range value={t.due_date} start={t.due_start} completed={t.status === 'completed'} onChange={(d, s) => setTaskDue(t, d, s)} />
          </div>
          <span className="tt-card-who"><OwnerSelect variant="avatar" users={users} value={assigneesOf(t)} onChange={ids => setTaskAssignees(t, ids)} /></span>
        </div>
      </div>
    </div>
  );
}

function groupKey(t, by, users) {
  if (by === 'status') return statusInfo(t).key;
  if (by === 'roi') return t.roi || 'medium';
  if (by === 'page') return pageLabel(t.page) || 'No page';
  if (by === 'assignee') {
    const u = users.find(x => x.id === assigneesOf(t)[0]);
    return u ? fullName(u) : 'No owner';
  }
  return 'all';
}

/**
 * The task list used by Dashboard. Rows (or cards) open the task sheet.
 *   columns  — keys of COLUMNS, in order (list view)
 *   groupBy  — 'status' | 'roi' | 'page' | 'assignee' | 'none'
 *   select   — { ids:Set, toggle(id) } to show checkboxes
 *   view     — 'list' (default) | 'cards'
 *   sections — a project's sections, so grouping by status follows their order
 *   place    — where your drag order is kept (lib/taskOrder): a project id or 'mine'
 *   onReordered — after a drag, so the page can show tasks in your order
 */
export default function TaskTable({
  tasks, users = [], columns = ['task', 'page', 'priority', 'noticed', 'posted'],
  groupBy = 'status', loading, empty = 'No tasks here.', select, onContextMenu, view = 'list', sections = null,
  place = null, onReordered, fields = [],
}) {
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  const [justDone, setJustDone] = useState(() => new Set());
  // The page's columns, then the project's custom fields (only in List).
  const colInfo = useMemo(() => {
    const m = { ...COLUMNS };
    fields.forEach(f => { m[`cf:${f.id}`] = fieldCol(f); });
    return m;
  }, [fields]);
  const cols = useMemo(() => [...columns.filter(c => COLUMNS[c]), ...fields.map(f => `cf:${f.id}`)], [columns, fields]);
  // The last column holds each row's ⋯ (not while selecting).
  const template = (select ? '22px ' : '') + cols.map(c => colInfo[c].width).join(' ') + (select ? '' : ' 28px');

  const unmark = (id) => setJustDone(s => { const n = new Set(s); n.delete(id); return n; });

  const complete = async (t) => {
    if (t.status === 'completed' || justDone.has(t.id)) return;
    setJustDone(s => new Set(s).add(t.id));
    const prev = { status: t.status, completed_by: t.completed_by ?? null, date_completed: t.date_completed ?? null };
    try {
      await completeTask({ task: t, completedBy: [fullName(profile) || 'Someone'], userId: user?.id, teamId: activeTeamId });
    } catch (e) {
      unmark(t.id);
      toast(e.message || 'Couldn’t complete the task.', { icon: 'alert' });
      return;
    }
    toast('Task completed', {
      action: {
        label: 'Undo',
        onClick: async () => {
          unmark(t.id);
          await supabase.from('tasks').update({ ...prev, updated_at: new Date().toISOString() }).eq('id', t.id);
          tasksChanged();
        },
      },
    });
  };

  // Untick a finished task: it leaves the Completed list and is open again.
  const reopening = useRef(new Set());
  const reopen = async (t) => {
    if (t.status !== 'completed' || reopening.current.has(t.id)) return;
    reopening.current.add(t.id);
    const prev = { status: t.status, completed_by: t.completed_by ?? null, date_completed: t.date_completed ?? null };
    const patch = { status: 'open', completed_by: null, date_completed: null };
    await leaveDone(t.id);
    taskPatched(t.id, patch);
    const { error } = await supabase.from('tasks').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', t.id);
    reopening.current.delete(t.id);
    if (error) {
      taskPatched(t.id, prev);
      tasksChanged();
      toast(error.message || 'Couldn’t reopen the task.', { icon: 'alert' });
      return;
    }
    tasksChanged();
    toast('Task reopened', {
      icon: 'undo',
      action: {
        label: 'Undo',
        onClick: async () => {
          taskPatched(t.id, prev);
          await supabase.from('tasks').update({ ...prev, updated_at: new Date().toISOString() }).eq('id', t.id);
          tasksChanged();
        },
      },
    });
  };

  const groups = useMemo(() => {
    if (groupBy === 'none') return [{ key: 'all', tasks }];
    const map = new Map();
    tasks.forEach(t => {
      const k = groupKey(t, groupBy, users);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(t);
    });
    const statusOrder = sections ? [...sections.map(s => s.key), 'review', 'completed'] : [...STATUS_ORDER.filter(k => k !== 'completed'), 'review', 'completed'];
    const order = groupBy === 'status' ? statusOrder : groupBy === 'roi' ? ROI_ORDER : null;
    const keys = [...map.keys()].sort((a, b) => {
      if (order) return (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99);
      if (a === 'No owner' || a === 'No page') return 1;
      if (b === 'No owner' || b === 'No page') return -1;
      return a.localeCompare(b);
    });
    return keys.map(k => ({ key: k, tasks: map.get(k), info: groupBy === 'status' ? statusInfo(map.get(k)[0]) : null }));
  }, [tasks, groupBy, users, sections]);

  // Drag a task to put it where you want it, or into another section or
  // priority group (not into Completed or Review: those have their own ways in).
  const canDrag = !!place && !select;
  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  const dragGroups = useMemo(() => groups.map(g => ({ key: g.key, ids: g.tasks.map(t => t.id) })), [groups]);
  const crossable = (k) => k !== 'completed' && k !== 'review';
  const drag = useTaskDrag({
    groups: dragGroups,
    canMove: (from, to) => from === to || ((groupBy === 'status' || groupBy === 'roi') && crossable(from) && crossable(to)),
    onDrop: ({ id, from, to, order }) => {
      const shown = dragGroups.flatMap(g => (g.key === to ? order : g.ids.filter(x => x !== id)));
      saveTaskOrder(user?.id, place, shown);
      onReordered?.();
      if (from !== to) moveToGroup(byId.get(id), to);
    },
  });
  const moveToGroup = async (t, key) => {
    if (!t) return;
    const field = groupBy === 'roi' ? 'roi' : 'status';
    const prev = { [field]: t[field] };
    const patch = { [field]: key };
    taskPatched(t.id, patch);
    const { error } = await supabase.from('tasks').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', t.id);
    if (error) { taskPatched(t.id, prev); toast(error.message, { icon: 'alert' }); return; }
    tasksChanged();
  };
  const groupLabel = (k, info) => {
    if (groupBy === 'status') return info?.label || STATUS_LABEL[k] || cap(k);
    if (groupBy === 'roi') return cap(k);
    return k;
  };

  const cards = view === 'cards';
  // A card's picture: the task's own, else the newest one in its comments.
  const commentImages = useCommentImages(tasks, cards);

  // Motion: on first show the rows (or cards) cascade in; after that a new
  // one just eases in, and any that move (sort, filter, a new group) glide.
  const rootRef = useRef(null);
  useAutoFlip(rootRef, `${groupBy}:${view}:` + groups.map(g => `${g.key}=${g.tasks.map(t => t.id).join(',')}`).join('|'));
  const [intro, setIntro] = useState(true);
  useEffect(() => { const id = setTimeout(() => setIntro(false), 1200); return () => clearTimeout(id); }, []);
  // A whole new list (another project) shows at once, not row by row.
  const still = useStillOnSwap(groups.flatMap(g => g.tasks.map(t => t.id)));

  const lead = (t) => (select ? (
    <input
      type="checkbox" className="check" checked={select.ids.has(t.id)}
      onChange={() => select.toggle(t.id)} onClick={(e) => e.stopPropagation()} aria-label="Select task"
    />
  ) : (
    <CompleteCheck t={t} done={t.status === 'completed' || justDone.has(t.id)} onComplete={complete} onReopen={reopen} />
  ));

  return (
    <div ref={rootRef} className={`table tt ${cards ? 'tt-is-cards' : ''} ${intro ? 'tt-intro' : ''}`} style={{ '--cols': template }}>
      {!cards && (
        <div className="table-head">
          {select && <span />}
          {cols.map(c => <span key={c} className={colInfo[c].field ? 'truncate' : undefined} title={colInfo[c].field ? colInfo[c].label : undefined}>{colInfo[c].label}</span>)}
        </div>
      )}
      {loading ? (
        <SkeletonRows rows={6} />
      ) : !tasks.length ? (
        <Empty icon="tasks" title={empty} />
      ) : groups.map(g => (
        <section key={g.key} className="tt-group" {...(canDrag ? drag.zone(g.key) : {})}>
          {groupBy !== 'none' && (
            <div className="table-group tt-group-head">
              {groupBy === 'status' && <span className="dot dot-sec" style={{ '--c': g.info?.color }} />}
              {groupBy === 'roi' && <span className={`dot ${g.key === 'critical' || g.key === 'high' ? 'dot-critical' : ''}`} />}
              {groupBy === 'assignee' && <Icon name="user" size={14} className="table-group-icon" />}
              {groupBy === 'page' && <Icon name="link" size={14} className="table-group-icon" />}
              <span>{groupLabel(g.key, g.info)}</span>
              <span key={g.tasks.length} className="count bump">{g.tasks.length}</span>
            </div>
          )}
          {cards ? (
            <div className="tt-cards">
              {(canDrag ? drag.layout(g.key, g.tasks.map(x => x.id)) : g.tasks.map(x => ({ id: x.id }))).map((x, i) => { if (x.slot) return <div key="slot" {...drag.slot()} />; const t = byId.get(x.id); return (
                <TaskCard
                  key={t.id}
                  still={still(t.id)}
                  t={t}
                  dragProps={canDrag ? drag.item(t.id, g.key) : undefined}
                  eager={i < 40}
                  index={i}
                  img={taskImageOf(t, commentImages)}
                  users={users}
                  lead={lead(t)}
                  selected={select?.ids.has(t.id)}
                  done={justDone.has(t.id)}
                  onOpen={() => (select ? select.toggle(t.id) : openTask(t))}
                  onContextMenu={(e) => (onContextMenu ? onContextMenu(e, t) : openTaskMenu(e, t))}
                />
              ); })}
            </div>
          ) : (
            <div className="tt-rows">
              {(canDrag ? drag.layout(g.key, g.tasks.map(x => x.id)) : g.tasks.map(x => ({ id: x.id }))).map((x, i) => { if (x.slot) return <div key="slot" {...drag.slot()} />; const t = byId.get(x.id); return (
                <div
                  key={t.id}
                  {...(canDrag ? drag.item(t.id, g.key) : {})}
                  data-task-id={t.id}
                  {...still(t.id)}
                  className={`table-row ${select?.ids.has(t.id) ? 'is-selected' : ''} ${justDone.has(t.id) ? 'is-done' : ''}`}
                  style={{ '--i': Math.min(i, 16) }}
                  role="button"
                  tabIndex={0}
                  onClick={() => (select ? select.toggle(t.id) : openTask(t))}
                  onKeyDown={(e) => { if (e.key === 'Enter') openTask(t); }}
                  onContextMenu={(e) => (onContextMenu ? onContextMenu(e, t) : openTaskMenu(e, t))}
                >
                  {select && (
                    <input
                      type="checkbox" className="check" checked={select.ids.has(t.id)}
                      onChange={() => select.toggle(t.id)} onClick={(e) => e.stopPropagation()} aria-label="Select task"
                    />
                  )}
                  {cols.map(c => (
                    <Cell key={c} col={c} t={t} users={users} lead={c === 'task' && !select ? lead(t) : null} colInfo={colInfo[c]} />
                  ))}
                  {!select && <TaskDots className="is-row" />}
                </div>
              ); })}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
