import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { completeTask } from '../lib/completeTask';
import { myFocusRow, addToFocus, removeFromFocus, startTask, dropFromAllFocus } from '../lib/focus';
import { fetchTeamMembers } from '../lib/teams';
import { taskTitle, pageLabel } from '../lib/taskText';
import { OPEN_TASK_MENU, openTask, tasksChanged, queueChanged, sendForReview, taskPatched, queuePatched } from '../lib/events';
import { Avatar, Icon, Menu, MenuSep, ConfirmDialog, toast, fullName, cap } from '../ui';
import { statusInfo } from '../lib/sections';
import { asSubtasks, makeSubtask, sortSubtasks, subtaskProgress } from '../lib/subtasks';
import { assigneesOf } from '../lib/assignees';

const now = () => new Date().toISOString();
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

// One row: icon, label, and the key that does the same thing.
function Item({ icon, children, hint, danger, disabled, onClick }) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`menu-item tcm-item ${danger ? 'is-danger' : ''}`}
      onClick={onClick}
      disabled={disabled}
      data-menu-close=""
    >
      <Icon name={icon} size={16} />
      <span className="truncate" style={{ flex: 1 }}>{children}</span>
      {hint && <span className="tcm-hint">{hint}</span>}
    </button>
  );
}

// Type a subtask and press Enter: it's added and the field clears for the
// next one, so you can add a run without the menu closing.
function AddSubtask({ task, onAdded }) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const { total } = subtaskProgress(task?.subtasks);
  const add = async (e) => {
    e.preventDefault();
    const value = text.trim();
    if (!value || !task || saving) return;
    setSaving(true);
    // Read the latest list first, so a subtask someone else just added survives.
    const { data } = await supabase.from('tasks').select('subtasks').eq('id', task.id).maybeSingle();
    const list = sortSubtasks([...asSubtasks(data ? data.subtasks : task.subtasks), makeSubtask(value, assigneesOf(task))]);
    const { error } = await supabase.from('tasks').update({ subtasks: list, updated_at: now() }).eq('id', task.id);
    setSaving(false);
    if (error) { toast(error.message, { icon: 'alert' }); return; }
    setText('');
    taskPatched(task.id, { subtasks: list });
    onAdded(list);
    tasksChanged();
  };
  return (
    <form className="tcm-sub" onSubmit={add}>
      <Icon name="plus" size={16} />
      <input
        className="tcm-sub-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Add a subtask…"
        aria-label="Add a subtask"
        disabled={!task}
      />
      {text.trim()
        ? <span className="tcm-hint">↵</span>
        : total > 0 && <span className="tcm-hint">{total}</span>}
    </form>
  );
}

/**
 * The right-click menu for any task, anywhere. Mounted once in the shell;
 * rows open it with openTaskMenu(e, task) from lib/events.
 *
 * "Mark complete" credits you by default. Tap people under "Who did it?"
 * to credit someone else (or several), then click it (or press C).
 */
export default function TaskContextMenu() {
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  const [at, setAt] = useState(null);         // { x, y }
  const [task, setTask] = useState(null);
  const [queued, setQueued] = useState(null); // null = still checking
  const [confirmDel, setConfirmDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [members, setMembers] = useState([]);
  const [completedBy, setCompletedBy] = useState([]); // names; defaults to me
  const myName = fullName(profile) || 'Someone';
  const myNameRef = useRef(myName);
  myNameRef.current = myName;
  const userIdRef = useRef(user?.id);
  userIdRef.current = user?.id;

  useEffect(() => {
    let live = true;
    fetchTeamMembers(activeTeamId).then(list => { if (live) setMembers(list); });
    return () => { live = false; };
  }, [activeTeamId]);

  useEffect(() => {
    let seq = 0;
    const onOpen = async (e) => {
      const { task: t, id, x, y } = e.detail || {};
      const mine = ++seq;
      setAt({ x, y });
      setTask(t || null);
      setQueued(null);
      setCompletedBy([myNameRef.current]);
      const taskId = t?.id || id;
      const [{ data: full }, row] = await Promise.all([
        t ? Promise.resolve({ data: t }) : supabase.from('tasks').select('*').eq('id', taskId).maybeSingle(),
        myFocusRow(taskId, userIdRef.current),
      ]);
      if (mine !== seq) return; // a newer right-click took over
      if (!full) { setAt(null); toast('That task no longer exists', { icon: 'alert' }); return; }
      setTask(full);
      setQueued(row ? (row.now ? 'now' : 'next') : false);
    };
    window.addEventListener(OPEN_TASK_MENU, onOpen);
    return () => window.removeEventListener(OPEN_TASK_MENU, onOpen);
  }, []);

  const close = useCallback(() => setAt(null), []);

  // Menu wants an anchor element; a zero-size rect at the cursor stands in.
  const anchorRef = useMemo(() => ({
    current: at && {
      getBoundingClientRect: () => ({ left: at.x, right: at.x, top: at.y, bottom: at.y, width: 0, height: 0 }),
      contains: () => false,
    },
  }), [at]);
  const point = useMemo(() => (at ? { x: at.x, y: at.y } : null), [at]);

  const t = task;
  const done = t?.status === 'completed';
  const canStart = t && !done && queued !== 'now';

  const update = async (patch, message) => {
    const before = Object.fromEntries(Object.keys(patch).map(k => [k, t[k] ?? null]));
    taskPatched(t.id, patch);
    const { error } = await supabase.from('tasks').update({ ...patch, updated_at: now() }).eq('id', t.id);
    if (error) { taskPatched(t.id, before); toast(error.message, { icon: 'alert' }); return; }
    tasksChanged();
    if (message) toast(message);
  };

  const complete = async (names) => {
    const by = names?.length ? names : [myName];
    const before = { status: t.status, completed_by: t.completed_by || null, date_completed: t.date_completed || null };
    close();
    await completeTask({ task: t, completedBy: by, userId: user?.id, teamId: activeTeamId, wasQueued: !!queued });
    toast(by.length === 1 && by[0] === myName ? 'Nice — task completed' : `Completed as ${by.join(', ')}`, {
      action: {
        label: 'Undo',
        onClick: async () => {
          await supabase.from('tasks').update({ ...before, updated_at: now() }).eq('id', t.id);
          tasksChanged();
        },
      },
    });
  };

  const reopen = () => update({ status: 'open', date_completed: null, completed_by: null }, 'Task reopened');

  // Your Now (only yours: someone else's focus doesn't change).
  const start = async () => {
    queuePatched(t.id, { now: true }, t.project_id ?? null);
    const { error } = await startTask({ taskId: t.id, teamId: activeTeamId, userId: user?.id });
    if (error) { toast(error.message, { icon: 'alert' }); return; }
    toast('Started — it’s your Now');
    tasksChanged();
  };

  const toggleQueue = async () => {
    queuePatched(t.id, queued ? null : { now: false });
    if (queued) {
      await removeFromFocus({ taskIds: [t.id], userId: user?.id });
      toast('Removed from your focus');
    } else {
      const { error } = await addToFocus({ taskIds: [t.id], teamId: activeTeamId, userId: user?.id });
      if (error) { toast(error.message, { icon: 'alert' }); return; }
      toast('Added to your Up next');
    }
    queueChanged(); tasksChanged();
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/tasks/${t.id}`);
      toast('Link copied');
    } catch { toast('Couldn’t copy the link', { icon: 'alert' }); }
  };

  const remove = async () => {
    setBusy(true);
    await dropFromAllFocus([confirmDel.id]);
    const { error } = await supabase.from('tasks').delete().eq('id', confirmDel.id);
    setBusy(false);
    setConfirmDel(null);
    if (error) { toast(error.message, { icon: 'alert' }); return; }
    tasksChanged(); queueChanged();
    toast('Task deleted');
  };

  // Toggle who gets credit. Always keep at least one person.
  const pickPerson = (name) => setCompletedBy(prev => (prev.includes(name)
    ? (prev.length > 1 ? prev.filter(n => n !== name) : prev)
    : [...prev, name]));

  // The hints are real: while the menu is open, the keys do what they say.
  const actions = useRef({});
  actions.current = { t, done, canStart, queued, completedBy, complete, reopen, start, toggleQueue, copyLink, close };
  useEffect(() => {
    if (!at) return undefined;
    const onKey = (e) => {
      const a = actions.current;
      if (!a.t) return;
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, [contenteditable="true"]')) return;
      const k = e.key.toLowerCase();
      const run = (fn) => { e.preventDefault(); e.stopPropagation(); a.close(); fn(); };
      if ((e.metaKey || e.ctrlKey) && k === 'l') run(a.copyLink);
      else if (e.metaKey || e.ctrlKey || e.altKey) return;
      else if (k === 'enter') run(() => openTask(a.t));
      else if (k === 's' && a.canStart) run(a.start);
      else if (k === 'q' && a.canStart && a.queued !== null) run(a.toggleQueue);
      else if (k === 'c') run(a.done ? a.reopen : () => a.complete(a.completedBy));
      else if (k === 'r' && !a.done) run(() => sendForReview(a.t));
      else if (k === 'backspace' || k === 'delete') run(() => setConfirmDel(a.t));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [at]);

  const meta = t ? [pageLabel(t.page), statusInfo(t).label, cap(t.roi || 'medium')].filter(Boolean) : [];
  const creditLabel = completedBy.map(n => (n === myName ? 'You' : String(n).split(' ')[0])).join(', ');

  return (
    <>
      <Menu anchorRef={anchorRef} open={!!at} onClose={close} width={340} point={point} className="tcm">
        <div className="tcm-head">
          <div className="tcm-title">{t ? taskTitle(t) : 'Loading…'}</div>
          {meta.length > 0 && <div className="tcm-meta truncate">{meta.join(' · ')}</div>}
        </div>
        <MenuSep />
        <Item icon="arrowUpRight" hint="↵" disabled={!t} onClick={() => openTask(t)}>Open</Item>
        {!done && <AddSubtask task={t} onAdded={(list) => setTask(prev => (prev ? { ...prev, subtasks: list } : prev))} />}
        {canStart && <Item icon="play" hint="S" onClick={start}>Start now</Item>}
        {canStart && (
          <Item icon="queue" hint="Q" disabled={queued === null} onClick={toggleQueue}>
            {queued ? 'Remove from my focus' : 'Add to my focus'}
          </Item>
        )}
        {done ? (
          <Item icon="undo" hint="C" onClick={reopen}>Reopen</Item>
        ) : (
          <div className="tcm-complete">
            <button
              type="button"
              className="menu-item tcm-item tcm-complete-btn"
              disabled={!t}
              onClick={() => complete(completedBy)}
            >
              <span className="tcm-complete-ico"><Icon name="check" size={13} stroke={2.8} /></span>
              <span className="truncate" style={{ flex: 1 }}>Mark complete</span>
              <span className="tcm-hint">C</span>
            </button>
            <div className="tcm-credit">
              <div className="tcm-credit-label">
                Who did it? <span className="tcm-credit-names truncate">{creditLabel}</span>
              </div>
              <div className="tcm-people" role="group" aria-label="Who completed it">
                {(members.length ? members : [profile].filter(Boolean)).map(u => {
                  const name = fullName(u);
                  const on = completedBy.includes(name);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      className={`tcm-chip ${on ? 'is-on' : ''}`}
                      title={name}
                      aria-pressed={on}
                      disabled={!t}
                      onClick={() => pickPerson(name)}
                    >
                      <Avatar person={u} size={20} />
                      <span className="truncate">{name === myName ? 'You' : String(name).split(' ')[0]}</span>
                      {on && <Icon name="check" size={12} stroke={2.8} className="tcm-chip-check" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
        {!done && <Item icon="eye" hint="R" disabled={!t} onClick={() => sendForReview(t)}>Ready for review</Item>}
        <MenuSep />
        <Item icon="link" hint={IS_MAC ? '⌘L' : 'Ctrl L'} disabled={!t} onClick={copyLink}>Copy link</Item>
        <Item icon="trash" hint="⌫" danger disabled={!t} onClick={() => setConfirmDel(t)}>Delete</Item>
      </Menu>
      {confirmDel && (
        <ConfirmDialog
          title="Delete this task?"
          text={`“${taskTitle(confirmDel)}” will be gone for everyone on the team. This can’t be undone.`}
          confirmLabel="Delete"
          danger
          busy={busy}
          onConfirm={remove}
          onClose={() => setConfirmDel(null)}
        />
      )}
    </>
  );
}
