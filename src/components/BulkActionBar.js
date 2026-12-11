import { fetchMyFocus, addToFocus, startTask, dropFromAllFocus, promoteNext } from '../lib/focus';
import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabase';
import { useTeam } from '../context/TeamContext';
import { useAuth } from '../context/AuthContext';
import { awardTaskCompletedXp } from '../lib/xp';
import { Avatar, Icon, Dialog, ConfirmDialog, fullName } from '../ui';
import './BulkActionBar.css';
import { celebrate } from '../lib/celebrate';
import { leaveDone } from '../lib/leaveDone';

const now = () => new Date().toISOString();

// Portal straight to <body> so the fixed bar escapes any ancestor transform/
// overflow, but WITHOUT the scroll-lock that ModalPortal imposes — the page
// must stay scrollable while a selection is active.
function BarPortal({ children }) {
  const elRef = useRef(null);
  if (!elRef.current) {
    elRef.current = document.createElement('div');
    elRef.current.className = 'bulk-bar-portal';
  }
  useEffect(() => {
    const el = elRef.current;
    document.body.appendChild(el);
    return () => { if (el.parentNode) el.parentNode.removeChild(el); };
  }, []);
  return createPortal(children, elRef.current);
}

// Floating action bar while tasks are selected: queue, complete or delete
// them all at once.
export default function BulkActionBar({ selectedTasks = [], users = [], onChanged, onClear, onExit }) {
  const { activeTeamId } = useTeam();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [completedBy, setCompletedBy] = useState([]);
  const popoverRef = useRef(null);

  const count = selectedTasks.length;

  // Reset transient UI whenever the selection changes out from under us.
  useEffect(() => {
    setConfirmDelete(false);
    setCompleteOpen(false);
    setCompletedBy([]);
  }, [count]);


  if (count === 0) return null;

  const queueableCount = selectedTasks.filter(t => t.status !== 'completed').length;
  const completableCount = selectedTasks.filter(t => t.status !== 'completed').length;

  const finish = () => { onClear?.(); onChanged?.(); };

  // ── Add to your focus ─────────────────────────────────────
  // If you've nothing on Now, the first one becomes your Now and the rest
  // join your Up next; otherwise they all join the end of Up next.
  const handleQueue = async () => {
    if (busy) return;
    const queueable = selectedTasks.filter(t => t.status !== 'completed');
    if (!queueable.length) return;
    setBusy(true);
    // Per project: where you've no Now yet, the first one becomes it.
    const mine = await fetchMyFocus(activeTeamId, user?.id);
    const nowIds = new Set(mine.filter(r => r.now).map(r => r.task_id));
    const nowProjects = new Set();
    const { data: nowRows } = nowIds.size
      ? await supabase.from('tasks').select('project_id').in('id', [...nowIds])
      : { data: [] };
    (nowRows || []).forEach(r => nowProjects.add(r.project_id ?? null));
    const rest = [];
    for (const t of queueable) {
      const pid = t.project_id ?? null;
      if (!nowProjects.has(pid)) {
        nowProjects.add(pid);
        await startTask({ taskId: t.id, teamId: activeTeamId, userId: user?.id });
      } else rest.push(t);
    }
    await addToFocus({ taskIds: rest.map(t => t.id), teamId: activeTeamId, userId: user?.id });
    window.dispatchEvent(new CustomEvent('tasks-changed'));
    setBusy(false);
    finish();
  };

  // ── Complete ──────────────────────────────────────────────
  const togglePerson = (name) => {
    setCompletedBy(prev => prev.includes(name) ? prev.filter(n => n !== name) : [...prev, name]);
  };

  const handleComplete = async () => {
    if (busy || !completedBy.length) return;
    const completable = selectedTasks.filter(t => t.status !== 'completed');
    if (!completable.length) { setCompleteOpen(false); return; }
    setBusy(true);
    const ids = completable.map(t => t.id);
    ids.forEach(id => celebrate('task', id));
    await Promise.all(ids.map(id => leaveDone(id)));
    await supabase.from('tasks').update({
      status: 'completed',
      completed_by: completedBy.join(', '),
      date_completed: now(),
      updated_at: now(),
    }).in('id', ids);

    // Sequential (not forEach) so per-user XP + first-of-day bonuses
    // accumulate correctly instead of racing on the same user_levels row.
    for (const t of completable) {
      await awardTaskCompletedXp(user?.id, t.complexity, { roi: t.roi, status: t.status, wasQueued: t.status === 'in_progress' });
    }
    // Done leaves everyone's focus; if one was your Now, your next moves up.
    const mine = await fetchMyFocus(activeTeamId, user?.id);
    const nowProjects = new Set(completable.filter(t => mine.some(r => r.now && r.task_id === t.id)).map(t => t.project_id ?? null));
    await dropFromAllFocus(ids);
    for (const projectId of nowProjects) {
      await promoteNext({ teamId: activeTeamId, userId: user?.id, projectId });
    }
    window.dispatchEvent(new CustomEvent('queue-changed'));

    window.dispatchEvent(new CustomEvent('tasks-changed'));
    setBusy(false);
    setCompleteOpen(false);
    setCompletedBy([]);
    finish();
  };

  // ── Delete ────────────────────────────────────────────────
  const handleDelete = async () => {
    if (busy) return;
    setBusy(true);
    const ids = selectedTasks.map(t => t.id);
    await dropFromAllFocus(ids);
    await supabase.from('tasks').delete().in('id', ids);
    window.dispatchEvent(new CustomEvent('queue-changed'));
    window.dispatchEvent(new CustomEvent('tasks-changed'));
    setBusy(false);
    setConfirmDelete(false);
    finish();
  };

  return (
    <BarPortal>
      <div className="bulk-bar" role="toolbar" aria-label="Bulk actions">
        <span className="bulk-count"><b key={count} className="bump">{count}</b> selected</span>
        <span className="bulk-sep" />
        <button type="button" className="bulk-btn" onClick={handleQueue} disabled={busy || queueableCount === 0}>
          <Icon name="queue" size={15} /><span className="hide-phone">Add to queue</span>
        </button>
        <button type="button" className="bulk-btn" onClick={() => setCompleteOpen(true)} disabled={busy || completableCount === 0}>
          <Icon name="check" size={15} /><span className="hide-phone">Complete</span>
        </button>
        <button type="button" className="bulk-btn bulk-danger" onClick={() => setConfirmDelete(true)} disabled={busy}>
          <Icon name="trash" size={15} /><span className="hide-phone">Delete</span>
        </button>
        <span className="bulk-sep" />
        <button type="button" className="bulk-btn" onClick={onExit || onClear} aria-label="Clear selection"><Icon name="x" size={15} /></button>
      </div>

      {completeOpen && (
        <Dialog
          title={`Complete ${completableCount} task${completableCount === 1 ? '' : 's'}`}
          text="Who completed them?"
          onClose={() => { setCompleteOpen(false); setCompletedBy([]); }}
          footer={(
            <>
              <button type="button" className="btn btn-ghost" onClick={() => { setCompleteOpen(false); setCompletedBy([]); }}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={handleComplete} disabled={busy || !completedBy.length}>
                {busy ? <span className="spinner" /> : 'Mark complete'}
              </button>
            </>
          )}
        >
          <div className="bulk-people stagger" ref={popoverRef}>
            {users.map(u => {
              const name = fullName(u);
              const on = completedBy.includes(name);
              return (
                <button key={u.id} type="button" className={`bulk-person ${on ? 'is-on' : ''}`} onClick={() => togglePerson(name)}>
                  <Avatar person={u} size={28} />
                  <span className="truncate" style={{ flex: 1 }}>{name}</span>
                  <span className={`check-round ${on ? 'is-on' : ''}`} />
                </button>
              );
            })}
          </div>
        </Dialog>
      )}
      {confirmDelete && (
        <ConfirmDialog
          title={`Delete ${count} task${count === 1 ? '' : 's'}?`}
          text="They’re removed for the whole team. This can’t be undone."
          confirmLabel="Delete"
          danger busy={busy}
          onConfirm={handleDelete}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </BarPortal>
  );
}
