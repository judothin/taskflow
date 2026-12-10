import React from 'react';
import { Avatar, AvatarStack, Icon, Menu, MenuItem, MenuSep, MenuLabel, useMenu, fullName } from '../ui';
import './AssigneeSelect.css';

/**
 * A task's owner: the person responsible for it. Stored as the task's
 * assignees (value and onChange are id arrays) so every list, filter and
 * notification that reads assignee_ids keeps working; picking someone makes
 * them the only one.
 */
export function OwnerSelect({ users = [], value, onChange, ...rest }) {
  const id = (Array.isArray(value) ? value : [])[0] || '';
  const who = users.find(u => u.id === id);
  return (
    <AssigneeSelect
      {...rest} users={users} value={id}
      onChange={next => onChange(next ? [next] : [])}
      placeholder={rest.placeholder || 'No owner'} emptyLabel="No owner"
      title={who ? `Owner: ${fullName(who)}` : 'Set owner'}
    />
  );
}

const firstName = (u) => u.first_name || fullName(u).split(' ')[0];

/**
 * Team member picker.
 *   variant  "input" (bordered field, default) · "inline" (quiet text: the
 *            task sheet, list rows, focus) · "avatar" (just faces, or a
 *            dashed circle for nobody: subtask rows, cards)
 *   multi    value is an array of ids and the menu stays open to tick more
 *            than one; otherwise value is one id ('' for nobody).
 * Clicks inside never reach the row or card it sits in.
 */
export default function AssigneeSelect({
  users = [], value, onChange, disabled = false, placeholder = 'Unassigned', emptyLabel = 'Unassigned', variant = 'input', multi = false, className = '', title,
}) {
  const menu = useMenu();
  const ids = multi ? (Array.isArray(value) ? value : []) : (value ? [value] : []);
  const people = ids.map(id => users.find(u => u.id === id)).filter(Boolean);
  const one = people[0] || null;
  const names = people.length === 1 ? fullName(one)
    : people.length === 2 ? `${firstName(people[0])} & ${firstName(people[1])}`
      : people.length > 2 ? `${firstName(people[0])} +${people.length - 1}` : '';
  const label = title || (people.length ? `Assigned to ${people.map(fullName).join(', ')}` : 'Assign');

  const pick = (id) => {
    if (!multi) { onChange(id); return; }
    onChange(ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]);
  };
  const open = (e) => { e.stopPropagation(); if (!disabled) menu.toggle(); };
  const faces = people.length > 1 ? <AvatarStack people={people} size={22} max={3} /> : one ? <Avatar person={one} size={22} /> : null;

  const trigger = variant === 'avatar' ? (
    <button
      ref={menu.anchorRef} type="button" className={`as-avatar ${people.length ? '' : 'is-empty'} ${people.length > 1 ? 'is-many' : ''} ${className}`}
      onClick={open} disabled={disabled} aria-expanded={menu.open} title={label} aria-label={people.length ? `${label}. Change` : label}
    >
      {faces || <span className="as-empty-ico"><Icon name="user" size={12} /></span>}
    </button>
  ) : variant === 'inline' ? (
    <button
      ref={menu.anchorRef} type="button" className={`meta-btn as-inline ${people.length ? '' : 't-3'} ${className}`}
      onClick={open} disabled={disabled} aria-expanded={menu.open} title={label}
    >
      {faces || <span className="as-empty-ico"><Icon name="user" size={12} /></span>}
      <span className="truncate">{people.length ? names : placeholder}</span>
    </button>
  ) : (
    <button
      ref={menu.anchorRef} type="button" className={`as-trigger input ${className}`}
      onClick={open} disabled={disabled} aria-expanded={menu.open}
    >
      {faces || <span className="as-empty-ico"><Icon name="user" size={12} /></span>}
      <span className={`truncate ${people.length ? '' : 't-4'}`} style={{ flex: 1, textAlign: 'left' }}>{people.length ? names : placeholder}</span>
      <Icon name="chevronDown" size={14} className={`as-chev ${menu.open ? 'is-open' : ''}`} />
    </button>
  );

  // The menu is portalled, but React still bubbles its clicks to whatever
  // row or card this picker sits in: stop them here.
  const stop = (e) => e.stopPropagation();
  return (
    <span className="as-wrap" onClick={stop} onDoubleClick={stop} onContextMenu={stop} onKeyDown={stop}>
      {trigger}
      <Menu {...menu.props} width={250}>
        {multi && <MenuLabel>Assign people</MenuLabel>}
        <MenuItem icon="user" checked={!ids.length} onClick={() => onChange(multi ? [] : '')}>{emptyLabel}</MenuItem>
        {users.length > 0 && <MenuSep />}
        {users.map(u => (
          <button
            key={u.id} type="button" className={`menu-item ${ids.includes(u.id) ? 'is-picked' : ''}`}
            {...(multi ? {} : { 'data-menu-close': '' })} onClick={() => pick(u.id)}
          >
            <Avatar person={u} size={22} />
            <span className="truncate" style={{ flex: 1 }}>{fullName(u)}</span>
            {ids.includes(u.id) && <Icon name="check" size={14} className="menu-check" />}
          </button>
        ))}
      </Menu>
    </span>
  );
}
