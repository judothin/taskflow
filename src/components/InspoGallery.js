import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { useProjects } from '../lib/projects';
import { uploadFileTo } from '../lib/files';
import { openContextMenu, copyText } from '../lib/events';
import { Dialog, Icon, Menu, MenuItem, MenuLabel, useMenu, useEscapeStack, toast } from '../ui';
import ModalPortal from './ModalPortal';
import { ProjectSwatch } from './ProjectSelect';
import { CONTEXT_CHANGED } from './ContextSheet';
import { thumbUrl, thumbWidth, thumbFailed, useThumbsWorking } from '../lib/thumbs';
import './InspoGallery.css';

// ============================================================
// Inspo galleries on the Context board: a title, a pile of images and
// (optionally) the project they're for. The card shows a few of them;
// clicking it opens the gallery as a board you can zoom (scroll wheel) and
// move around (drag), like a moodboard. Images can be dragged around the
// board and the arrangement is saved for everyone.
//
//   <GalleryDialog entry={entry|null} onClose onSaved />
//   <GalleryCard entry onOpen />
//   <InspoBoard entry onClose canEdit />
//
// Stored on context_entries.images (supabase-context-gallery-migration.sql).
// ============================================================

export const isGallery = (entry) => Array.isArray(entry?.images) && entry.images.length > 0;

const imageFiles = (list) => [...(list || [])].filter(f => /^image\//.test(f.type));
const missingColumn = (err) => /images|project_id/i.test(err?.message || '') && /column|schema cache/i.test(err?.message || '');
const NEEDS_MIGRATION = 'Galleries need a database update first: run supabase-context-gallery-migration.sql in Supabase.';

async function uploadImages(teamId, files) {
  return Promise.all(imageFiles(files).map(f => uploadFileTo(`context/${teamId}`, f)
    .then(a => {
      // Have the server make the small copies now, so the first look is quick.
      [240, 480].forEach(w => { const src = thumbUrl(a.url, w); if (src !== a.url) new Image().src = src; });
      return { url: a.url, name: a.name, w: a.w || null, h: a.h || null };
    })));
}

/** Save a gallery's images (and title/project when given). */
export async function saveGallery({ entry, subject, projectId, images, teamId, userId }) {
  const payload = {
    images,
    updated_at: new Date().toISOString(),
    ...(subject !== undefined ? { subject: subject.trim() } : {}),
    ...(projectId !== undefined ? { project_id: projectId || null } : {}),
  };
  const q = entry?.id
    ? supabase.from('context_entries').update(payload).eq('id', entry.id).select().maybeSingle()
    : supabase.from('context_entries').insert({ ...payload, description: '', team_id: teamId, created_by: userId }).select().maybeSingle();
  const { data, error } = await q;
  if (error) return { error: missingColumn(error) ? new Error(NEEDS_MIGRATION) : error };
  window.dispatchEvent(new CustomEvent(CONTEXT_CHANGED, { detail: { id: data?.id } }));
  return { row: data };
}

// ── Create / edit ─────────────────────────────────────────────

function ProjectPick({ value, onChange }) {
  const { projects } = useProjects();
  const menu = useMenu();
  const cur = projects.find(p => p.id === value);
  return (
    <>
      <button ref={menu.anchorRef} type="button" className="proj-select ig-proj" onClick={menu.toggle}>
        {cur ? <ProjectSwatch project={cur} /> : <Icon name="folder" size={14} />}
        <span className="truncate">{cur ? cur.name : 'No project'}</span>
        <Icon name="chevronDown" size={13} />
      </button>
      <Menu {...menu.props} width={220}>
        <MenuLabel>For project</MenuLabel>
        <MenuItem checked={!value} onClick={() => onChange(null)}>No project</MenuItem>
        {projects.map(p => (
          <MenuItem key={p.id} checked={p.id === value} onClick={() => onChange(p.id)}>
            <span className="proj-menu-row"><ProjectSwatch project={p} />{p.name}</span>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

export function GalleryDialog({ entry, onClose, onSaved }) {
  const { user } = useAuth();
  const { activeTeamId } = useTeam();
  const [title, setTitle] = useState(entry?.subject || '');
  const [projectId, setProjectId] = useState(entry?.project_id || null);
  const [images, setImages] = useState(entry?.images || []);
  const [uploading, setUploading] = useState(0);
  const [over, setOver] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  const add = useCallback(async (files) => {
    const list = imageFiles(files);
    if (!list.length) return;
    setUploading(n => n + list.length);
    try {
      const up = await uploadImages(activeTeamId, list);
      setImages(prev => [...prev, ...up]);
    } catch (e) {
      toast(e.message || 'Could not upload', { icon: 'alert' });
    }
    setUploading(n => n - list.length);
  }, [activeTeamId]);

  // Paste images straight in.
  useEffect(() => {
    const onPaste = (e) => {
      const files = [...(e.clipboardData?.files || [])];
      if (imageFiles(files).length) { e.preventDefault(); add(files); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [add]);

  const save = async () => {
    if (!title.trim()) { setError('Give it a title.'); return; }
    if (!images.length) { setError('Add at least one image.'); return; }
    setSaving(true); setError('');
    const { row, error: err } = await saveGallery({ entry, subject: title, projectId, images, teamId: activeTeamId, userId: user?.id });
    setSaving(false);
    if (err) { setError(err.message); return; }
    toast(entry ? 'Gallery updated' : 'Gallery posted');
    onSaved?.(row);
    onClose();
  };

  return (
    <Dialog
      title={entry ? 'Edit gallery' : 'New inspo gallery'}
      size="lg"
      onClose={onClose}
      footer={(
        <>
          {error && <span className="ig-error">{error}</span>}
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving || uploading > 0}>
            {uploading ? 'Uploading…' : saving ? 'Saving…' : entry ? 'Save' : 'Post gallery'}
          </button>
        </>
      )}
    >
      <div className="ig-form">
        <input
          className="input ig-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title, e.g. Homepage hero inspo"
          autoFocus
        />
        <ProjectPick value={projectId} onChange={setProjectId} />
      </div>
      <div
        className={`ig-drop ${over ? 'is-over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
      >
        {images.length > 0 && (
          <div className="ig-thumbs">
            {images.map((im, i) => (
              <div key={im.url} className="ig-thumb">
                <img src={im.url} alt="" draggable={false} />
                <button type="button" className="ig-thumb-x" aria-label="Remove image" onClick={() => setImages(list => list.filter((_, j) => j !== i))}>
                  <Icon name="x" size={12} />
                </button>
              </div>
            ))}
            {Array.from({ length: uploading }, (_, i) => <div key={`up-${i}`} className="ig-thumb is-loading"><span className="skel" /></div>)}
          </div>
        )}
        <button type="button" className="ig-drop-cta" onClick={() => fileRef.current?.click()}>
          <Icon name="image" size={18} />
          <span><strong>Drop images here</strong>, paste, or click to choose</span>
        </button>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      </div>
    </Dialog>
  );
}

// ── The card on the board ─────────────────────────────────────

/** A small copy for the card; the original if that fails. */
function CardImage({ url }) {
  useThumbsWorking();
  const [failed, setFailed] = useState(false);
  const src = failed ? url : thumbUrl(url, thumbWidth(240));
  return (
    <img
      src={src} alt="" loading="lazy" decoding="async" draggable={false}
      onError={() => { if (!failed && src !== url) { setFailed(true); thumbFailed(); } }}
    />
  );
}

export function GalleryCard({ entry, onOpen }) {
  const { projects } = useProjects();
  const project = projects.find(p => p.id === entry.project_id);
  const imgs = entry.images || [];
  const shown = imgs.slice(0, 4);
  const more = imgs.length - shown.length;
  return (
    <>
      <button type="button" className={`ig-collage n-${shown.length}`} onClick={onOpen} aria-label={`Open ${entry.subject}`}>
        {shown.map((im, i) => (
          <span key={im.url} className="ig-collage-cell">
            <CardImage url={im.url} />
            {i === shown.length - 1 && more > 0 && <span className="ig-more">+{more}</span>}
          </span>
        ))}
      </button>
      <div className="ig-card-meta">
        <span className="ig-count"><Icon name="image" size={13} />{imgs.length} image{imgs.length === 1 ? '' : 's'}</span>
        {project && <span className="ig-card-proj"><ProjectSwatch project={project} />{project.name}</span>}
      </div>
    </>
  );
}

// ── The board: zoom with the wheel, drag to move around ───────

const CELL = 380; // width of an image placed automatically
const GAP = 28;
const MIN_K = 0.05;
const MAX_K = 8;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Give images without a spot one, in columns (shortest column first). */
function placeAll(images) {
  const placed = images.filter(im => Number.isFinite(im.x));
  const loose = images.filter(im => !Number.isFinite(im.x));
  if (!loose.length) return images;
  const cols = Math.max(1, Math.round(Math.sqrt(images.length * 1.4)));
  const startY = placed.length ? Math.max(...placed.map(im => im.y + (im.size || CELL) * ratio(im))) + GAP * 3 : 0;
  const heights = Array(cols).fill(startY);
  const spots = new Map();
  loose.forEach(im => {
    const c = heights.indexOf(Math.min(...heights));
    spots.set(im, { x: c * (CELL + GAP), y: heights[c], size: CELL });
    heights[c] += CELL * ratio(im) + GAP;
  });
  return images.map(im => (spots.has(im) ? { ...im, ...spots.get(im) } : im));
}
function ratio(im) { return im.w && im.h ? im.h / im.w : 0.75; }

function bounds(images) {
  if (!images.length) return { x: 0, y: 0, w: 1, h: 1 };
  const xs = images.map(im => im.x);
  const ys = images.map(im => im.y);
  const x2 = images.map(im => im.x + (im.size || CELL));
  const y2 = images.map(im => im.y + (im.size || CELL) * ratio(im));
  const x = Math.min(...xs); const y = Math.min(...ys);
  return { x, y, w: Math.max(...x2) - x, h: Math.max(...y2) - y };
}

/**
 * One image on the board, at the size it's drawn: a small copy while zoomed
 * out, a bigger one once you zoom in (kept showing the smaller one until
 * the bigger one has loaded, so it never goes blank). It never steps back
 * down: what's loaded stays.
 */
const BoardImage = React.memo(function BoardImage({ im, drawnPx, ready }) {
  const working = useThumbsWorking();
  const [failed, setFailed] = useState(false);
  const useThumbs = working && !failed;
  // The size to show, updated a moment after zooming stops.
  const target = ready ? thumbWidth(drawnPx) : null;
  const [want, setWant] = useState(target);
  useEffect(() => {
    if (target == null) return undefined;
    const t = setTimeout(() => setWant(w => (w == null || target > w ? target : w)), want == null ? 0 : 180);
    return () => clearTimeout(t);
  }, [target, want]);
  // The best size that has actually loaded.
  const [shown, setShown] = useState(null);
  useEffect(() => {
    if (!useThumbs || want == null || (shown != null && shown >= want)) return undefined;
    const src = thumbUrl(im.url, want);
    if (shown == null) { setShown(want); return undefined; } // first one: let the <img> load it
    const pre = new Image();
    pre.decoding = 'async';
    pre.onload = () => setShown(s => (s == null || want > s ? want : s));
    pre.onerror = () => {};
    pre.src = src;
    return () => { pre.onload = null; };
  }, [want, shown, useThumbs, im.url]);

  const src = !useThumbs ? (ready ? im.url : null) : shown != null ? thumbUrl(im.url, shown) : null;
  if (!src) return <span className="ib-ph" />;
  return (
    <img
      src={src} alt={im.name || ''} draggable={false} decoding="async"
      onError={() => { if (useThumbs && src !== im.url) { setFailed(true); thumbFailed(); } }}
    />
  );
});

export function InspoBoard({ entry, onClose, canEdit = true }) {
  const { activeTeamId } = useTeam();
  const [images, setImages] = useState(() => placeAll(entry.images || []));
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [panning, setPanning] = useState(false);
  const [moving, setMoving] = useState(null); // index being dragged
  const [over, setOver] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [fitted, setFitted] = useState(false);
  const stageRef = useRef(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const saveTimer = useRef(null);
  const fileRef = useRef(null);

  useEscapeStack(onClose);

  // Save the arrangement a moment after the last change.
  const persist = useCallback((next) => {
    if (!canEdit) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      const { error } = await saveGallery({ entry, images: next });
      if (error) toast(error.message, { icon: 'alert' });
    }, 500);
  }, [entry, canEdit]);
  useEffect(() => () => clearTimeout(saveTimer.current), []);

  // Images that were never placed get a spot once, saved so it sticks.
  const placedOnce = useRef(false);
  useEffect(() => {
    if (placedOnce.current) return;
    placedOnce.current = true;
    if ((entry.images || []).some(im => !Number.isFinite(im.x))) persist(imagesRef.current);
  }, [entry.images, persist]);

  const fit = useCallback((box, pad = 60) => {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const b = box || bounds(imagesRef.current);
    const k = clamp(Math.min((r.width - pad * 2) / b.w, (r.height - pad * 2) / b.h), MIN_K, 2);
    setView({ k, x: (r.width - b.w * k) / 2 - b.x * k, y: (r.height - b.h * k) / 2 - b.y * k });
  }, []);
  // Fit everything once the board has a size (it mounts before it's on screen).
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    let done = false;
    const ro = new ResizeObserver(() => {
      if (done || el.clientWidth < 10 || el.clientHeight < 10) return;
      done = true;
      fit();
      setFitted(true);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  const zoomAt = useCallback((factor, cx, cy) => {
    setView(v => {
      const k = clamp(v.k * factor, MIN_K, MAX_K);
      const f = k / v.k;
      return { k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f };
    });
  }, []);
  const zoomCenter = (factor) => {
    const r = stageRef.current.getBoundingClientRect();
    zoomAt(factor, r.width / 2, r.height / 2);
  };

  // Scroll wheel zooms around the pointer (pinch on a trackpad too).
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // Keys: + / - zoom, 0 fits everything.
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest?.('input, textarea')) return;
      if (e.key === '+' || e.key === '=') zoomCenter(1.25);
      else if (e.key === '-' || e.key === '_') zoomCenter(0.8);
      else if (e.key === '0') fit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Drag the background to move around; drag an image to move it.
  const onPointerDown = (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    const idx = e.target.closest?.('.ib-item')?.dataset.index;
    const start = { px: e.clientX, py: e.clientY, view: viewRef.current };
    const moveImage = canEdit && idx != null && e.button === 0;
    const i = Number(idx);
    const from = moveImage ? { ...imagesRef.current[i] } : null;
    let moved = false;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (moveImage) setMoving(i); else setPanning(true);
    const onMove = (ev) => {
      const dx = ev.clientX - start.px;
      const dy = ev.clientY - start.py;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      if (moveImage) {
        const k = viewRef.current.k;
        setImages(list => list.map((im, j) => (j === i ? { ...im, x: from.x + dx / k, y: from.y + dy / k } : im)));
      } else {
        setView({ ...start.view, x: start.view.x + dx, y: start.view.y + dy });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setPanning(false); setMoving(null);
      if (moveImage && moved) {
        // Dropped on top: it comes to the front.
        const list = imagesRef.current;
        const next = [...list.filter((_, j) => j !== i), list[i]];
        setImages(next);
        persist(next);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Double-click an image to zoom to it; the background, to see everything.
  const onDoubleClick = (e) => {
    const idx = e.target.closest?.('.ib-item')?.dataset.index;
    if (idx == null) { fit(); return; }
    const im = imagesRef.current[Number(idx)];
    const s = im.size || CELL;
    fit({ x: im.x, y: im.y, w: s, h: s * ratio(im) }, 40);
  };

  const removeAt = (i) => {
    const next = imagesRef.current.filter((_, j) => j !== i);
    if (!next.length) { toast('A gallery needs at least one image', { icon: 'alert' }); return; }
    setImages(next);
    persist(next);
  };
  const resizeAt = (i, f) => {
    const next = imagesRef.current.map((im, j) => (j === i ? { ...im, size: clamp((im.size || CELL) * f, 80, 4000) } : im));
    setImages(next);
    persist(next);
  };
  const onItemMenu = (e, i) => {
    const im = imagesRef.current[i];
    openContextMenu(e, {
      title: im.name || 'Image',
      items: [
        { icon: 'external', label: 'Open original', onClick: () => window.open(im.url, '_blank', 'noopener') },
        { icon: 'link', label: 'Copy image link', onClick: () => copyText(im.url, 'Link copied') },
        ...(canEdit ? ['-',
          { icon: 'plus', label: 'Make bigger', onClick: () => resizeAt(i, 1.5) },
          { icon: 'minus', label: 'Make smaller', onClick: () => resizeAt(i, 1 / 1.5) },
          '-',
          { icon: 'trash', label: 'Remove from gallery', danger: true, onClick: () => removeAt(i) }] : []),
      ],
    });
  };

  // Drop or pick images to add them where you dropped (or in the middle).
  const addFiles = async (files, at) => {
    const list = imageFiles(files);
    if (!list.length || !canEdit) return;
    setUploading(n => n + list.length);
    try {
      const up = await uploadImages(activeTeamId, list);
      const v = viewRef.current;
      const r = stageRef.current.getBoundingClientRect();
      const px = at ? at.x - r.left : r.width / 2;
      const py = at ? at.y - r.top : r.height / 2;
      const ox = (px - v.x) / v.k;
      const oy = (py - v.y) / v.k;
      const placed = up.map((im, n) => ({ ...im, x: ox + n * (CELL + GAP) / 2, y: oy + n * GAP, size: CELL }));
      const next = [...imagesRef.current, ...placed];
      setImages(next);
      persist(next);
    } catch (e) {
      toast(e.message || 'Could not upload', { icon: 'alert' });
    }
    setUploading(n => n - list.length);
  };

  const pct = Math.round(view.k * 100);
  const sorted = useMemo(() => images.map((im, i) => ({ im, i })), [images]);

  return (
    <ModalPortal onDismiss={onClose}>
      <div className="ib" role="dialog" aria-modal="true" aria-label={entry.subject}>
        <header className="ib-bar">
          <div className="ib-title">
            <Icon name="image" size={16} />
            <span className="truncate">{entry.subject}</span>
            <span className="ib-count">{images.length}</span>
          </div>
          <div className="ib-tools">
            <span className="ib-hint hide-phone">Scroll to zoom · drag to move{canEdit ? ' · drag an image to rearrange' : ''}</span>
            {canEdit && (
              <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()} disabled={uploading > 0}>
                <Icon name="plus" size={14} />{uploading ? 'Uploading…' : 'Add images'}
              </button>
            )}
            <div className="ib-zoom">
              <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={() => zoomCenter(0.8)} aria-label="Zoom out"><Icon name="minus" size={15} /></button>
              <button type="button" className="btn btn-ghost btn-sm ib-pct mono" onClick={() => fit()} title="Fit everything (0)">{pct}%</button>
              <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={() => zoomCenter(1.25)} aria-label="Zoom in"><Icon name="plus" size={15} /></button>
              <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={() => fit()} aria-label="Fit everything"><Icon name="maximize" size={15} /></button>
            </div>
            <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={onClose} aria-label="Close"><Icon name="x" size={17} /></button>
          </div>
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
        </header>
        <div
          ref={stageRef}
          className={`ib-stage ${panning ? 'is-panning' : ''} ${moving != null ? 'is-moving' : ''} ${over ? 'is-over' : ''}`}
          onPointerDown={onPointerDown}
          onDoubleClick={onDoubleClick}
          onDragOver={(e) => { if (canEdit) { e.preventDefault(); setOver(true); } }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files, { x: e.clientX, y: e.clientY }); }}
          style={{ '--grid': `${24 * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        >
          <div className="ib-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
            {sorted.map(({ im, i }) => (
              <div
                key={`${im.url}-${i}`}
                data-index={i}
                className={`ib-item ${moving === i ? 'is-moving' : ''}`}
                style={{ left: im.x, top: im.y, width: im.size || CELL, aspectRatio: im.w && im.h ? `${im.w} / ${im.h}` : undefined }}
                onContextMenu={(e) => onItemMenu(e, i)}
              >
                <BoardImage im={im} drawnPx={(im.size || CELL) * view.k} ready={fitted} />
              </div>
            ))}
          </div>
          {over && <div className="ib-drop-note">Drop to add images here</div>}
        </div>
      </div>
    </ModalPortal>
  );
}
