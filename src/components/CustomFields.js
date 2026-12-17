import React, { useEffect, useRef, useState } from 'react';
import { Dialog, Icon, Menu, MenuItem, MenuSep, useMenu, toast } from '../ui';
import { OPEN_FIELDS } from '../lib/events';
import { useProjects } from '../lib/projects';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { canEditSections } from '../lib/sections';
import {
  FIELD_TYPES, FIELD_COLORS, MAX_FIELDS, MAX_OPTIONS, MAX_NAME,
  fieldsOf, saveFields, newFieldId, newOptionId, optionOf, fieldText,
} from '../lib/customFields';
import AssigneeSelect from './AssigneeSelect';
import DatePicker from './DatePicker';
import './SectionsDialog.css';
import './CustomFields.css';

const blankField = () => ({ id: newFieldId(), name: '', type: 'select', options: [{ id: newOptionId(), label: '', color: FIELD_COLORS[1] }] });
const typeOf = (t) => FIELD_TYPES.find(x => x.value === t) || FIELD_TYPES[0];

/** A select field's value as a coloured pill. */
export function OptionPill({ option }) {
  if (!option) return null;
  return <span className="cf-pill" style={{ '--c': option.color }}>{option.label}</span>;
}

/** A field's value for reading (lists, cards). */
export function FieldDisplay({ field, value, users = [] }) {
  if (value === undefined || value === null || value === '') return <span className="t-4">—</span>;
  if (field.type === 'select') return <OptionPill option={optionOf(field, value)} />;
  if (field.type === 'checkbox') return <Icon name="check" size={15} stroke={2.6} className="cf-yes" />;
  return <span className={`truncate ${field.type === 'number' || field.type === 'date' ? 'mono' : ''}`}>{fieldText(field, value, users)}</span>;
}

/**
 * Edit a field's value. onChange gets the new value (undefined to clear).
 * Text and number save as you type into the caller's state.
 */
export function FieldInput({ field, value, onChange, users = [], disabled = false }) {
  const menu = useMenu();
  switch (field.type) {
    case 'select': {
      const opt = optionOf(field, value);
      return (
        <>
          <button ref={menu.anchorRef} type="button" className="cf-select" onClick={menu.toggle} disabled={disabled}>
            {opt ? <OptionPill option={opt} /> : <span className="t-3">Choose…</span>}
            <Icon name="chevronDown" size={13} className="t-4" />
          </button>
          <Menu {...menu.props} width={220}>
            {(field.options || []).map(o => (
              <MenuItem key={o.id} checked={value === o.id} onClick={() => onChange(o.id)}>
                <OptionPill option={o} />
              </MenuItem>
            ))}
            {!(field.options || []).length && <div className="cf-none">No options yet. Add some under Fields.</div>}
            {opt && (<><MenuSep /><MenuItem icon="x" onClick={() => onChange(undefined)}>Clear</MenuItem></>)}
          </Menu>
        </>
      );
    }
    case 'date':
      return <DatePicker variant="inline" value={value || ''} onChange={(d) => onChange(d || undefined)} placeholder="No date" disabled={disabled} />;
    case 'person':
      return <AssigneeSelect variant="inline" users={users} value={value || ''} onChange={(id) => onChange(id || undefined)} placeholder="Nobody" emptyLabel="Nobody" disabled={disabled} />;
    case 'checkbox':
      return (
        <label className="cf-check">
          <input type="checkbox" className="check" checked={!!value} onChange={(e) => onChange(e.target.checked || undefined)} disabled={disabled} />
          <span className="t-3">{value ? 'Yes' : 'No'}</span>
        </label>
      );
    case 'number':
      return (
        <input
          className="ts-meta-input mono" type="number" inputMode="decimal" value={value ?? ''} disabled={disabled}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} placeholder="—"
        />
      );
    default:
      return (
        <input
          className="ts-meta-input" value={value ?? ''} maxLength={2000} disabled={disabled}
          onChange={(e) => onChange(e.target.value || undefined)} placeholder="—"
        />
      );
  }
}

function ColorPick({ color, onPick, label }) {
  const menu = useMenu();
  return (
    <>
      <button ref={menu.anchorRef} type="button" className="sd-swatch cf-swatch" style={{ '--c': color }} onClick={menu.toggle} aria-label={`Colour of ${label || 'option'}`} title="Change colour" />
      <Menu {...menu.props} width={196} className="sd-colors-menu">
        <div className="sd-colors">
          {FIELD_COLORS.map(c => (
            <button key={c} type="button" className={`sd-color ${color === c ? 'is-on' : ''}`} style={{ '--c': c }} data-menu-close onClick={() => onPick(c)} aria-label={c}>
              {color === c && <Icon name="check" size={12} stroke={3} />}
            </button>
          ))}
        </div>
      </Menu>
    </>
  );
}

function TypePick({ type, onPick, disabled }) {
  const menu = useMenu();
  const t = typeOf(type);
  return (
    <>
      <button ref={menu.anchorRef} type="button" className="cf-type" onClick={menu.toggle} disabled={disabled} title={`${t.label} field`}>
        <Icon name={t.icon} size={14} /><span>{t.label}</span>
      </button>
      <Menu {...menu.props} width={180}>
        {FIELD_TYPES.map(x => <MenuItem key={x.value} icon={x.icon} checked={x.value === type} onClick={() => onPick(x.value)}>{x.label}</MenuItem>)}
      </Menu>
    </>
  );
}

/**
 * Edit a project's custom fields: add, rename, change type, reorder,
 * delete; dropdowns get their options and colours. Mounted once in the
 * shell; open with openFields(projectId).
 */
export default function FieldsDialogHost() {
  const { projects } = useProjects();
  const { user } = useAuth();
  const { isAdmin } = useTeam();
  const [projectId, setProjectId] = useState(null);
  const [list, setList] = useState([]);
  const [busy, setBusy] = useState(false);
  const names = useRef({});
  const focusNext = useRef(null);

  const project = projectId ? projects.find(p => p.id === projectId) : null;
  const canEdit = canEditSections(project, user?.id, isAdmin);

  useEffect(() => {
    const onOpen = (e) => {
      const id = e.detail?.projectId;
      const p = projects.find(x => x.id === id);
      if (!p) return;
      const current = fieldsOf(p).map(f => ({ ...f, options: f.options ? [...f.options] : undefined }));
      // Opened to add one: start a new field, ready to name.
      if (e.detail?.add && canEditSections(p, user?.id, isAdmin) && current.length < MAX_FIELDS) {
        const f = blankField();
        focusNext.current = f.id;
        current.push(f);
      }
      setProjectId(id);
      setList(current);
    };
    window.addEventListener(OPEN_FIELDS, onOpen);
    return () => window.removeEventListener(OPEN_FIELDS, onOpen);
  });

  useEffect(() => {
    if (!focusNext.current) return;
    names.current[focusNext.current]?.focus();
    focusNext.current = null;
  });

  if (!project) return null;
  const close = () => { if (!busy) setProjectId(null); };

  const patch = (id, p) => setList(l => l.map(f => (f.id === id ? { ...f, ...p } : f)));
  const add = () => setList(l => {
    if (l.length >= MAX_FIELDS) return l;
    const f = blankField();
    focusNext.current = f.id;
    return [...l, f];
  });
  const move = (i, d) => setList(l => { const n = [...l]; const j = i + d; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const setType = (f, type) => patch(f.id, { type, options: type === 'select' ? (f.options?.length ? f.options : [{ id: newOptionId(), label: '', color: FIELD_COLORS[1] }]) : undefined });
  const addOption = (f) => {
    if ((f.options || []).length >= MAX_OPTIONS) return;
    const o = { id: newOptionId(), label: '', color: FIELD_COLORS[(f.options || []).length % FIELD_COLORS.length] };
    focusNext.current = o.id;
    patch(f.id, { options: [...(f.options || []), o] });
  };
  const patchOption = (f, id, p) => patch(f.id, { options: f.options.map(o => (o.id === id ? { ...o, ...p } : o)) });
  const removeOption = (f, id) => patch(f.id, { options: f.options.filter(o => o.id !== id) });

  const save = async () => {
    const clean = list.filter(f => f.name.trim());
    const lower = clean.map(f => f.name.trim().toLowerCase());
    if (lower.some((n, i) => lower.indexOf(n) !== i)) { toast('Each field needs its own name.', { icon: 'alert' }); return; }
    setBusy(true);
    const err = await saveFields(project, clean);
    setBusy(false);
    if (err) { toast(err, { icon: 'alert' }); return; }
    toast('Fields saved');
    setProjectId(null);
  };

  return (
    <Dialog
      title="Fields"
      text={canEdit
        ? <>Extra details every task in <b>{project.name}</b> can have, like a type, a client or a budget. They show on each task and as columns in List.</>
        : <><b>{project.name}</b>'s fields. Only the person who made the project, or your organization's owners and admins, can change them.</>}
      onClose={close}
      footer={canEdit ? (
        <>
          <button type="button" className="btn btn-ghost" onClick={close} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? <span className="spinner" /> : 'Save'}</button>
        </>
      ) : <button type="button" className="btn" onClick={close}>Close</button>}
    >
      {!list.length && <p className="cf-empty t-3">No fields yet.</p>}
      <ol className="sd-list cf-list">
        {list.map((f, i) => (
          <li key={f.id} className="cf-field">
            <div className="sd-row">
              <span className="sd-order">
                <button type="button" className="sd-step" onClick={() => move(i, -1)} disabled={!canEdit || i === 0} aria-label={`Move ${f.name || 'field'} up`}><Icon name="chevronUp" size={13} /></button>
                <button type="button" className="sd-step" onClick={() => move(i, 1)} disabled={!canEdit || i === list.length - 1} aria-label={`Move ${f.name || 'field'} down`}><Icon name="chevronDown" size={13} /></button>
              </span>
              <TypePick type={f.type} disabled={!canEdit} onPick={(t) => setType(f, t)} />
              <input
                ref={el => { names.current[f.id] = el; }}
                className="sd-name" value={f.name} maxLength={MAX_NAME} placeholder="Field name" readOnly={!canEdit}
                onChange={e => patch(f.id, { name: e.target.value })} aria-label="Field name"
              />
              {canEdit && (
                <button type="button" className="sd-del" onClick={() => setList(l => l.filter(x => x.id !== f.id))} aria-label={`Delete ${f.name || 'field'}`} title="Delete field">
                  <Icon name="trash" size={14} />
                </button>
              )}
            </div>
            {f.type === 'select' && (
              <div className="cf-options">
                {(f.options || []).map((o, oi) => (
                  <div key={o.id} className="cf-option">
                    {canEdit ? <ColorPick color={o.color} label={o.label} onPick={(c) => patchOption(f, o.id, { color: c })} /> : <span className="sd-swatch is-static cf-swatch" style={{ '--c': o.color }} />}
                    <input
                      ref={el => { names.current[o.id] = el; }}
                      className="sd-name cf-option-name" value={o.label} maxLength={MAX_NAME} placeholder="Option" readOnly={!canEdit}
                      onChange={e => patchOption(f, o.id, { label: e.target.value })}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (oi === f.options.length - 1) addOption(f); else names.current[f.options[oi + 1].id]?.focus(); } }}
                      aria-label="Option"
                    />
                    {canEdit && (
                      <button type="button" className="sd-del" onClick={() => removeOption(f, o.id)} aria-label={`Remove ${o.label || 'option'}`} title="Remove option">
                        <Icon name="x" size={13} />
                      </button>
                    )}
                  </div>
                ))}
                {canEdit && (f.options || []).length < MAX_OPTIONS && (
                  <button type="button" className="btn btn-ghost btn-sm cf-add-option" onClick={() => addOption(f)}><Icon name="plus" size={12} />Add option</button>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      {canEdit && list.length < MAX_FIELDS && (
        <button type="button" className="btn btn-ghost btn-sm sd-add" onClick={add}><Icon name="plus" size={13} />Add field</button>
      )}
    </Dialog>
  );
}
