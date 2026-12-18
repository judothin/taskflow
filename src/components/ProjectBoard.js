import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useStillOnSwap from '../lib/useStillOnSwap';
import useAutoFlip from '../lib/useAutoFlip';
import useIsPhone from '../lib/useIsPhone';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { completeTask } from '../lib/completeTask';
import { leaveDone } from '../lib/leaveDone';
import { celebrate } from '../lib/celebrate';
import { taskTitle, pageLabel } from '../lib/taskText';
import { asSubtasks, subtaskProgress } from '../lib/subtasks';
import { openTask, openTaskMenu, openNewTask, openSections, sendForReview, tasksChanged } from '../lib/events';
import { useProjectSections, sectionOf, sectionColor } from '../lib/sections';
import { moveSection } from '../lib/sectionOrder';
import { useSortable } from '../lib/sortable';
import useTaskDrag from '../lib/taskDrag';
import { useTaskOrder, inTaskOrder, saveTaskOrder } from '../lib/taskOrder';
import { Avatar, Icon, toast, shortDate, fullName, cap } from '../ui';
import TaskDots from './TaskDots';

import './ProjectBoard.css';
import { OwnerSelect } from './AssigneeSelect';
import DatePicker from './DatePicker';
import { setTaskDue } from '../lib/dueDates';
import { assigneesOf, setTaskAssignees } from '../lib/assignees';
import { useCommentImages, taskImageOf } from '../lib/taskImages';
import { thumbUrl, thumbWidth, thumbFailed, useThumbsWorking } from '../lib/thumbs';

/** A card's cover: a copy sized for the card (the original if that fails). */
function Cover({ url }) {
  useThumbsWorking();
  const [failed, setFailed] = useState(false);
  const src = failed ? url : thumbUrl(url, thumbWidth(300));
  return (
    <span className="pb-cover">
      <img
        src={src} alt="" loading="lazy" decoding="async" draggable={false}
        onError={e => {
          if (src !== url && !failed) { setFailed(true); thumbFailed(); return; }
          e.currentTarget.parentElement.hidden = true;
        }}
      />
    </span>
  );
}

export function Card({ t, users, dragProps, onPatch, locked = false, img = null, still, index = 0, col = 0 }) {
  const isPhone = useIsPhone();
  const { done, total } = subtaskProgress(asSubtasks(t.subtasks));
  const page = pageLabel(t.page);
  const isDone = t.status === 'completed';
  return (
    <div
      {...(locked ? {} : dragProps)}
      {...still}
      data-task-id={t.id}
      className={`pb-card ${img ? 'has-cover' : ''} ${isDone ? 'is-done' : ''}`}
      style={{ '--i': Math.min(index, 10), '--ci': col }}
      onClick={() => openTask(t)}
      onContextMenu={(e) => openTaskMenu(e, t)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') openTask(t); }}
    >
      <TaskDots className="is-corner" />
      {img && <Cover url={img} />}
      {page && <span className="pb-page truncate">{page}</span>}
      <span className="pb-title">
        <Icon name={isDone || isPhone ? 'done' : 'circle'} size={15} className={`pb-check ${isDone ? 'is-done' : ''}`} />
        <span>{taskTitle(t)}</span>
      </span>
      {(t.roi === 'high' || t.roi === 'critical') && !isDone && (
        <span className={`pb-prio prio-${t.roi}`}>{cap(t.roi)}</span>
      )}
      <span className="pb-foot">
        <OwnerSelect variant="avatar" users={users} value={assigneesOf(t)} onChange={ids => setTaskAssignees(t, ids, (p) => onPatch(t.id, p))} />
        {!isDone && <DatePicker variant="badge" range placeholder={isPhone ? 'no due date' : undefined} value={t.due_date} start={t.due_start} onChange={(d, s) => setTaskDue(t, d, s, (p) => onPatch(t.id, p))} />}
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

/**
 * Move a task into another section (status) of its project: dropping on
 * Review sends it for review, on Completed completes it (with Undo).
 * Shared by the Board and Gallery views.
 */
export function useMoveTask(tasks, onPatch) {
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  return async (id, status) => {
    const t = tasks.find(x => x.id === id);
    if (!t || t.status === status || (t._review && !t._reviewManual)) return;
    // Review is locked: dropping a card there sends it for review.
    if (status === 'review') { sendForReview(t); return; }
    const before = t.status;
    if (status === 'completed') {
      const me = fullName(profile) || 'Someone';
      celebrate('task', id);
      await leaveDone(id);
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
}

export default function ProjectBoard({ tasks, users, loading, onPatch, projectId }) {
  const { sections, columns: COLUMNS, canEdit } = useProjectSections(projectId);
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  const orders = useTaskOrder(user?.id);
  const boardRef = useWheelOnScrollbar();
  // Columns: drag a header and the others slide aside to make room.
  const colSort = useSortable({
    ids: COLUMNS.map(c => c.key),
    axis: 'x',
    onMove: (from, to, after) => moveSection(user?.id, projectId, COLUMNS, from, to, after),
  });

  const byCol = useMemo(() => {
    const m = Object.fromEntries(COLUMNS.map(c => [c.key, []]));
    tasks.forEach(t => { if (t.status !== 'completed') m[sectionOf(t, sections)].push(t); });
    Object.values(m).forEach(list => list.sort((a, b) => new Date(b.date_received || 0) - new Date(a.date_received || 0)));
    // Then your own order, if you've dragged cards about (lib/taskOrder).
    Object.keys(m).forEach(k => { m[k] = inTaskOrder(m[k], orders[projectId]); });
    return m;
  }, [tasks, COLUMNS, sections, orders, projectId]);

  // Drag a card up or down its column, or into another: the cards around it
  // glide aside to open a slot where it'll land.
  const dragGroups = useMemo(() => COLUMNS.map(c => ({ key: c.key, ids: (byCol[c.key] || []).map(t => t.id) })), [COLUMNS, byCol]);
  const drag = useTaskDrag({
    groups: dragGroups,
    canMove: () => true,
    onDrop: ({ id, from, to, order }) => {
      saveTaskOrder(user?.id, projectId, dragGroups.flatMap(g => (g.key === to ? order : g.ids.filter(x => x !== id))));
      if (from !== to) move(id, to);
    },
  });

  const cols = COLUMNS;
  // A card's picture: the task's own, else the newest one in its comments.
  const open = useMemo(() => tasks.filter(t => t.status !== 'completed'), [tasks]);
  const commentImages = useCommentImages(open);

  const move = useMoveTask(tasks, onPatch);

  // Motion: cards cascade in column by column on first show; after that
  // cards that change place (a move, someone else's edit) glide there.
  const flipRef = useRef(null);
  const setBoard = useCallback((el) => { boardRef(el); flipRef.current = el; }, [boardRef]);
  // Another project's cards show at once rather than all flashing in again.
  const still = useStillOnSwap(open.map(t => t.id));
  useAutoFlip(flipRef, COLUMNS.map(c => `${c.key}=${(byCol[c.key] || []).map(t => t.id).join(',')}`).join('|'));
  const [intro, setIntro] = useState(true);
  useEffect(() => { const id = setTimeout(() => setIntro(false), 1400); return () => clearTimeout(id); }, []);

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
    <div className={`pb ${drag.dragging ? 'is-card-drag' : ''} ${intro ? 'pb-intro' : ''}`} ref={setBoard}>
      {cols.map((c, ci) => {
        const list = byCol[c.key];
        const locked = c.key === 'review';
        return (
          <section
            key={c.key}
            className={`pb-col ${locked ? 'is-review' : ''} ${drag.over === c.key ? 'is-over' : ''} ${colSort.ghost(c.key)}`}
            {...colSort.item(c.key)}
            {...drag.zone(c.key)}
            style={{ animationDelay: `${ci * 40}ms`, '--ci': ci }}
          >
            <header
              className="pb-head is-grab"
              title="Drag to move this section"
              {...colSort.handle(c.key)}
            >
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
              {drag.layout(c.key, list.map(t => t.id)).map((x, i) => { if (x.slot) return <div key="slot" {...drag.slot()} />; const t = list.find(y => y.id === x.id); return (
                <Card
                  key={t.id}
                  still={still(t.id)}
                  t={t}
                  users={users}
                  dragProps={drag.item(t.id, c.key)}
                  onPatch={onPatch}
                  locked={locked && !t._reviewManual}
                  img={taskImageOf(t, commentImages)}
                  index={i}
                  col={ci}
                />
              ); })}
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
