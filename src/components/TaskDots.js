import React from 'react';
import { Icon } from '../ui';

/**
 * The "⋯" on a task. It opens the same menu as right-clicking the task,
 * so each list keeps its own options: it fires a contextmenu event that
 * bubbles up to the task's own onContextMenu handler. On touch screens it
 * is the way to the menu (holding a finger on a task does nothing: see
 * lib/noTouchMenus.js).
 */
export default function TaskDots({ className = '' }) {
  const open = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: r.right, clientY: r.bottom,
    }));
  };
  // Pressing it mustn't start dragging the task or open it.
  const stop = (e) => e.stopPropagation();
  return (
    <span
      role="button"
      tabIndex={0}
      aria-label="Task options"
      title="Options"
      className={`task-dots ${className}`}
      onClick={open}
      onPointerDown={stop}
      onMouseDown={stop}
      onTouchStart={stop}
      onDoubleClick={stop}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') open(e); else stop(e); }}
    >
      <Icon name="more" size={18} />
    </span>
  );
}
