import React, { useCallback, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { completeTask } from '../lib/completeTask';
import { taskTitle, pageLabel } from '../lib/taskText';
import { asSubtasks, subtaskProgress } from '../lib/subtasks';
import { openTask, openTaskMenu, openNewTask, openSections, sendForReview, tasksChanged } from '../lib/events';
import { useProjectSections, sectionOf, sectionColor, REVIEW } from '../lib/sections';
import { Avatar, Icon, toast, shortDate, fullName, cap } from '../ui';
import './ProjectBoard.css';
import { OwnerSelect } from './AssigneeSelect';
import DatePicker from './DatePicker';
import { setTaskDue } from '../lib/dueDates';
import { assigneesOf, setTaskAssignees } from '../lib/assignees';
import { useCommentImages, taskImageOf } from '../lib/taskImages';

function Card({ t, users, dragging, onDragStart, onDragEnd, onPatch, locked = false, img = null }) {
  const { done, total } = subtaskProgress(asSubtasks(t.subtasks));
  const page = pageLabel(t.page);
  const isDone = t.status === 'completed';
  return (
    <div
      className={`pb-card ${img ? 'has-cover' : ''} ${dragging ? 'is-dragging' : ''} ${isDone ? 'is-done' : ''}`}
      draggable={!locked}
      onDragStart={locked ? undefined : onDragStart}
      onDragEnd={locked ? undefined : onDragEnd}
      onClick={() => openTask(t)}
      onContextMenu={(e) => openTaskMenu(e, t)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') openTask(t); }}
    >
      {img && <span className="pb-cover"><img src={img} alt="" loading="lazy" decoding="async" draggable={false} onError={e => { e.currentTarget.parentElement.hidden = true; }} /></span>}
      {page && <span className="pb-page truncate">{page}</span>}
      <span className="pb-title">
        <Icon name={isDone ? 'done' : 'circle'} size={15} className={`pb-check ${isDone ? 'is-done' : ''}`} />
        <span>{taskTitle(t)}</span>
      </span>
      {(t.roi === 'high' || t.roi === 'critical') && !isDone && (
        <span className={`pb-prio prio-${t.roi}`}>{cap(t.roi)}</span>
      )}
      <span className="pb-foot">
        <OwnerSelect variant="avatar" users={users} value={assigneesOf(t)} onChange={ids => setTaskAssignees(t, ids, (p) => onPatch(t.id, p))} />
        {!isDone && <DatePicker variant="badge" range value={t.due_date} start={t.due_start} onChange={(d, s) => setTaskDue(t, d, s, (p) => onPatch(t.id, p))} />}
        {isDone && t.date_completed && <span className="pb-due">{shortDate(t.date_completed)}</span>}
        <span className="spacer" />
        {total > 0 && <span className="pb-subs mono" title="Subtasks done">{done}/{total}<Icon name="list" size={12} /></span>}
      </span>
    </div>
  );
}

/**
 * A project's Board view: a column per section (lib/sections), cards you
 * can drag between columns. Completed tasks live in the project's
 * Completed tab. The project's creator and admins can edit the sections
 * from here.
 */
/**
 * A ref for the board: with the pointer on (or just above) its sideways
 * scrollbar, the mouse wheel scrolls the board left and right.
 */
function useWheelOnScrollbar() {
  const cleanup = useRef(null);
  return useCallback((el) => {
    if (cleanup.current) cleanup.current();
    cleanup.current = null;
    if (!el) return;
    const onWheel = (e) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      const bar = el.offsetHeight - el.clientHeight;
      if (!bar || el.scrollWidth <= el.clientWidth) return;
      if (e.clientY < el.getBoundingClientRect().bottom - bar - 10) return;
      e.preventDefault();
      el.scrollLeft += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    cleanup.current = () => el.removeEventListener('wheel', onWheel);
  }, []);
}

export default function ProjectBoard({ tasks, users, loading, onPatch, projectId }) {
  const { sections, canEdit } = useProjectSections(projectId);
  const COLUMNS = useMemo(() => [...sections, REVIEW], [sections]);
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  const [drag, setDrag] = useState(null);   // task id
  const boardRef = useWheelOnScrollbar();
  const [over, setOver] = useState(null);   // column value

  const byCol = useMemo(() => {
    const m = Object.fromEntries(COLUMNS.map(c => [c.key, []]));
    tasks.forEach(t => { if (t.status !== 'completed') m[sectionOf(t, sections)].push(t); });
    Object.values(m).forEach(list => list.sort((a, b) => new Date(b.date_received || 0) - new Date(a.date_received || 0)));
    return m;
  }, [tasks, COLUMNS, sections]);

  const cols = COLUMNS;
  // A card's picture: the task's own, else the newest one in its comments.
  const open = useMemo(() => tasks.filter(t => t.status !== 'completed'), [tasks]);
  const commentImages = useCommentImages(open);

  const move = async (id, status) => {
    const t = tasks.find(x => x.id === id);
    if (!t || t.status === status || (t._review && !t._reviewManual)) return;
    // Review is locked: dropping a card there sends it for review.
    if (status === 'review') { sendForReview(t); return; }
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
        {COLUMNS.map(c => (
          <div key={c.key} className="pb-col"><div className="pb-head"><span className="skel" style={{ width: 90, height: 14 }} /></div>
            {[0, 1, 2].map(i => <div key={i} className="skel pb-skel" />)}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="pb" ref={boardRef}>
      {cols.map((c, ci) => {
        const list = byCol[c.key];
        const locked = c.key === 'review';
        return (
          <section
            key={c.key}
            className={`pb-col ${over === c.key ? 'is-over' : ''}`}
            style={{ animationDelay: `${ci * 40}ms` }}
            onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(c.key); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(o => (o === c.key ? null : o)); }}
            onDrop={(e) => { e.preventDefault(); const id = drag; setDrag(null); setOver(null); if (id) move(id, c.key); }}
          >
            <header className="pb-head">
              <span className="dot dot-sec" style={{ '--c': sectionColor(c) }} />
              <span className="pb-name">{c.label}</span>
              <span key={list.length} className="pb-count bump">{list.length}</span>
              {locked && <Icon name="lock" size={12} className="t-4 pb-lock" title="Waiting on a review. Drop a task here to send it for review." />}
              {!locked && (
                <button type="button" className="pb-add-top pb-edit" onClick={() => openSections(projectId, c.key)} title={canEdit ? `Edit ${c.label}` : 'Reorder sections'} aria-label={canEdit ? `Edit section ${c.label}` : 'Reorder sections'}>
                  <Icon name="more" size={14} />
                </button>
              )}
              {!locked && <button type="button" className="pb-add-top" onClick={() => openNewTask({ status: c.key, project_id: projectId })} title={`Add a task to ${c.label}`} aria-label={`Add a task to ${c.label}`}>
                <Icon name="plus" size={14} />
              </button>}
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
                  locked={locked && !t._reviewManual}
                  img={taskImageOf(t, commentImages)}
                />
              ))}
              {locked ? (
                !list.length && <p className="pb-review-hint">Drop a task here to send it for review.</p>
              ) : (
                <button type="button" className="pb-add" onClick={() => openNewTask({ status: c.key, project_id: projectId })}>
                  <Icon name="plus" size={14} />Add task
                </button>
              )}
            </div>
          </section>
        );
      })}
      {canEdit && (
        <button type="button" className="pb-col pb-new-col" onClick={() => openSections(projectId, 'new')}>
          <Icon name="plus" size={15} />Add section
        </button>
      )}
    </div>
  );
}
