import React from 'react';
import { Icon } from '../ui';

/**
 * Under a subtask list: "✓ 8 completed" folds the ticked-off ones away (the
 * default) or shows them again, compact. Styles: .dst in styles/components.css.
 */
export default function DoneSubsToggle({ count, open, onToggle }) {
  if (!count) return null;
  return (
    <button type="button" className={`dst ${open ? 'is-open' : ''}`} onClick={onToggle} aria-expanded={open}>
      <Icon name="chevronRight" size={13} className="dst-chev" />
      <Icon name="check" size={12} stroke={2.6} className="dst-check" />
      {open ? 'Hide' : ''} {count} completed
    </button>
  );
}
