import React, { useEffect, useRef, useState } from 'react';
import { Dialog, Icon, Menu, useMenu, toast } from '../ui';
import { OPEN_SECTIONS } from '../lib/events';
import { useProjects } from '../lib/projects';
import { useAuth } from '../context/AuthContext';
import { useSectionOrder, inOrder, setSectionOrder } from '../lib/sectionOrder';
import { useTeam } from '../context/TeamContext';
import {
  sectionsOf, sectionColor, newSectionKey, applySections, countBySection, canEditSections,
  SECTION_COLORS, MAX_SECTIONS, MAX_LABEL, LOCKED_SECTIONS,
} from '../lib/sections';
import './SectionsDialog.css';

function ColorDot({ section, onPick, disabled }) {
  const menu = useMenu();
  return (
    <>
      <button
        ref={menu.anchorRef} type="button" className="sd-swatch" style={{ '--c': sectionColor(section) }}
        onClick={() => menu.toggle()} disabled={disabled} aria-label={`Colour of ${section.label || 'section'}`} title="Change colour"
      />
      <Menu {...menu.props} width={196} className="sd-colors-menu">
        <div className="sd-colors">
          {SECTION_COLORS.map(c => (
            <button
              key={c} type="button" className={`sd-color ${section.color === c ? 'is-on' : ''}`} style={{ '--c': c }}
              data-menu-close onClick={() => onPick(c)} aria-label={c}
            >
              {section.color === c && <Icon name="check" size={12} stroke={3} />}
            </button>
          ))}
        </div>
      </Menu>
    </>
  );
}

/**
 * Edit a project's sections: rename, recolour, reorder, add, delete (moving
 * a deleted section's tasks somewhere first). Mounted once in the shell and
 * opened with openSections(projectId) from any view that shows sections.
 */
export default function SectionsDialogHost() {
  const { projects } = useProjects();
  const { user } = useAuth();
  const { isAdmin } = useTeam();
  const [open, setOpen] = useState(null); // { projectId, focus }
  const [list, setList] = useState([]);
  const [moves, setMoves] = useState({});  // removed key → key its tasks go to
  const [removed, setRemoved] = useState([]); // removed sections, for labels
  const [counts, setCounts] = useState({});
  const [confirm, setConfirm] = useState(null); // key waiting on "move tasks to"
  const [busy, setBusy] = useState(false);
  const inputs = useRef({});

  const project = open ? projects.find(p => p.id === open.projectId) : null;
  const canEdit = canEditSections(project, user?.id, isAdmin);
  const orders = useSectionOrder(user?.id);
  const ordersRef = useRef(orders);
  ordersRef.current = orders;
  // Read when it opens; a later refresh of the project list mustn't reset edits.
  const projectRef = useRef(project);
  projectRef.current = project;

  useEffect(() => {
    const on = (e) => setOpen(e.detail);
    window.addEventListener(OPEN_SECTIONS, on);
    return () => window.removeEventListener(OPEN_SECTIONS, on);
  }, []);

  // Fresh copy each time it opens.
  useEffect(() => {
    const proj = projectRef.current;
    if (!open || !proj) return;
    const start = inOrder(sectionsOf(proj), ordersRef.current[proj.id]).map(s => ({ ...s }));
    if (open.focus === 'new' && start.length < MAX_SECTIONS) start.push({ key: newSectionKey(), label: '', fresh: true });
    setList(start);
    setMoves({}); setRemoved([]); setConfirm(null); setBusy(false);
    countBySection(proj).then(setCounts);
    const focusKey = open.focus === 'new' ? start[start.length - 1].key : open.focus;
    if (focusKey) setTimeout(() => { const el = inputs.current[focusKey]; el?.focus(); el?.select(); }, 60);
  }, [open]);

  if (!open || !project) return null;
  const close = () => { if (!busy) setOpen(null); };

  const patch = (key, p) => setList(l => l.map(s => (s.key === key ? { ...s, ...p } : s)));
  const move = (i, d) => setList(l => {
    const j = i + d;
    if (j < 0 || j >= l.length) return l;
    const next = [...l];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
  const add = () => {
    if (list.length >= MAX_SECTIONS) return;
    const key = newSectionKey();
    setList(l => [...l, { key, label: '', fresh: true }]);
    setTimeout(() => inputs.current[key]?.focus(), 30);
  };
  const remove = (s, to) => {
    // Tasks from a section that's itself being removed follow on to where it goes.
    setMoves(m => {
      const next = { ...m, [s.key]: to || null };
      Object.keys(next).forEach(k => { if (next[k] === s.key) next[k] = to || null; });
      return next;
    });
    if (!s.fresh) setRemoved(r => [...r, s]);
    setList(l => l.filter(x => x.key !== s.key));
    setConfirm(null);
  };
  const askRemove = (s) => {
    if (list.length <= 1) { toast('A project needs at least one section besides Completed.', { icon: 'alert' }); return; }
    if (!s.fresh && counts[s.key]) setConfirm({ key: s.key, to: list.find(x => x.key !== s.key).key });
    else remove(s, null);
  };

  const save = async () => {
    // Your order is yours alone; the sections themselves need canEdit.
    if (!canEdit) {
      setSectionOrder(user?.id, project.id, list.map(s => s.key));
      toast('Section order saved, just for you');
      setOpen(null);
      return;
    }
    const clean = list.map(s => ({ ...s, label: s.label.trim() })).filter(s => s.label || !s.fresh);
    if (!clean.length) { toast('A project needs at least one section besides Completed.', { icon: 'alert' }); return; }
    if (clean.some(s => !s.label)) { toast('Every section needs a name.', { icon: 'alert' }); return; }
    const names = clean.map(s => s.label.toLowerCase());
    if (names.some((n, i) => names.indexOf(n) !== i) || names.includes('completed') || names.includes('review')) {
      toast('Section names need to be different from each other and from Review and Completed.', { icon: 'alert' });
      return;
    }
    setBusy(true);
    // The project keeps its own order (what people who haven't reordered
    // see); new sections join the end of it. The order here becomes yours.
    const shared = [...clean.filter(s => !s.fresh).sort((a, b) => (a.i ?? 0) - (b.i ?? 0)), ...clean.filter(s => s.fresh)];
    const next = shared.map(({ fresh, i, ...x }) => x);
    const same = (x) => JSON.stringify(x.map(({ key, label, color }) => [key, label, color || null]));
    // Only the order changed: that's yours, so the project isn't touched.
    const changed = Object.keys(moves).length > 0 || same(next) !== same(sectionsOf(project));
    const err = changed ? await applySections(project, next, moves) : null;
    setBusy(false);
    if (err) { toast(err, { icon: 'alert' }); return; }
    setSectionOrder(user?.id, project.id, clean.map(s => s.key));
    toast('Sections saved');
    setOpen(null);
  };

  const pending = confirm && list.find(s => s.key === confirm.key);

  return (
    <Dialog
      title="Sections"
      text={canEdit
        ? <>The columns tasks in <b>{project.name}</b> move between. The order you set is just for you; everything else changes for everyone. Review and Completed are always last.</>
        : <>Put <b>{project.name}</b>'s sections in the order you like; it only changes what you see. Only the person who made the project, or your organization's owners and admins, can add, rename or remove them.</>}
      onClose={close}
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={close} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? <span className="spinner" /> : 'Save'}</button>
        </>
      )}
    >
      <ol className="sd-list">
        {list.map((s, i) => (
          <li key={s.key} className={`sd-row ${confirm?.key === s.key ? 'is-confirm' : ''}`}>
            <span className="sd-order">
              <button type="button" className="sd-step" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${s.label || 'section'} up`}><Icon name="chevronUp" size={13} /></button>
              <button type="button" className="sd-step" onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label={`Move ${s.label || 'section'} down`}><Icon name="chevronDown" size={13} /></button>
            </span>
            <ColorDot section={s} disabled={!canEdit} onPick={(c) => patch(s.key, { color: c })} />
            <input
              ref={el => { inputs.current[s.key] = el; }}
              className="sd-name" value={s.label} maxLength={MAX_LABEL} placeholder="Section name"
              readOnly={!canEdit}
              onChange={e => patch(s.key, { label: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (i === list.length - 1) add(); else inputs.current[list[i + 1].key]?.focus(); } }}
              aria-label="Section name"
            />
            {!s.fresh && counts[s.key] > 0 && <span className="sd-count mono" title="Unfinished tasks in it">{counts[s.key]}</span>}
            {canEdit && (
              <button type="button" className="sd-del" onClick={() => askRemove(s)} aria-label={`Delete ${s.label || 'section'}`} title="Delete section">
                <Icon name="trash" size={14} />
              </button>
            )}
            {pending && confirm.key === s.key && (
              <div className="sd-confirm">
                <span>Move its {counts[s.key]} {counts[s.key] === 1 ? 'task' : 'tasks'} to</span>
                <select className="input sd-select" value={confirm.to} onChange={e => setConfirm(c => ({ ...c, to: e.target.value }))}>
                  {list.filter(x => x.key !== s.key).map(x => <option key={x.key} value={x.key}>{x.label || 'Untitled'}</option>)}
                </select>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirm(null)}>Keep</button>
                <button type="button" className="btn btn-danger-solid btn-sm" onClick={() => remove(s, confirm.to)}>Delete</button>
              </div>
            )}
          </li>
        ))}
        {LOCKED_SECTIONS.map(s => (
          <li
            key={s.key} className="sd-row is-locked"
            title={s.key === 'review' ? 'Always there: tasks waiting on a review' : 'Always there: the Completed tab and stats count on it'}
          >
            <span className="sd-order" />
            <span className="sd-swatch is-static" style={{ '--c': s.color }} />
            <span className="sd-name is-static">{s.label}</span>
            <Icon name="lock" size={13} className="t-4 sd-lock" />
          </li>
        ))}
      </ol>
      {canEdit && list.length < MAX_SECTIONS && (
        <button type="button" className="btn btn-ghost btn-sm sd-add" onClick={add}><Icon name="plus" size={13} />Add section</button>
      )}
      {removed.length > 0 && (
        <p className="sd-note t-3">
          Deleting {removed.map(r => r.label).join(', ')} when you save.
        </p>
      )}
    </Dialog>
  );
}
