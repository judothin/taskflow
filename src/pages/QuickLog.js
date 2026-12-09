import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { fetchTeamMembers } from '../lib/teams';
import { awardTaskCreatedXp, awardTaskCompletedXp } from '../lib/xp';
import { tasksChanged, taskPatched, openTask } from '../lib/events';
import { asSubtasks, makeSubtask, setSubtaskDone, sortSubtasks } from '../lib/subtasks';
import { taskTitle } from '../lib/taskText';
import FeedbackEditor from '../components/FeedbackEditor';
import useDraft from '../lib/useDraft';
import { defaultProjectId } from '../lib/projects';
import {
  Sheet, Icon, Avatar, Segmented, SheetLabel, CheckRow, toast, fullName, ROIS, COMPLEXITIES,
  Menu, MenuItem, MenuLabel, useMenu, useEscapeStack,
} from '../ui';
import ModalPortal from '../components/ModalPortal';
import './QuickLog.css';

// ══════════════════════════════════════════════════════════════
// Quick log — something already done that was never tracked.
// Opened by the 'open-quick-log' event / the "q" shortcut; GlobalShortcuts
// mounts <QuickLogModal onClose />. It opens as a one-line box (say what you
// did, optionally a link, Enter); "More details" swaps it for the full sheet
// with what's typed carried over. QuickLogForm is the full form without the
// sheet around it, for embedding. Pick a task ("Log to") and what you did
// goes on it as a ticked subtask instead of becoming a task of its own.
// ══════════════════════════════════════════════════════════════

const escapeHtml = (s) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plain = (html) => (html || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
// The `title` column is newer than some databases: an insert naming it
// fails there, and we retry with the title folded into the description.
const missingTitleColumn = (err) => /title/i.test(err?.message || '') && /column|schema/i.test(err?.message || '');

function useQuickLog({ onLogged }) {
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  const myName = fullName(profile);
  const [members, setMembers] = useState(null);
  // What's typed is kept as a draft until it's logged (lib/useDraft).
  const [d, setD, draft] = useDraft('quick-log', { title: '', page: '', feedback: '', roi: 'medium', complexity: 'medium' });
  const field = (k) => (v) => setD(prev => ({ ...prev, [k]: typeof v === 'function' ? v(prev[k]) : v }));
  const { title, page, feedback, roi, complexity } = d;
  const setTitle = field('title');
  const setPage = field('page');
  const setFeedback = field('feedback');
  const setRoi = field('roi');
  const setComplexity = field('complexity');
  const [completedBy, setCompletedBy] = useState(myName ? [myName] : []);
  const [another, setAnother] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [errorKey, setErrorKey] = useState(0);
  const [editorKey, setEditorKey] = useState(0);
  const [count, setCount] = useState(0);
  // The task this goes on as a done subtask: { id, title }, or null for a
  // task of its own. Kept between logs, like the page and people.
  const [parent, setParent] = useState(null);

  useEffect(() => {
    if (!activeTeamId) return;
    fetchTeamMembers(activeTeamId).then(m => setMembers(m || []));
  }, [activeTeamId]);
  // The profile can arrive after the sheet opens.
  useEffect(() => { if (myName) setCompletedBy(prev => (prev.length ? prev : [myName])); }, [myName]);

  const togglePerson = (name) =>
    setCompletedBy(prev => (prev.includes(name) ? prev.filter(n => n !== name) : [...prev, name]));

  const fail = (msg) => { setError(msg); setErrorKey(k => k + 1); };

  const submit = async () => {
    if (saving) return false;
    if (!title.trim()) { fail('Say what you finished.'); return false; }
    if (!completedBy.length) { fail('Pick at least one person who completed it.'); return false; }

    setSaving(true);
    setError('');
    if (parent) return addAsSubtask();
    const now = new Date().toISOString();
    const who = completedBy.join(', ');
    const body = plain(feedback) ? feedback : '';
    const row = {
      team_id: activeTeamId,
      title: title.trim(),
      page: page.trim(),
      feedback: body,
      noticed_by: who,
      completed_by: who,
      status: 'completed',
      roi,
      complexity,
      date_received: now,
      date_completed: now,
      updated_at: now,
      created_by: user?.id || null,
    };
    const projectId = defaultProjectId(activeTeamId);
    if (projectId) row.project_id = projectId;
    let { error: err } = await supabase.from('tasks').insert(row);
    if (err && missingTitleColumn(err)) {
      const { title: t, ...rest } = row;
      ({ error: err } = await supabase.from('tasks').insert({ ...rest, feedback: `<p>${escapeHtml(t)}</p>${body}` }));
    }
    setSaving(false);
    if (err) { fail(err.message); return false; }

    // One after the other: each award reads XP and writes it back.
    (async () => {
      await awardTaskCreatedXp(user?.id);
      await awardTaskCompletedXp(user?.id, complexity, { roi });
    })().catch(() => {});
    tasksChanged();
    setCount(c => c + 1);

    // Keep the page and people (often several logs for one area); clear
    // what was done.
    draft.clear({ ...d, title: '', feedback: '' });
    setEditorKey(k => k + 1);
    onLogged?.(row);
    return true;
  };

  // A ticked subtask on the picked task, with the people who did it on it.
  // Read the task fresh so subtasks added since the picker opened are kept.
  async function addAsSubtask() {
    const text = title.trim();
    const ids = (members || []).filter(m => completedBy.includes(fullName(m))).map(m => m.id);
    const { data: t, error: readErr } = await supabase.from('tasks').select('id, subtasks').eq('id', parent.id).single();
    if (readErr) { setSaving(false); fail(readErr.message); return false; }
    const now = new Date().toISOString();
    const subtasks = sortSubtasks([...asSubtasks(t.subtasks), setSubtaskDone(makeSubtask(text, ids), true)]);
    const { error: err } = await supabase.from('tasks').update({ subtasks, updated_at: now }).eq('id', parent.id);
    setSaving(false);
    if (err) { fail(err.message); return false; }
    taskPatched(parent.id, { subtasks, updated_at: now });
    tasksChanged();
    setCount(c => c + 1);
    draft.clear({ ...d, title: '', feedback: '' });
    setEditorKey(k => k + 1);
    onLogged?.({ title: text, parent });
    return true;
  }

  return {
    parent, setParent, activeTeamId,
    members, myName, title, setTitle, page, setPage, feedback, setFeedback, completedBy, togglePerson,
    roi, setRoi, complexity, setComplexity, another, setAnother, saving, error, errorKey, editorKey, count, submit,
  };
}

// ── Pieces shared by the sheet and the bare form ─────────────
// "Log to": a task of its own, or a subtask on an open task (searchable).
function TaskPick({ f, className = 'qlp-by' }) {
  const menu = useMenu();
  const [tasks, setTasks] = useState(null);
  const [q, setQ] = useState('');
  const searchRef = useRef(null);
  const { activeTeamId } = f;
  // The menu is placed after it mounts, so focus once it's on screen.
  useEffect(() => {
    if (!menu.open) return undefined;
    const id = setTimeout(() => searchRef.current?.focus(), 30);
    return () => clearTimeout(id);
  }, [menu.open]);
  useEffect(() => {
    if (!menu.open || !activeTeamId) return undefined;
    let live = true;
    setQ('');
    supabase.from('tasks').select('id, title, feedback, page, status, updated_at')
      .eq('team_id', activeTeamId).neq('status', 'completed')
      .order('updated_at', { ascending: false }).limit(400)
      .then(({ data }) => { if (live) setTasks((data || []).map(t => ({ id: t.id, title: taskTitle(t), page: t.page || '' }))); });
    return () => { live = false; };
  }, [menu.open, activeTeamId]);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/s+/).filter(Boolean);
    return (tasks || []).filter(t => words.every(w => `${t.title} ${t.page}`.toLowerCase().includes(w))).slice(0, 40);
  }, [tasks, q]);
  f.pickOpen = menu.open;
  const pick = (t) => { f.setParent(t); menu.close(); };
  return (
    <>
      <button ref={menu.anchorRef} type="button" className={`${className} ql-pick ${f.parent ? 'is-on' : ''}`} onClick={menu.toggle}
        title="Log it as its own task, or as a done subtask on a task">
        {f.parent
          ? <>to <b className="truncate">{f.parent.title}</b></>
          : <>as <b>a new task</b></>}
        <Icon name="chevronDown" size={12} />
      </button>
      <Menu {...menu.props} width={340} className="ql-pick-menu">
        <input
          ref={searchRef}
          className="ql-pick-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && shown[0]) { e.preventDefault(); pick(shown[0]); } }}
          placeholder="Find a task to add it to…"
          aria-label="Find a task"
        />
        <MenuItem icon="plus" checked={!f.parent} onClick={() => pick(null)}>A new task (completed)</MenuItem>
        <MenuLabel>As a done subtask on</MenuLabel>
        <div className="ql-pick-list">
          {tasks === null ? <div className="ql-pick-empty">Loading…</div>
            : shown.length === 0 ? <div className="ql-pick-empty">No open tasks match.</div>
              : shown.map(t => (
                <MenuItem key={t.id} checked={f.parent?.id === t.id} onClick={() => pick(t)}>{t.title}</MenuItem>
              ))}
        </div>
      </Menu>
    </>
  );
}

function MainFields({ f, titleRef }) {
  const grow = (el) => { if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; } };
  return (
    <>
      <textarea
        ref={(el) => { if (titleRef) titleRef.current = el; grow(el); }}
        className="title-input ql-title"
        rows={1}
        placeholder="What did you finish?"
        value={f.title}
        onChange={(e) => { f.setTitle(e.target.value); grow(e.target); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) e.preventDefault(); }}
        aria-label="What did you finish?"
      />
      {!f.parent && (<>
      <label className="link-field ql-page">
        <Icon name="link" size={15} />
        <input
          value={f.page}
          onChange={(e) => f.setPage(e.target.value)}
          placeholder="Link or page, e.g. Checkout or https://example.com/page (optional)"
          aria-label="Page or area"
        />
      </label>
      <div className="ql-body">
        <FeedbackEditor
          key={f.editorKey}
          value={f.feedback}
          onChange={f.setFeedback}
          placeholder="Any detail worth keeping — what changed, where, anything to remember… (optional)"
        />
      </div>
      </>)}
    </>
  );
}

function People({ f }) {
  if (f.members === null) {
    return (
      <div className="ql-people">
        {[0, 1, 2].map(i => <div key={i} className="skel ql-person-skel" />)}
      </div>
    );
  }
  if (!f.members.length) return <p className="ql-hint">No team members found.</p>;
  return (
    <div className="ql-people stagger">
      {f.members.map(m => {
        const name = fullName(m);
        const on = f.completedBy.includes(name);
        return (
          <button key={m.id} type="button" className={`ql-person ${on ? 'is-on' : ''}`} onClick={() => f.togglePerson(name)} aria-pressed={on}>
            <Avatar person={m} size={26} />
            <span className="truncate ql-person-name">{name}{name === f.myName && <span className="t-3"> · you</span>}</span>
            <span className={`check-round ${on ? 'is-on' : ''}`} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

function Choices({ f }) {
  return (
    <>
      <div>
        <SheetLabel>ROI</SheetLabel>
        <Segmented value={f.roi} onChange={f.setRoi} options={ROIS} ariaLabel="ROI" />
      </div>
      <div>
        <SheetLabel>Complexity</SheetLabel>
        <Segmented value={f.complexity} onChange={f.setComplexity} options={COMPLEXITIES} ariaLabel="Complexity" />
      </div>
    </>
  );
}

function ErrorLine({ f }) {
  if (!f.error) return null;
  return (
    <div key={f.errorKey} className="notice notice-error wiggle ql-error" role="alert">
      <Icon name="alert" size={15} />{f.error}
    </div>
  );
}

/** The form with no sheet around it. */
export function QuickLogForm({ onLogged }) {
  const f = useQuickLog({ onLogged });
  return (
    <form className="ql-form" onSubmit={(e) => { e.preventDefault(); f.submit(); }}>
      {f.count > 0 && (
        <div key={f.count} className="notice notice-ok ql-ok">
          <Icon name="check" size={15} />
          {f.count === 1 ? 'Logged as completed.' : `${f.count} tasks logged as completed.`}
        </div>
      )}
      <div className="ql-log-to"><span className="t-3">Log</span><TaskPick f={f} /></div>
      <MainFields f={f} />
      <div>
        <SheetLabel>Completed by</SheetLabel>
        <People f={f} />
      </div>
      {!f.parent && <Choices f={f} />}
      <ErrorLine f={f} />
      <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={f.saving}>
        {f.saving ? <span className="spinner" /> : 'Log as completed'}
      </button>
    </form>
  );
}

/** The one-line box: what you did, an optional link, Enter. */
function QuickLogPop({ f, titleRef, onClose, onMore, onSubmit }) {
  const people = useMenu();
  useEscapeStack(() => { if (!people.open && !f.pickOpen) onClose(); });
  const grow = (el) => { if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 180)}px`; } };
  const by = f.completedBy.length === 0 ? 'nobody'
    : f.completedBy.length > 1 ? `${f.completedBy.length} people`
      : f.completedBy[0] === f.myName ? 'you' : f.completedBy[0].split(' ')[0];

  return (
    <ModalPortal onDismiss={onClose} lockScroll={false}>
      <div className="qlp-overlay" onMouseDown={onClose} />
      <div className="qlp" role="dialog" aria-label="Quick log">
        <div className="qlp-row">
          <span className="qlp-ico"><Icon name="check" size={15} stroke={2.6} /></span>
          <textarea
            ref={(el) => { titleRef.current = el; grow(el); }}
            className="qlp-in"
            rows={1}
            maxLength={2000}
            placeholder="What did you finish?"
            value={f.title}
            onChange={(e) => { f.setTitle(e.target.value); grow(e.target); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSubmit(); } }}
            aria-label="What did you finish?"
            disabled={f.saving}
          />
          <button type="button" className="qlp-more" onClick={onMore} title="Open the full form, with what you've typed">More details</button>
        </div>
        {!f.parent && (
        <label className="qlp-link">
          <Icon name="link" size={15} />
          <input
            value={f.page}
            onChange={(e) => f.setPage(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onSubmit(); } }}
            placeholder="Link or page, e.g. https://example.com/contact (optional)"
            aria-label="Link or page (optional)"
            spellCheck={false}
          />
        </label>
        )}
        {f.error && <div key={f.errorKey} className="qlp-err wiggle" role="alert">{f.error}</div>}
        <div className="qlp-foot">
          <button ref={people.anchorRef} type="button" className="qlp-by" onClick={people.toggle} title="Who did it">
            by <b>{by}</b><Icon name="chevronDown" size={12} />
          </button>
          <Menu {...people.props} width={240}>
            <MenuLabel>Completed by</MenuLabel>
            {(f.members || []).map(m => {
              const name = fullName(m);
              return (
                <MenuItem key={m.id} keepOpen checked={f.completedBy.includes(name)} onClick={() => f.togglePerson(name)}>
                  {name}{name === f.myName ? ' (you)' : ''}
                </MenuItem>
              );
            })}
          </Menu>
          <TaskPick f={f} />
          {f.count > 0 && <span key={f.count} className="qlp-count bump">{f.count} logged</span>}
          <span className="spacer" />
          <label className="qlp-another" title="Keep the box open after logging, to log several in a row">
            <input type="checkbox" className="switch" checked={f.another} onChange={(e) => f.setAnother(e.target.checked)} />
            Log another
          </label>
          <span className="qlp-keys hide-phone">
            {f.saving ? <span className="spinner" /> : <><kbd>↵</kbd> log <span className="qlp-dot">·</span> <kbd>⇧↵</kbd> new line</>}
          </span>
        </div>
      </div>
    </ModalPortal>
  );
}

export default function QuickLogModal({ onClose }) {
  const navigate = useNavigate();
  const titleRef = useRef(null);
  const anotherRef = useRef(false);
  const onLogged = useCallback((row) => {
    if (row.parent) {
      toast(`Added to “${row.parent.title.slice(0, 40)}” as done`, {
        action: { label: 'Open', onClick: () => openTask(row.parent.id) },
      });
      return;
    }
    toast(anotherRef.current ? `Logged “${row.title.slice(0, 40)}”` : 'Logged as completed', {
      action: { label: 'View', onClick: () => navigate('/completed') },
    });
  }, [navigate]);
  const f = useQuickLog({ onLogged });
  anotherRef.current = f.another;

  const [full, setFull] = useState(false);
  useEffect(() => { setTimeout(() => titleRef.current?.focus(), 60); }, [full]);

  const submit = async () => {
    const ok = await f.submit();
    if (!ok) return;
    if (f.another) titleRef.current?.focus();
    else onClose();
  };

  if (!full) {
    return (
      <QuickLogPop
        f={f}
        titleRef={titleRef}
        onClose={onClose}
        onMore={() => setFull(true)}
        onSubmit={submit}
      />
    );
  }

  return (
    <Sheet
      eyebrow={<>Quick log{f.count > 0 && <span key={f.count} className="t-4 bump">· {f.count} logged</span>}</>}
      onClose={onClose}
      onSubmit={submit}
      mainClassName="ql-main"
      aside={(
        <>
          <div>
            <SheetLabel sub="A new task, or a done subtask on one">Log to</SheetLabel>
            <TaskPick f={f} className="btn btn-sm ql-pick-btn" />
          </div>
          <div>
            <SheetLabel sub="Everyone picked shares the credit">Completed by</SheetLabel>
            <People f={f} />
          </div>
          {!f.parent && <Choices f={f} />}
          <div className="sheet-aside-sep" />
          <CheckRow
            checked={f.another}
            onChange={f.setAnother}
            title="Log another"
            desc="Keep this open and reuse the page + people"
          />
        </>
      )}
      footer={(
        <>
          <span className="sheet-foot-note hide-phone">{f.parent ? 'Added as a ticked subtask, stamped now' : 'Lands in Completed, stamped now'}</span>
          <span className="spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={f.saving}>
            {f.saving ? <span className="spinner" /> : <>Log as completed <span className="kbd">⌘↵</span></>}
          </button>
        </>
      )}
    >
      <MainFields f={f} titleRef={titleRef} />
      <ErrorLine f={f} />
    </Sheet>
  );
}
