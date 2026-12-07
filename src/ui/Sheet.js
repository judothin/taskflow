import React, { useEffect, useRef, useState } from 'react';
import ModalPortal from '../components/ModalPortal';
import Icon from './Icon';
import { peekSheetOrigin } from '../lib/events';

// Escape closes the topmost overlay only: every open sheet/dialog pushes
// itself onto this stack, and only the last one listens.
const stack = [];
export function useEscapeStack(onEscape, enabled = true) {
  const ref = useRef(onEscape);
  ref.current = onEscape;
  useEffect(() => {
    if (!enabled) return undefined;
    const token = {};
    stack.push(token);
    const onKey = (e) => {
      if (e.key !== 'Escape' || stack[stack.length - 1] !== token) return;
      e.preventDefault();
      ref.current?.();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const i = stack.indexOf(token);
      if (i >= 0) stack.splice(i, 1);
    };
  }, [enabled]);
}

/**
 * The side sheet every "open a thing" view uses (a task, a review post, a
 * context entry, a file). Slides in from the right; full screen on a phone.
 *
 *   <Sheet eyebrow={<>TASK · <span className="t-4">Draft</span></>}
 *          onClose={close} onSubmit={save}
 *          aside={<>…right column…</>}
 *          footer={<>…buttons…</>}>
 *     …main column…
 *   </Sheet>
 *
 * Mount it conditionally ({open && <Sheet/>}); ModalPortal plays the exit.
 * ⌘/Ctrl + Enter calls onSubmit.
 */
export default function Sheet({
  eyebrow, onClose, onSubmit, children, aside, footer, size, className = '',
  mainClassName = '', asideClassName = '', onPaste, onDragEnter, onDragOver, onDragLeave, onDrop,
}) {
  useEscapeStack(onClose);

  // Opened from a button that called growFrom(): grow out of that button
  // instead of sliding in. Desktop only (phones get a full-screen sheet).
  const sheetRef = useRef(null);
  const [origin] = useState(() => (window.innerWidth > 768 ? peekSheetOrigin() : null));
  const [grow, setGrow] = useState(origin ? 'pending' : null);
  useEffect(() => {
    if (!origin) return undefined;
    // The portal joins the page in its own effect, so measure a frame later.
    const raf = requestAnimationFrame(() => {
      const el = sheetRef.current;
      if (!el) return;
      const to = el.getBoundingClientRect();
      if (!to.width || !to.height) { setGrow(null); return; }
      // translate() is in the page's zoomed CSS pixels; rects are on screen.
      const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      el.style.setProperty('--gx', `${(origin.left - to.left) / zoom}px`);
      el.style.setProperty('--gy', `${(origin.top - to.top) / zoom}px`);
      el.style.setProperty('--gsx', String(origin.width / to.width));
      el.style.setProperty('--gsy', String(origin.height / to.height));
      setGrow('on');
    });
    return () => cancelAnimationFrame(raf);
  }, [origin]);

  useEffect(() => {
    if (!onSubmit) return undefined;
    const onKey = (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSubmit]);

  return (
    <ModalPortal onDismiss={onClose}>
      <div className="sheet-overlay" onMouseDown={onClose} />
      <div
        ref={sheetRef}
        className={`sheet ${size === 'sm' ? 'sheet-sm' : ''} ${grow === 'pending' ? 'sheet-grow-pending' : ''} ${grow === 'on' ? 'sheet-grow' : ''} ${className}`}
        role="dialog" aria-modal="true"
        onPaste={onPaste} onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}
      >
        <div className="sheet-head">
          <div className="sheet-eyebrow">{eyebrow}</div>
          <button type="button" className="sheet-close" onClick={onClose} aria-label="Close">
            <Icon name="x" size={17} />
          </button>
        </div>
        <div className="sheet-body">
          <div className={`sheet-main ${mainClassName}`}>{children}</div>
          {aside && <div className={`sheet-aside ${asideClassName}`}>{aside}</div>}
        </div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </ModalPortal>
  );
}
