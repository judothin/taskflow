import React, { useRef, useState } from 'react';
import { useTeam } from '../context/TeamContext';
import { asSubtasks, makeSubtask, sortSubtasks, subtaskProgress, setSubtaskDone, setSubtaskAssignees, setSubtaskDue } from '../lib/subtasks';
import DatePicker from './DatePicker';
import AssigneeSelect from './AssigneeSelect';
import useSubtaskDrag from '../lib/useSubtaskDrag';
import DoneSubsToggle from './DoneSubsToggle';
import { toggleFold, hiding } from '../lib/fold';
import { fetchSubtaskPresets, presetToSubtasks } from '../lib/subtaskPresets';
import useFlipRows from '../lib/useFlipRows';
import { finishSubtask } from '../lib/leaveDone';
import { Icon, Menu, useMenu } from '../ui';
import { useAuth } from '../context/AuthContext';
import { subtaskMenu } from '../lib/subtaskMenu';
import './Subtasks.css';

// The task sheet's checklist. Done items sink to the bottom (and slide there).
//   value    – [{ id, text, done, assignee_ids }]
//   onChange – (next) => void
//   users    – team members, to assign subtasks to
//   defaultAssignees – the task's people; new subtasks start with them
export default function SubtaskEditor({ value, onChange, users = [], defaultAssignees = [] }) {
  const { activeTeamId } = useTeam();
  const { user } = useAuth();
  const list = sortSubtasks(asSubtasks(value));
  const inputs = useRef({});
  const { rowRef, capture } = useFlipRows();
  const presetMenu = useMenu();
  const [presets, setPresets] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const boxRef = useRef(null);

  const commit = (next) => onChange(sortSubtasks(next));
  const drag = useSubtaskDrag(list, (next) => { capture(); onChange(next); });
  const update = (id, patch) => commit(list.map(s => (s.id === id ? { ...s, ...patch } : s)));
  const remove = (id) => { capture(); commit(list.filter(s => s.id !== id)); };
  const toggleNow = (id) => { capture(); commit(list.map(x => (x.id === id ? setSubtaskDone(x, !x.done) : x))); };
  // Ticking one off plays it out first (finishSubtask), then saves from the
  // latest list, since other ticks may have landed meanwhile.
  const latestToggle = useRef(toggleNow);
  latestToggle.current = toggleNow;
  const toggle = (s, e) => {
    if (!s.done && !showDone && e) finishSubtask(e.currentTarget, () => latestToggle.current(s.id));
    else toggleNow(s.id);
  };
  const add = () => {
    const item = makeSubtask('', defaultAssignees);
    capture();
    commit([...list, item]);
    setTimeout(() => inputs.current[item.id]?.focus(), 0);
  };
  const onKeyDown = (e, s, i) => {
    if (e.key === 'Enter') { e.preventDefault(); add(); }
    else if (e.key === 'Backspace' && !s.text) {
      e.preventDefault();
      remove(s.id);
      const prev = shown[i - 1];
      if (prev) setTimeout(() => inputs.current[prev.id]?.focus(), 0);
    }
  };

  const openPresets = async () => {
    presetMenu.toggle();
    if (presets === null && activeTeamId) setPresets(await fetchSubtaskPresets(activeTeamId));
  };

  const { done, total, pct } = subtaskProgress(list);
  const shown = list.filter(s => !s.done || showDone);

  return (
    <div ref={boxRef} className="stx">
      <div className="stx-head">
        <span className="eyebrow stx-label">Subtasks</span>
        {total > 0 ? (
          <>
            <span className="stx-track"><span className="stx-fill" style={{ width: `${pct}%` }} /></span>
            <span key={done} className="stx-count mono bump">{done}/{total}</span>
          </>
        ) : (
          <span className="stx-note">Progress shows on the card</span>
        )}
      </div>

      {shown.length > 0 && (
        <div className="stx-list">
          {shown.map((s, i) => (
            <div
              key={s.id} ref={rowRef(s.id)} {...drag.row(s)} className={`stx-row ${s.done ? 'is-done' : ''} ${drag.row(s).className}`}
              onContextMenu={(e) => subtaskMenu(e, s, {
                list, uid: user?.id,
                save: (next) => { capture(); onChange(next); },
                onRename: () => { const el = inputs.current[s.id]; el?.focus(); el?.select(); },
              })}
            >
              <span className="grip sub-grip" {...drag.grip(s)}><Icon name="grip" size={14} stroke={2.4} /></span>
              <input type="checkbox" className="check" checked={s.done} onChange={(e) => toggle(s, e)} aria-label="Done" />
              <input
                ref={el => { inputs.current[s.id] = el; }}
                className="stx-input"
                value={s.text}
                placeholder="Subtask…"
                onChange={e => update(s.id, { text: e.target.value })}
                onKeyDown={e => onKeyDown(e, s, i)}
              />
              <span className="sub-due"><DatePicker variant="badge" compact value={s.due_date || null} completed={s.done} onChange={d => commit(list.map(x => (x.id === s.id ? setSubtaskDue(x, d) : x)))} /></span>
              <AssigneeSelect multi variant="avatar" users={users} value={s.assignee_ids} onChange={ids => commit(list.map(x => (x.id === s.id ? setSubtaskAssignees(x, ids) : x)))} />
              <button type="button" className="stx-x" onClick={() => remove(s.id)} aria-label="Remove subtask">
                <Icon name="x" size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
      <DoneSubsToggle count={done} open={showDone} onToggle={() => toggleFold(boxRef.current, showDone, setShowDone, { closed: hiding('.stx-row.is-done'), rows: '.stx-row.is-done' })} />

      <div className="stx-actions">
        <button type="button" className="btn btn-ghost btn-sm stx-add" onClick={add}>
          <Icon name="plus" size={13} />Add subtask
        </button>
        <button ref={presetMenu.anchorRef} type="button" className="btn btn-ghost btn-sm" onClick={openPresets}>
          Use a preset
        </button>
      </div>

      <Menu {...presetMenu.props} width={260}>
        {presets === null && <div className="menu-label">Loading…</div>}
        {presets && presets.length === 0 && (
          <div className="stx-menu-note">No presets yet. Owners and admins add them in Settings → Subtask presets.</div>
        )}
        {(presets || []).map(p => (
          <button key={p.id} type="button" className="menu-item" data-menu-close onClick={() => commit([...list, ...presetToSubtasks(p).map(x => setSubtaskAssignees(x, defaultAssignees))])}>
            <Icon name="list" size={15} />
            <span className="truncate" style={{ flex: 1 }}>{p.name}</span>
            <span className="mono t-3" style={{ fontSize: 11.5 }}>{p.items.length}</span>
          </button>
        ))}
      </Menu>
    </div>
  );
}
