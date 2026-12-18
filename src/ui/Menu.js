import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon';
import ModalPortal from '../components/ModalPortal';

/**
 * A dropdown anchored to a button. Renders in a portal at fixed position,
 * flips above the anchor when there's no room below, closes on outside
 * click / Escape / item click.
 *
 *   const menu = useMenu();
 *   <button ref={menu.anchorRef} onClick={menu.toggle}>…</button>
 *   <Menu {...menu.props} align="end">
 *     <MenuItem icon="edit" onClick={…}>Edit</MenuItem>
 *   </Menu>
 */
export function useMenu() {
  const anchorRef = useRef(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen(o => !o), []);
  return { anchorRef, open, setOpen, close, toggle, props: { anchorRef, open, onClose: close } };
}

// side="right": open beside the anchor (top edges level) instead of under it.
export function Menu({ anchorRef, open, onClose, align = 'start', side, width, point, children, className = '' }) {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    if (!open) { setPos(null); return undefined; }
    const place = () => {
      const a = anchorRef.current?.getBoundingClientRect();
      const m = ref.current;
      if (!a || !m) return;
      // Not on the page yet (ModalPortal attaches it a moment later): it
      // can't be measured, so the next frame places it.
      if (!m.isConnected) return;
      const w = m.offsetWidth;
      const h = m.offsetHeight;
      // clientWidth excludes the scrollbar, so right-anchored menus sit
      // exactly under their button.
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      if (point) {
        // Context menu: open at the cursor, growing away from it. Flip left
        // or up when there's no room, and grow out of the corner nearest the
        // cursor so it reads as coming from where you clicked.
        // The UI-scale setting zooms <html>; the cursor arrives in screen
        // pixels but left/top are zoomed CSS pixels, so convert first or the
        // menu drifts away from the cursor.
        const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
        const px = point.x / zoom;
        const py = point.y / zoom;
        const zw = window.innerWidth / zoom;
        const zh = window.innerHeight / zoom;
        const gap = 2;
        const left = px + gap + w > zw - 8 ? Math.max(8, px - gap - w) : px + gap;
        let top = py + gap;
        let up = false;
        if (top + h > zh - 8) {
          if (py - gap - h >= 8) { top = py - gap - h; up = true; } else top = Math.max(8, zh - h - 8);
        }
        const ox = Math.min(w, Math.max(0, px - left));
        const oy = Math.min(h, Math.max(0, py - top));
        setPos({ left, top, up, origin: `${ox}px ${oy}px` });
        return;
      }
      if (side === 'right') {
        // Rects are in screen pixels; left/top are in the UI-scale-zoomed CSS pixels.
        const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
        const ar = a.right / z; const al = a.left / z; const at = a.top / z;
        const zw = vw / z; const zh = vh / z;
        const fitsRight = ar + 8 + w <= zw - 8;
        const left = fitsRight ? ar + 8 : Math.max(8, al - 8 - w);
        const top = Math.max(8, Math.min(at, zh - h - 8));
        setPos({ left, top, up: false, side: true, origin: `${fitsRight ? 'left' : 'right'} top` });
        return;
      }
      // Same UI-scale conversion as above: without it the menu drifts away
      // from its button by the zoom factor (worst near the bottom right).
      const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      const at = a.top / z; const ab = a.bottom / z; const al = a.left / z; const ar = a.right / z;
      const zw = vw / z; const zh = vh / z;
      const below = ab + 6;
      const up = below + h > zh - 8 && at - h - 6 > 8;
      const top = up ? at - h - 6 : Math.max(8, Math.min(below, zh - h - 8));
      const origin = `${align === 'end' ? 'right' : 'left'} ${up ? 'bottom' : 'top'}`;
      if (align === 'end') {
        // Pin the right edge to the anchor's right edge, so the menu hangs
        // under its button whatever width it ends up rendering at.
        const right = Math.max(8, Math.min(zw - ar, zw - w - 8));
        setPos({ right, top, up, origin });
      } else {
        const left = Math.max(8, Math.min(al, zw - w - 8));
        setPos({ left, top, up, origin });
      }
    };
    place();
    // Re-place once layout settles (fonts, async content in the menu).
    const raf = requestAnimationFrame(place);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, anchorRef, align, side, point]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (ref.current?.contains(e.target) || anchorRef.current?.contains(e.target)) return;
      onClose?.();
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose?.(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;
  // Through ModalPortal for its close: it leaves a copy behind that plays the
  // exit (a fade, or sliding down on a phone). The page stays scrollable.
  return (
    <ModalPortal lockScroll={false} onDismiss={onClose}>
    <div
      ref={ref}
      className={`menu ${pos?.up ? 'is-up' : ''} ${pos?.side ? 'is-side' : ''} ${className}`}
      role="menu"
      style={{
        left: pos ? pos.left : -9999,
        right: pos ? pos.right : undefined,
        top: pos ? pos.top : -9999,
        width,
        '--origin': pos?.origin,
        visibility: pos ? 'visible' : 'hidden',
      }}
      onClick={(e) => { if (e.target.closest('[data-menu-close]')) onClose?.(); }}
    >
      {children}
    </div>
    </ModalPortal>
  );
}

export function MenuItem({ icon, children, onClick, danger, checked, kbd, disabled, keepOpen }) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`menu-item ${danger ? 'is-danger' : ''}`}
      onClick={onClick}
      disabled={disabled}
      {...(keepOpen ? {} : { 'data-menu-close': '' })}
    >
      {icon && <Icon name={icon} size={15} />}
      <span className="truncate" style={{ flex: 1 }}>{children}</span>
      {kbd && <span className="kbd-box">{kbd}</span>}
      {checked && <Icon name="check" size={14} className="menu-check" />}
    </button>
  );
}

export const MenuSep = () => <div className="menu-sep" />;
export const MenuLabel = ({ children }) => <div className="menu-label">{children}</div>;
