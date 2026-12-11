import { useSortable } from './sortable';
import { moveSubtask } from './subtasks';

/**
 * Drag a subtask by its grip to reorder the list (lib/sortable underneath).
 * Each row gets row(s), each grip grip(s). onMove receives the reordered
 * list (ticked ones still sink to the end).
 */
export default function useSubtaskDrag(list, onMove) {
  const sort = useSortable({
    ids: list.map(s => s.id),
    axis: 'y',
    onMove: (from, to, after) => onMove(moveSubtask(list, from, to, after)),
  });
  const row = (s) => ({ 'data-sub-row': '', ...sort.item(s.id), className: sort.ghost(s.id) });
  const grip = (s) => ({ ...sort.handle(s.id, '[data-sub-row]'), title: 'Drag to reorder', 'aria-label': 'Drag to reorder' });
  return { row, grip, dragging: sort.dragging != null };
}
