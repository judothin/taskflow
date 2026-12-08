import React, { useEffect, useRef, useState } from 'react';
import { Icon, Menu, useMenu } from '../ui';
import './VideoPlayer.css';

// ══════════════════════════════════════════════════════════════
// An inline video with the browser's own controls plus a playback-speed
// pill (0.5× – 2×). The speed you pick is remembered for every video.
// Shortcuts while the video has focus: Shift + > faster, Shift + < slower.
// ══════════════════════════════════════════════════════════════

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const KEY = 'tf-video-speed';
const saved = () => { const n = parseFloat(localStorage.getItem(KEY)); return SPEEDS.includes(n) ? n : 1; };
const label = (s) => `${s}×`;

export const isVideoAttachment = (a) => !!a && (a.kind === 'video' || /^video\//.test(a.type || '') || /\.(mp4|m4v|mov|webm|ogv)(\?|#|$)/i.test(a.name || a.url || ''));

export default function VideoPlayer({ src, name, className = '', style }) {
  const ref = useRef(null);
  const [speed, setSpeedState] = useState(saved);
  const menu = useMenu();

  useEffect(() => { if (ref.current) ref.current.playbackRate = speed; }, [speed, src]);

  const setSpeed = (s) => {
    setSpeedState(s);
    try { localStorage.setItem(KEY, String(s)); } catch { /* ignore */ }
  };
  const nudge = (dir) => {
    const i = SPEEDS.indexOf(speed);
    const next = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, i + dir))];
    if (next !== speed) setSpeed(next);
  };

  return (
    <div
      className={`vp ${className}`}
      style={style}
      onKeyDown={(e) => {
        if (e.shiftKey && (e.key === '>' || e.key === '.')) { e.preventDefault(); e.stopPropagation(); nudge(1); }
        else if (e.shiftKey && (e.key === '<' || e.key === ',')) { e.preventDefault(); e.stopPropagation(); nudge(-1); }
      }}
    >
      <video
        ref={ref}
        src={src}
        controls
        playsInline
        preload="metadata"
        title={name}
        onLoadedMetadata={(e) => { e.currentTarget.playbackRate = speed; }}
        // Something else (the browser's own menu) changed it: keep the pill in step.
        onRateChange={(e) => { const r = e.currentTarget.playbackRate; if (r !== speed && SPEEDS.includes(r)) setSpeed(r); }}
      />
      <button
        ref={menu.anchorRef}
        type="button"
        className={`vp-speed ${speed !== 1 ? 'is-on' : ''}`}
        onClick={(e) => { e.stopPropagation(); menu.toggle(); }}
        title="Playback speed (Shift + < / >)"
        aria-label={`Playback speed ${label(speed)}`}
      >
        <Icon name="play" size={10} />{label(speed)}
      </button>
      <Menu {...menu.props} align="end" width={150} className="vp-menu">
        <div className="menu-label">Playback speed</div>
        {SPEEDS.map(s => (
          <button key={s} type="button" className="menu-item" data-menu-close onClick={() => setSpeed(s)}>
            <span style={{ flex: 1 }}>{s === 1 ? 'Normal' : label(s)}</span>
            {s === speed && <Icon name="check" size={14} className="menu-check" />}
          </button>
        ))}
      </Menu>
    </div>
  );
}
