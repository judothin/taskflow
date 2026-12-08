import React, { useEffect, useRef, useState } from 'react';

/**
 * Edit a subtask's text in place (from "Rename" in its right-click menu).
 * Enter or clicking away saves; Esc puts it back.
 */
export default function SubtaskRename({ text, onSave, onDone, className = '' }) {
  const [value, setValue] = useState(text);
  const ref = useRef(null);
  const finished = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const finish = (save) => {
    if (finished.current) return;
    finished.current = true;
    const next = value.trim();
    if (save && next && next !== text) onSave(next);
    onDone();
  };
  return (
    <input
      ref={ref}
      className={`sub-rename ${className}`}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
      }}
      aria-label="Subtask name"
    />
  );
}
