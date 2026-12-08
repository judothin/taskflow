import { useState } from 'react';
import { moveSubtask } from './subtasks';

/**
 * Drag a subtask by its grip to reorder the list. Each row gets
 * row(s) (drop target + drop-before/after class) and each grip gets grip(s).
 * onMove receives the reordered list (ticked ones still sink to the end).
 */
export default function useSubtaskDrag(list, onMove) {
  const [dragId, setDragId] = useState(null);
  const [drop, setDrop] = useState(null);
  const finish = () => { setDragId(null); setDrop(null); };

  const row = (s) => ({
    'data-sub-row': '',
    className: [
      dragId === s.id ? 'is-dragging' : '',
      drop?.id === s.id ? (drop.after ? 'drop-after' : 'drop-before') : '',
    ].filter(Boolean).join(' '),
    onDragOver: (e) => {
      if (!dragId || dragId === s.id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const r = e.currentTarget.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      if (drop?.id !== s.id || drop.after !== after) setDrop({ id: s.id, after });
    },
    onDrop: (e) => {
      e.preventDefault();
      if (dragId && drop) onMove(moveSubtask(list, dragId, drop.id, drop.after));
      finish();
    },
  });

  const grip = (s) => ({
    draggable: true,
    title: 'Drag to reorder',
    'aria-label': 'Drag to reorder',
    onDragStart: (e) => {
      setDragId(s.id);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', s.id);
      const el = e.currentTarget.closest('[data-sub-row]');
      if (el) e.dataTransfer.setDragImage(el, 16, el.offsetHeight / 2);
    },
    onDragEnd: finish,
  });

  return { row, grip, dragging: !!dragId };
}
