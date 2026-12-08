import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { completeTask } from '../lib/completeTask';
import { taskTitle, pageLabel } from '../lib/taskText';
import { subtaskProgress } from '../lib/subtasks';
import { openTask, openTaskMenu, tasksChanged } from '../lib/events';
import { Avatar, Empty, Icon, StatusLabel, SkeletonRows, shortDate, cap, fullName, toast, STATUS_LABEL } from '../ui';
import './TaskTable.css';
import AssigneeSelect from './AssigneeSelect';
import DatePicker from './DatePicker';
import { setTaskDue } from '../lib/dueDates';
import { assigneesOf, setTaskAssignees } from '../lib/assignees';

const STATUS_ORDER = ['critical', 'in_progress', 'open', 'on_hold', 'completed'];
const ROI_ORDER = ['critical', 'high', 'medium', 'low'];

export const GROUPS = [
  { value: 'status', label: 'Status' },
  { value: 'roi', label: 'Priority' },
  { value: 'page', label: 'Page' },
  { value: 'assignee', label: 'Assignee' },
  { value: 'none', label: 'None' },
];

// Every column the table knows how to draw. Pages pick a subset, in order.
const COLUMNS = {
  task: { label: 'Task', width: 'minmax(260px, 3fr)' },
  page: { label: 'Page', width: 'minmax(120px, 1.25fr)' },
  status: { label: 'Status', width: '130px' },
  priority: { label: 'Priority', width: '100px' },
  assignee: { label: 'Assignee', width: 'minmax(120px, 1fr)' },
  noticed: { label: 'Owned by', width: 'minmax(120px, 1fr)' },
  due: { label: 'Due', width: '128px' },
  posted: { label: 'Posted', width: '86px' },
  doneby: { label: 'Completed by', width: 'minmax(130px, 1fr)' },
  done: { label: 'Completed', width: '96px' },
};

const isLate = (t) => t.due_date && t.status !== 'completed' && new Date(`${t.due_date}T23:59:59`) < new Date();

/**
 * The round check in front of every task: one click marks it done (credited
 * to you, with Undo in the toast). Completed tasks show it filled.
 */
function CompleteCheck({ t, done, onComplete }) {
  if (done) {
    return (
      <span className="tt-check is-done" title="Completed" aria-label="Completed">
        <Icon name="check" size={12} stroke={3} />
      </span>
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

function Cell({ col, t, users, lead }) {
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
    case 'status': return <div className="table-cell"><StatusLabel status={t.status} /></div>;
    case 'priority': return <div className="table-cell"><span className={`prio prio-${t.roi}`}>{cap(t.roi || 'medium')}</span></div>;
    case 'assignee':
      return (
        <div className="table-cell tt-assign">
          <AssigneeSelect multi variant="inline" users={users} value={assigneesOf(t)} onChange={ids => setTaskAssignees(t, ids)} placeholder="Assign" />
        </div>
      );
    case 'noticed': return <div className="table-cell"><span className="truncate t-2">{t.noticed_by || '—'}</span></div>;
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
export function CardImage({ src, eager }) {
  const ref = useRef(null);
  const [state, setState] = useState('loading'); // 'loading' | 'ready' | 'failed'
  useLayoutEffect(() => {
    const im = ref.current;
    if (im?.complete) setState(im.naturalWidth ? 'ready' : 'failed');
  }, [src]);
  if (state === 'failed') return null;
  return (
    <div className={`tt-card-img ${state === 'ready' ? 'is-ready' : ''}`}>
      <img
        ref={ref} src={src} alt=""
        loading={eager ? 'eager' : 'lazy'} fetchpriority={eager ? 'high' : undefined} decoding="async"
        onLoad={() => setState('ready')} onError={() => setState('failed')}
      />
    </div>
  );
}

/** One task as a card (the Cards view). */
function TaskCard({ t, users, lead, selected, done, onOpen, onContextMenu, eager }) {
  const { done: subDone, total } = subtaskProgress(t.subtasks);
  const page = pageLabel(t.page);
  return (
    <div
      className={`tt-card ${selected ? 'is-selected' : ''} ${done ? 'is-done' : ''}`}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter') openTask(t); }}
      onContextMenu={onContextMenu}
    >
      {t.png_url && <CardImage key={t.png_url} src={t.png_url} eager={eager} />}
      <div className="tt-card-body">
        <div className="tt-card-top">
          {lead}
          <span className="tt-card-title">{taskTitle(t)}</span>
        </div>
        {page && <div className="tt-card-page truncate"><Icon name="link" size={12} />{page}</div>}
        <div className="tt-card-meta">
          {/* Details wrap among themselves; the people stay pinned right. */}
          <div className="tt-card-tags">
            <StatusLabel status={t.status} />
            <span className={`prio prio-${t.roi}`}>{cap(t.roi || 'medium')}</span>
            {total > 0 && <span className={`tt-sub-count mono ${subDone === total ? 'is-done' : ''}`}>{subDone}/{total}</span>}
            <DatePicker variant="badge" range value={t.due_date} start={t.due_start} completed={t.status === 'completed'} onChange={(d, s) => setTaskDue(t, d, s)} />
          </div>
          <span className="tt-card-who"><AssigneeSelect multi variant="avatar" users={users} value={assigneesOf(t)} onChange={ids => setTaskAssignees(t, ids)} /></span>
        </div>
      </div>
    </div>
  );
}

function groupKey(t, by, users) {
  if (by === 'status') return t.status || 'open';
  if (by === 'roi') return t.roi || 'medium';
  if (by === 'page') return pageLabel(t.page) || 'No page';
  if (by === 'assignee') {
    const u = users.find(x => x.id === assigneesOf(t)[0]);
    return u ? fullName(u) : 'Unassigned';
  }
  return 'all';
}

/**
 * The task list used by Dashboard. Rows (or cards) open the task sheet.
 *   columns  — keys of COLUMNS, in order (list view)
 *   groupBy  — 'status' | 'roi' | 'page' | 'assignee' | 'none'
 *   select   — { ids:Set, toggle(id) } to show checkboxes
 *   view     — 'list' (default) | 'cards'
 */
export default function TaskTable({
  tasks, users = [], columns = ['task', 'page', 'priority', 'noticed', 'posted'],
  groupBy = 'status', loading, empty = 'No tasks here.', select, onContextMenu, view = 'list',
}) {
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  const [justDone, setJustDone] = useState(() => new Set());
  const cols = useMemo(() => columns.filter(c => COLUMNS[c]), [columns]);
  const template = (select ? '22px ' : '') + cols.map(c => COLUMNS[c].width).join(' ');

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

  const groups = useMemo(() => {
    if (groupBy === 'none') return [{ key: 'all', tasks }];
    const map = new Map();
    tasks.forEach(t => {
      const k = groupKey(t, groupBy, users);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(t);
    });
    const order = groupBy === 'status' ? STATUS_ORDER : groupBy === 'roi' ? ROI_ORDER : null;
    const keys = [...map.keys()].sort((a, b) => {
      if (order) return (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99);
      if (a === 'Unassigned' || a === 'No page') return 1;
      if (b === 'Unassigned' || b === 'No page') return -1;
      return a.localeCompare(b);
    });
    return keys.map(k => ({ key: k, tasks: map.get(k) }));
  }, [tasks, groupBy, users]);

  const groupLabel = (k) => {
    if (groupBy === 'status') return STATUS_LABEL[k] || cap(k);
    if (groupBy === 'roi') return cap(k);
    return k;
  };

  const cards = view === 'cards';

  const lead = (t) => (select ? (
    <input
      type="checkbox" className="check" checked={select.ids.has(t.id)}
      onChange={() => select.toggle(t.id)} onClick={(e) => e.stopPropagation()} aria-label="Select task"
    />
  ) : (
    <CompleteCheck t={t} done={t.status === 'completed' || justDone.has(t.id)} onComplete={complete} />
  ));

  return (
    <div className={`table tt ${cards ? 'tt-is-cards' : ''}`} style={{ '--cols': template }}>
      {!cards && (
        <div className="table-head">
          {select && <span />}
          {cols.map(c => <span key={c}>{COLUMNS[c].label}</span>)}
        </div>
      )}
      {loading ? (
        <SkeletonRows rows={6} />
      ) : !tasks.length ? (
        <Empty icon="tasks" title={empty} />
      ) : groups.map(g => (
        <section key={g.key} className="tt-group">
          {groupBy !== 'none' && (
            <div className="table-group anim-rise">
              {groupBy === 'status' && <span className={`dot dot-${g.key}`} />}
              {groupBy === 'roi' && <span className={`dot ${g.key === 'critical' || g.key === 'high' ? 'dot-critical' : ''}`} />}
              {groupBy === 'assignee' && <Icon name="user" size={14} className="table-group-icon" />}
              {groupBy === 'page' && <Icon name="link" size={14} className="table-group-icon" />}
              <span>{groupLabel(g.key)}</span>
              <span key={g.tasks.length} className="count bump">{g.tasks.length}</span>
            </div>
          )}
          {cards ? (
            <div className="tt-cards stagger">
              {g.tasks.map((t, i) => (
                <TaskCard
                  key={t.id}
                  t={t}
                  eager={i < 12}
                  users={users}
                  lead={lead(t)}
                  selected={select?.ids.has(t.id)}
                  done={justDone.has(t.id)}
                  onOpen={() => (select ? select.toggle(t.id) : openTask(t))}
                  onContextMenu={(e) => (onContextMenu ? onContextMenu(e, t) : openTaskMenu(e, t))}
                />
              ))}
            </div>
          ) : (
            <div className="stagger">
              {g.tasks.map(t => (
                <div
                  key={t.id}
                  className={`table-row ${select?.ids.has(t.id) ? 'is-selected' : ''} ${justDone.has(t.id) ? 'is-done' : ''}`}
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
                    <Cell key={c} col={c} t={t} users={users} lead={c === 'task' && !select ? lead(t) : null} />
                  ))}
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
