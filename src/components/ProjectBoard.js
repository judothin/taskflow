import React, { useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { completeTask } from '../lib/completeTask';
import { taskTitle, pageLabel } from '../lib/taskText';
import { asSubtasks, subtaskProgress } from '../lib/subtasks';
import { openTask, openTaskMenu, openNewTask, tasksChanged } from '../lib/events';
import { Avatar, Icon, toast, shortDate, fullName, cap } from '../ui';
import './ProjectBoard.css';
import AssigneeSelect from './AssigneeSelect';
import DatePicker from './DatePicker';
import { setTaskDue } from '../lib/dueDates';
import { assigneesOf, setTaskAssignees } from '../lib/assignees';

// Columns, left to right. Critical only shows when something is critical.
const COLUMNS = [
  { value: 'critical', label: 'Critical', dot: 'critical', optional: true },
  { value: 'open', label: 'Open', dot: 'open' },
  { value: 'in_progress', label: 'In progress', dot: 'in_progress' },
  { value: 'on_hold', label: 'On hold', dot: 'on_hold' },
];

const imageOf = (t) => {
  const a = (t.attachments || []).find(f => f.kind === 'image' || /\.(png|jpe?g|gif|webp|avif)(\?|$)/i.test(f.url || ''));
  return a?.url || t.png_url || null;
};

function Card({ t, users, dragging, onDragStart, onDragEnd, onPatch }) {
  const { done, total } = subtaskProgress(asSubtasks(t.subtasks));
  const img = imageOf(t);
  const page = pageLabel(t.page);
  const isDone = t.status === 'completed';
  return (
    <div
      className={`pb-card ${dragging ? 'is-dragging' : ''} ${isDone ? 'is-done' : ''}`}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={() => openTask(t)}
      onContextMenu={(e) => openTaskMenu(e, t)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') openTask(t); }}
    >
      {img && <span className="pb-cover"><img src={img} alt="" loading="lazy" draggable={false} /></span>}
      {page && <span className="pb-page truncate">{page}</span>}
      <span className="pb-title">
        <Icon name={isDone ? 'done' : 'circle'} size={15} className={`pb-check ${isDone ? 'is-done' : ''}`} />
        <span>{taskTitle(t)}</span>
      </span>
      {(t.roi === 'high' || t.roi === 'critical') && !isDone && (
        <span className={`pb-prio prio-${t.roi}`}>{cap(t.roi)}</span>
      )}
      <span className="pb-foot">
        <AssigneeSelect multi variant="avatar" users={users} value={assigneesOf(t)} onChange={ids => setTaskAssignees(t, ids, (p) => onPatch(t.id, p))} />
        {!isDone && <DatePicker variant="badge" range value={t.due_date} start={t.due_start} onChange={(d, s) => setTaskDue(t, d, s, (p) => onPatch(t.id, p))} />}
        {isDone && t.date_completed && <span className="pb-due">{shortDate(t.date_completed)}</span>}
        <span className="spacer" />
        {total > 0 && <span className="pb-subs mono" title="Subtasks done">{done}/{total}<Icon name="list" size={12} /></span>}
      </span>
    </div>
  );
}

/**
 * A project's Board view: a column per status, cards you can drag between
 * columns. Completed tasks live in the project's Completed tab.
 */
export default function ProjectBoard({ tasks, users, loading, onPatch }) {
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  const [drag, setDrag] = useState(null);   // task id
  const [over, setOver] = useState(null);   // column value

  const byCol = useMemo(() => {
    const m = Object.fromEntries(COLUMNS.map(c => [c.value, []]));
    tasks.forEach(t => { if (t.status !== 'completed') (m[t.status] || m.open).push(t); });
    ['critical', 'open', 'in_progress', 'on_hold'].forEach(k => m[k].sort((a, b) => new Date(b.date_received || 0) - new Date(a.date_received || 0)));
    return m;
  }, [tasks]);

  const cols = COLUMNS.filter(c => !c.optional || byCol[c.value].length);

  const move = async (id, status) => {
    const t = tasks.find(x => x.id === id);
    if (!t || t.status === status) return;
    const before = t.status;
    if (status === 'completed') {
      const me = fullName(profile) || 'Someone';
      onPatch(id, { status, date_completed: new Date().toISOString(), completed_by: me });
      await completeTask({ task: t, completedBy: [me], userId: user?.id, teamId: activeTeamId });
      toast('Task completed', {
        action: {
          label: 'Undo',
          onClick: async () => {
            await supabase.from('tasks').update({ status: before, date_completed: null, completed_by: null, updated_at: new Date().toISOString() }).eq('id', id);
            tasksChanged();
          },
        },
      });
      return;
    }
    const patch = { status, updated_at: new Date().toISOString() };
    if (before === 'completed') Object.assign(patch, { date_completed: null, completed_by: null });
    onPatch(id, patch);
    const { error } = await supabase.from('tasks').update(patch).eq('id', id);
    if (error) { toast(error.message, { icon: 'alert' }); onPatch(id, { status: before }); return; }
    tasksChanged();
  };

  if (loading) {
    return (
      <div className="pb">
        {COLUMNS.slice(1).map(c => (
          <div key={c.value} className="pb-col"><div className="pb-head"><span className="skel" style={{ width: 90, height: 14 }} /></div>
            {[0, 1, 2].map(i => <div key={i} className="skel pb-skel" />)}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="pb">
      {cols.map((c, ci) => {
        const list = byCol[c.value];
        return (
          <section
            key={c.value}
            className={`pb-col ${over === c.value ? 'is-over' : ''}`}
            style={{ animationDelay: `${ci * 40}ms` }}
            onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(c.value); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(o => (o === c.value ? null : o)); }}
            onDrop={(e) => { e.preventDefault(); const id = drag; setDrag(null); setOver(null); if (id) move(id, c.value); }}
          >
            <header className="pb-head">
              <span className={`dot dot-${c.dot}`} />
              <span className="pb-name">{c.label}</span>
              <span key={list.length} className="pb-count bump">{list.length}</span>
              <button type="button" className="pb-add-top" onClick={() => openNewTask({ status: c.value })} title={`Add a task to ${c.label}`} aria-label={`Add a task to ${c.label}`}>
                <Icon name="plus" size={14} />
              </button>
            </header>
            <div className="pb-cards">
              {list.map(t => (
                <Card
                  key={t.id}
                  t={t}
                  users={users}
                  dragging={drag === t.id}
                  onDragStart={(e) => { setDrag(t.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.id); }}
                  onDragEnd={() => { setDrag(null); setOver(null); }}
                  onPatch={onPatch}
                />
              ))}
              <button type="button" className="pb-add" onClick={() => openNewTask({ status: c.value })}>
                <Icon name="plus" size={14} />Add task
              </button>
            </div>
          </section>
        );
      })}
    </div>
  );
}
