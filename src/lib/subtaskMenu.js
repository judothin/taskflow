import { openContextMenu, copyText } from './events';
import { makeSubtask, setSubtaskDone, setSubtaskAssignees, sortSubtasks } from './subtasks';
import { toast } from '../ui';

/**
 * Right-click on a subtask, wherever a checklist is shown (task sheet,
 * focus card, review post). Use as an onContextMenu handler:
 *   onContextMenu={(e) => subtaskMenu(e, s, { list, save, uid, onRename })}
 *   list     – the whole checklist
 *   save     – (next list) => void
 *   uid      – the signed-in user, for "Assign to me"
 *   onRename – () => void: start editing this subtask's text
 */
export function subtaskMenu(e, s, { list, save, uid, onRename }) {
  // Right-clicking in the text box itself keeps the browser's own menu
  // (spellcheck, paste).
  if (e.target.closest?.('input:not([type="checkbox"]), textarea')) return;
  const mine = !!uid && (s.assignee_ids || []).includes(uid);
  const open = list.filter(x => !x.done);
  const at = open.findIndex(x => x.id === s.id);
  const others = list.filter(x => x.id !== s.id);

  const move = (toTop) => {
    const rest = others.filter(x => !x.done);
    const done = others.filter(x => x.done);
    save(toTop ? [s, ...rest, ...done] : [...rest, s, ...done]);
  };
  const remove = () => {
    const before = list;
    save(others);
    toast('Subtask deleted', { icon: 'trash', action: { label: 'Undo', onClick: () => save(before) } });
  };
  const duplicate = () => {
    const copy = { ...makeSubtask(s.text, s.assignee_ids || []) };
    const i = list.findIndex(x => x.id === s.id);
    save(sortSubtasks([...list.slice(0, i + 1), copy, ...list.slice(i + 1)]));
  };

  openContextMenu(e, {
    title: s.text || 'Subtask',
    sub: s.done ? 'Done' : 'Subtask',
    items: [
      { icon: s.done ? 'undo' : 'check', label: s.done ? 'Mark not done' : 'Mark done', onClick: () => save(sortSubtasks(list.map(x => (x.id === s.id ? setSubtaskDone(x, !x.done) : x)))) },
      onRename && { icon: 'edit', label: 'Rename', onClick: onRename },
      uid && {
        icon: 'user',
        label: mine ? 'Unassign me' : 'Assign to me',
        onClick: () => save(list.map(x => (x.id === s.id
          ? setSubtaskAssignees(x, mine ? x.assignee_ids.filter(id => id !== uid) : [...(x.assignee_ids || []), uid])
          : x))),
      },
      { icon: 'plus', label: 'Duplicate', onClick: duplicate },
      !s.done && at > 0 && { icon: 'chevronUp', label: 'Move to top', onClick: () => move(true) },
      !s.done && at > -1 && at < open.length - 1 && { icon: 'chevronDown', label: 'Move to bottom', onClick: () => move(false) },
      s.text && { icon: 'copy', label: 'Copy text', onClick: () => copyText(s.text, 'Copied') },
      '-',
      { icon: 'trash', label: 'Delete', danger: true, onClick: remove },
    ].filter(Boolean),
  });
}
