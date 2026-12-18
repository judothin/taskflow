import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { openTask, tasksChanged, TASKS_CHANGED } from '../lib/events';
import { taskTitle, taskBodyHtml, htmlToText, pageLabel } from '../lib/taskText';
import { asSubtasks, makeSubtask, sortSubtasks, subtaskProgress, setSubtaskDone, setSubtaskAssignees, setSubtaskDue } from '../lib/subtasks';
import { assigneesOf } from '../lib/assignees';
import { useTeam } from '../context/TeamContext';
import { fetchTeamMembers } from '../lib/teams';
import AssigneeSelect from './AssigneeSelect';
import useSubtaskDrag from '../lib/useSubtaskDrag';
import DoneSubsToggle from './DoneSubsToggle';
import { toggleFold, withClass, hiding } from '../lib/fold';
import { Icon, SheetLabel, toast, cap, STATUS_LABEL } from '../ui';
import { useAuth } from '../context/AuthContext';
import { subtaskMenu } from '../lib/subtaskMenu';
import SubtaskRename from './SubtaskRename';
import DatePicker from './DatePicker';
import { setTaskDue } from '../lib/dueDates';
import './ReviewTask.css';
import { finishSubtask } from '../lib/leaveDone';

const isUrl = (s) => /^https?:\/\//i.test((s || '').trim());

/**
 * The task a review post came from, inside the post's sheet: what it is,
 * the problem, and its subtasks, which reviewers and the author can tick
 * off and add to right here. Changes save straight to the task.
 */
export default function ReviewTask({ taskId }) {
  const { user } = useAuth();
  const [renaming, setRenaming] = useState(null); // subtask id being renamed
  const [task, setTask] = useState(null);
  const [missing, setMissing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState('');
  const [draftWho, setDraftWho] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const inputRef = useRef(null);
  const problemRef = useRef(null);
  const subsRef = useRef(null);
  const { activeTeamId } = useTeam();
  const [users, setUsers] = useState([]);
  useEffect(() => {
    let live = true;
    if (activeTeamId) fetchTeamMembers(activeTeamId).then(m => { if (live) setUsers(m || []); });
    return () => { live = false; };
  }, [activeTeamId]);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('tasks').select('*').eq('id', taskId).maybeSingle();
    if (error || !data) { setMissing(true); return; }
    setMissing(false);
    setTask(data);
  }, [taskId]);

  useEffect(() => {
    load();
    window.addEventListener(TASKS_CHANGED, load);
    return () => window.removeEventListener(TASKS_CHANGED, load);
  }, [load]);

  const subtasks = useMemo(() => asSubtasks(task?.subtasks), [task]);
  const saveRef = useRef(null);
  const subDrag = useSubtaskDrag(subtasks, (next) => saveRef.current?.(next));
  const problem = useMemo(() => (task ? htmlToText(taskBodyHtml(task)).trim() : ''), [task]);

  if (missing) {
    return (
      <section className="rv-sec rt">
        <SheetLabel>Task</SheetLabel>
        <p className="t-3">The task this review was for has been deleted.</p>
      </section>
    );
  }
  if (!task) {
    return (
      <section className="rv-sec rt">
        <SheetLabel>Task</SheetLabel>
        <div className="skel rt-skel" />
      </section>
    );
  }

  const { done, total, pct } = subtaskProgress(subtasks);
  const long = problem.length > 360 || problem.split('\n').length > 5;

  // Save a new subtask list; show it at once and put it back if the save fails.
  const save = async (next) => {
    const before = task.subtasks;
    setTask(t => ({ ...t, subtasks: next }));
    const { error } = await supabase.from('tasks')
      .update({ subtasks: next, updated_at: new Date().toISOString() }).eq('id', task.id);
    if (error) {
      setTask(t => ({ ...t, subtasks: before }));
      toast(error.message, { icon: 'alert' });
      return;
    }
    tasksChanged();
  };
  saveRef.current = save;
  const toggleNow = (id) => save(sortSubtasks(subtasks.map(s => (s.id === id ? setSubtaskDone(s, !s.done) : s))));
  // Ticking one off plays it out first (finishSubtask), then saves from the
  // latest list, since other ticks may have landed meanwhile.
  const latestToggle = useRef(toggleNow);
  latestToggle.current = toggleNow;
  const toggle = (id, e) => {
    const s = subtasks.find(x => x.id === id);
    if (s && !s.done && !showDone && e) finishSubtask(e.currentTarget, () => latestToggle.current(id));
    else toggleNow(id);
  };
  const remove = (id) => save(subtasks.filter(s => s.id !== id));
  const assign = (id, ids) => save(subtasks.map(s => (s.id === id ? setSubtaskAssignees(s, ids) : s)));
  const draftPeople = draftWho ?? assigneesOf(task);
  const add = (e) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    // New ones go below the open ones, above anything already ticked off.
    save(sortSubtasks([...subtasks, makeSubtask(text, draftPeople)]));
    inputRef.current?.focus();
  };

  return (
    <section className="rv-sec rt">
      <div className="rt-card">
        <div className="rt-head">
          <button type="button" className="rt-title" onClick={() => openTask(task)}>{taskTitle(task)}</button>
          <button type="button" className="btn btn-ghost btn-sm rt-open" onClick={() => openTask(task)}>
            Open task <Icon name="arrowUpRight" size={12} />
          </button>
        </div>
        <div className="rt-meta t-3">
          <span className={`dot dot-${task.status}`} />
          <span>{STATUS_LABEL[task.status] || cap(task.status)}</span>
          <span className="sep">·</span>
          <span className={`prio prio-${task.roi}`}>{cap(task.roi || 'medium')}</span>
          {task.status !== 'completed' && (
            <>
              <span className="sep">·</span>
              <DatePicker variant="badge" range value={task.due_date} start={task.due_start} onChange={(d, s) => setTaskDue(task, d, s, (p) => setTask(t => ({ ...t, ...p })))} />
            </>
          )}
          {task.page && (
            <>
              <span className="sep">·</span>
              {isUrl(task.page)
                ? <a href={task.page} target="_blank" rel="noreferrer" className="rt-page truncate">{pageLabel(task.page)}</a>
                : <span className="truncate">{pageLabel(task.page)}</span>}
            </>
          )}
        </div>

        {problem && (
          <>
            <p ref={problemRef} className={`rt-problem ${long && !expanded ? 'is-clamped' : ''}`}>{problem}</p>
            {long && (
              <button type="button" className="rt-more" onClick={() => toggleFold(problemRef.current, expanded, setExpanded, { closed: withClass('is-clamped') })}>
                {expanded ? 'Show less' : 'Show more'}
              </button>
            )}
          </>
        )}

        <div ref={subsRef} className="rt-subs">
          <div className="rt-subs-head">
            <span className="rt-subs-label">Subtasks</span>
            {total > 0 && (
              <>
                <span className="rt-track"><span className="rt-fill" style={{ width: `${pct}%` }} /></span>
                <span key={done} className="mono rt-count bump">{done}/{total}</span>
              </>
            )}
          </div>
          {total > 0 && (
            <ul className="rt-list">
              {subtasks.filter(s => !s.done || showDone).map(s => (
                <li
                  key={s.id} {...subDrag.row(s)} className={`rt-row ${s.done ? 'is-done' : ''} ${s.due_date ? 'has-due' : ''} ${subDrag.row(s).className}`}
                  onContextMenu={(e) => subtaskMenu(e, s, { list: subtasks, save, uid: user?.id, onRename: () => setRenaming(s.id) })}
                >
                  <span className="grip sub-grip rt-grip" {...subDrag.grip(s)}><Icon name="grip" size={13} stroke={2.4} /></span>
                  {renaming === s.id ? (
                    <span className="sub-rename-row">
                      <input type="checkbox" className="check" checked={s.done} onChange={(e) => toggle(s.id, e)} />
                      <SubtaskRename text={s.text} onSave={(text) => save(subtasks.map(x => (x.id === s.id ? { ...x, text } : x)))} onDone={() => setRenaming(null)} />
                    </span>
                  ) : (
                    <label>
                      <input type="checkbox" className="check" checked={s.done} onChange={(e) => toggle(s.id, e)} />
                      <span>{s.text}</span>
                    </label>
                  )}
                  <span className="rt-who"><DatePicker variant="badge" compact value={s.due_date || null} completed={s.done} onChange={d => save(subtasks.map(x => (x.id === s.id ? setSubtaskDue(x, d) : x)))} /><AssigneeSelect multi variant="avatar" users={users} value={s.assignee_ids} onChange={ids => assign(s.id, ids)} /></span>
                  <button type="button" className="rt-x" onClick={() => remove(s.id)} aria-label={`Remove “${s.text}”`} title="Remove">
                    <Icon name="x" size={12} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <DoneSubsToggle count={done} open={showDone} onToggle={() => toggleFold(subsRef.current, showDone, setShowDone, { closed: hiding('.is-done'), rows: '.is-done' })} />
          <form className={`rt-add sub-add ${draft ? 'has-text' : ''}`} onSubmit={add}>
            <Icon name="plus" size={14} />
            <input
              ref={inputRef}
              className="rt-add-input"
              value={draft}
              onChange={e => setDraft(e.target.value)}
              placeholder="Add a subtask"
              aria-label="Add a subtask"
            />
            <AssigneeSelect multi variant="avatar" users={users} value={draftPeople} onChange={(ids) => { setDraftWho(ids); setTimeout(() => inputRef.current?.focus(), 30); }} />
          </form>
        </div>
      </div>
    </section>
  );
}
