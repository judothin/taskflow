import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toggleFold, withClass } from '../lib/fold';
import ModalPortal from './ModalPortal';
import { Icon, Avatar, useEscapeStack, ago, fullName, longDate } from '../ui';
import { pinOf, isPdf, loadPdfjs } from '../lib/filePins';
import './FileReview.css';

// ══════════════════════════════════════════════════════════════
// Open an image or PDF from a comment and pin replies to spots on it.
// Click anywhere on the file to drop a pin and write a reply; every pin
// shows on the file, numbered, and opens to show its comment. The replies
// also appear in the task's thread, under the comment the file came from.
//
// Scroll to zoom (around the pointer), drag to move around. A drag never
// drops a pin; a plain click does.
// ══════════════════════════════════════════════════════════════

const MAX_PAGES = 80;
const MIN_ZOOM = 1; // fitted to the window: zoom in from there, never smaller
const MAX_ZOOM = 6;
const PAD_X = 128;  // .fr-stage side padding, both sides
const PAD_Y = 72;   // .fr-stage top + bottom padding
const clampZoom = (z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
// The app scales the whole page (html { zoom }), so screen pixels from
// getBoundingClientRect and pointer events differ from the CSS pixels that
// scrollLeft uses. This is screen px per CSS px for an element.
const scaleOf = (el) => (el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1) || 1;

export default function FileReview({
  files, index = 0, onIndex, sourceId, comments, numbers, byId, uid, focus = null,
  onPost, onMenu, renderComposer, renderBody, onClose,
}) {
  const file = files[Math.min(index, files.length - 1)];
  const pdf = isPdf(file);
  const [draft, setDraft] = useState(null);          // { page, x, y }
  const [active, setActive] = useState(focus);        // pinned comment id
  const [expanded, setExpanded] = useState({});       // side list: full text
  const stage = useRef(null);
  const backdropDown = useRef(false);

  // ── Zoom: 1 = fit. Sizes are real layout sizes (not a CSS transform), so
  // the stage scrolls normally and pins stay crisp and clickable.
  const [zoom, setZoom] = useState(1);
  const rendered = useRef(1);          // the zoom currently on screen
  const anchor = useRef(null);         // keep this point under the pointer
  const [box, setBox] = useState({ w: 0, h: 0 });   // stage's usable size
  const [natural, setNatural] = useState(null);     // image's own size
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const measure = () => setBox({ w: Math.max(200, el.clientWidth - PAD_X), h: Math.max(200, el.clientHeight - PAD_Y) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fitW = pdf
    ? Math.min(920, box.w)
    : natural ? Math.min(natural.w, box.w, box.h * (natural.w / natural.h)) : 0;
  const shownW = fitW ? Math.round(fitW * zoom) : 0;

  const zoomTo = useCallback((next, cx, cy) => {
    const el = stage.current;
    const content = el?.querySelector('.fr-content');
    if (!el || !content) return;
    const z = clampZoom(next);
    const k = z / rendered.current;
    if (Math.abs(k - 1) < 0.001) return;
    const r = el.getBoundingClientRect();
    const c = content.getBoundingClientRect();
    const sc = scaleOf(el);
    // All in CSS px: where the pointer is in the stage, and its spot on the
    // file in the size the file is about to be.
    const mx = (cx == null ? r.width / 2 : cx - r.left) / sc;
    const my = (cy == null ? r.height / 2 : cy - r.top) / sc;
    anchor.current = { px: (mx - (c.left - r.left) / sc) * k, py: (my - (c.top - r.top) / sc) * k, mx, my };
    setZoom(z);
  }, []);

  useLayoutEffect(() => {
    rendered.current = zoom;
    const a = anchor.current;
    anchor.current = null;
    const el = stage.current;
    const content = el?.querySelector('.fr-content');
    if (!a || !el || !content) return;
    const r = el.getBoundingClientRect();
    const c = content.getBoundingClientRect();
    const sc = scaleOf(el);
    el.scrollLeft = (c.left - r.left) / sc + el.scrollLeft + a.px - a.mx;
    el.scrollTop = (c.top - r.top) / sc + el.scrollTop + a.py - a.my;
  }, [zoom]);

  // Scroll (or pinch on a trackpad) zooms. Not inside a pin's note, which
  // scrolls its own text.
  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (e.target.closest?.('.fr-pop')) return;
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      zoomTo(rendered.current * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomTo]);

  // ── Drag to move around (mouse and pen; touch scrolls natively) ──
  const drag = useRef(null);
  const dragged = useRef(false);
  const [grabbing, setGrabbing] = useState(false);
  const onPointerDown = (e) => {
    if (e.button !== 0 || e.pointerType === 'touch') return;
    if (e.target.closest('.fr-pin, .fr-pop, .fr-nav, button, a, textarea, input')) return;
    const el = stage.current;
    dragged.current = false;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, id: e.pointerId, sc: scaleOf(el) };
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!dragged.current) {
      if (Math.hypot(dx, dy) < 5) return;
      dragged.current = true;
      setGrabbing(true);
      try { stage.current.setPointerCapture(d.id); } catch { /* fine without */ }
    }
    // Follows the pointer exactly, whatever the page's scale.
    stage.current.scrollLeft = d.left - dx / d.sc;
    stage.current.scrollTop = d.top - dy / d.sc;
  };
  const endDrag = () => { drag.current = null; setGrabbing(false); };
  // The click that ends a drag isn't a click.
  const wasDrag = () => { if (!dragged.current) return false; dragged.current = false; return true; };

  const pins = useMemo(() => comments
    .filter(c => { const p = pinOf(c); return p && p.url === file?.url && !c.failed; })
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))), [comments, file]);

  // Moving to another file closes whatever was open on the last one.
  useEffect(() => { setDraft(null); setZoom(1); setNatural(null); }, [file?.url]);

  useEscapeStack(() => {
    if (draft) setDraft(null);
    else if (active) setActive(null);
    else onClose();
  });

  // Left / right step through the comment's files (not while typing).
  useEffect(() => {
    if (files.length < 2) return undefined;
    const onKey = (e) => {
      if (/^(INPUT|TEXTAREA)$/.test(e.target?.tagName) || e.target?.isContentEditable) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); onIndex((index - 1 + files.length) % files.length); }
      if (e.key === 'ArrowRight') { e.preventDefault(); onIndex((index + 1) % files.length); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [files.length, index, onIndex]);

  // + / − zoom, 0 fits (not while typing).
  useEffect(() => {
    const onKey = (e) => {
      if (/^(INPUT|TEXTAREA)$/.test(e.target?.tagName) || e.target?.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomTo(rendered.current * 1.25); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomTo(rendered.current / 1.25); }
      else if (e.key === '0') { e.preventDefault(); zoomTo(1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomTo]);

  // Bring a pin into view (from the side list, or when opened on one).
  const reveal = useCallback((id) => {
    const el = stage.current?.querySelector(`[data-pin="${id}"]`);
    el?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  }, []);
  const [pagesReady, setPagesReady] = useState(0);
  const revealed = useRef(false);
  useEffect(() => {
    if (!focus || revealed.current) return;
    if (stage.current?.querySelector(`[data-pin="${focus}"]`)) { revealed.current = true; reveal(focus); }
  }, [focus, reveal, pagesReady, pins.length]);

  const place = (e, page) => {
    if (wasDrag()) return;
    if (e.target.closest('.fr-pin, .fr-pop')) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    setActive(null);
    setDraft({ page, x, y });
  };

  const send = async ({ body, mentions }) => {
    if (!draft || !body) return false;
    const pin = { kind: 'pin', of: sourceId, url: file.url, name: file.name, type: file.type || (pdf ? 'application/pdf' : 'image'), page: draft.page, x: +draft.x.toFixed(4), y: +draft.y.toFixed(4) };
    const at = draft;
    setDraft(null);
    const id = await onPost({ body, mentions, attachments: [pin] });
    if (!id) { setDraft(at); return false; }
    setActive(id);
    return true;
  };

  const pinsOn = (page) => pins.filter(c => (pinOf(c).page || 1) === page);

  const layer = (page) => (
    <>
      {pinsOn(page).map(c => (
        <Pin
          key={c.id}
          c={c}
          n={numbers[c.id]}
          author={byId[c.user_id]}
          open={active === c.id}
          onToggle={() => { setDraft(null); setActive(a => (a === c.id ? null : c.id)); }}
          onMenu={(e) => onMenu(e, c)}
          renderBody={renderBody}
        />
      ))}
      {draft && draft.page === page && (
        <div className="fr-draft" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%` }}>
          <span className="fr-pin-dot is-draft"><Icon name="plus" size={12} stroke={2.6} /></span>
          <div className={`fr-pop ${draft.x > 0.62 ? 'is-left' : ''}`} onClick={e => e.stopPropagation()}>
            {renderComposer({ onPost: send, onCancel: () => setDraft(null) })}
          </div>
        </div>
      )}
    </>
  );

  if (!file) return null;

  return (
    <ModalPortal>
      {/* A window over a dimmed page: click outside it (not a drag that ends there) to close. */}
      <div
        className="fr"
        onPointerDown={(e) => { backdropDown.current = e.target === e.currentTarget; }}
        onClick={(e) => { if (e.target === e.currentTarget && backdropDown.current) onClose(); }}
      >
      <div className="fr-win" role="dialog" aria-modal="true" aria-label={`Review ${file.name || 'file'}`}>
        <header className="fr-top">
          <span className="fr-file-ico"><Icon name={pdf ? 'file' : 'image'} size={15} /></span>
          <b className="fr-name truncate" title={file.name}>{file.name || (pdf ? 'PDF' : 'Image')}</b>
          {files.length > 1 && <span className="fr-count mono">{index + 1} / {files.length}</span>}
          <span className="spacer" />
          <span className="fr-hint t-3 hide-phone" title="Scroll to zoom · drag to move around"><Icon name="pin" size={13} /> Click anywhere on it to comment</span>
          <span className="fr-zoom" role="group" aria-label="Zoom">
            <button type="button" className="fr-zoom-btn" onClick={() => zoomTo(zoom / 1.25)} disabled={zoom <= MIN_ZOOM + 0.001} title="Zoom out (−)" aria-label="Zoom out"><Icon name="minus" size={14} /></button>
            <button type="button" className="fr-zoom-val mono" onClick={() => zoomTo(1)} title="Fit (0)">{Math.round(zoom * 100)}%</button>
            <button type="button" className="fr-zoom-btn" onClick={() => zoomTo(zoom * 1.25)} disabled={zoom >= MAX_ZOOM - 0.001} title="Zoom in (+)" aria-label="Zoom in"><Icon name="plus" size={14} /></button>
          </span>
          <a className="fr-btn" href={file.url} target="_blank" rel="noopener noreferrer" title="Open original" aria-label="Open original"><Icon name="external" size={15} /></a>
          <a className="fr-btn" href={file.url} download={file.name} title="Download" aria-label="Download"><Icon name="download" size={15} /></a>
          <button type="button" className="fr-btn" onClick={onClose} title="Close (Esc)" aria-label="Close"><Icon name="x" size={16} /></button>
        </header>

        <div className="fr-body">
          <div className="fr-view">
          <div
            className={`fr-stage ${grabbing ? 'is-grabbing' : ''}`}
            ref={stage}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onClick={(e) => { if (wasDrag()) return; if (e.target === e.currentTarget) { setDraft(null); setActive(null); } }}
          >
            {pdf
              ? <PdfPages key={file.url} url={file.url} width={shownW} stage={stage} onReady={setPagesReady} onPlace={place} layer={layer} />
              : (
                <div className="fr-page is-image fr-content" onClick={(e) => place(e, 1)}>
                  <img
                    key={file.url}
                    src={file.url}
                    alt={file.name || ''}
                    draggable={false}
                    style={shownW ? { width: shownW, maxWidth: 'none', maxHeight: 'none' } : undefined}
                    onLoad={(e) => { setNatural({ w: e.currentTarget.naturalWidth || 1, h: e.currentTarget.naturalHeight || 1 }); setPagesReady(n => n + 1); }}
                  />
                  {layer(1)}
                </div>
              )}
          </div>
            {files.length > 1 && (
              <>
                <button type="button" className="fr-nav is-prev" aria-label="Previous file" onClick={() => onIndex((index - 1 + files.length) % files.length)}><Icon name="chevronLeft" size={20} stroke={2.2} /></button>
                <button type="button" className="fr-nav is-next" aria-label="Next file" onClick={() => onIndex((index + 1) % files.length)}><Icon name="chevronRight" size={20} stroke={2.2} /></button>
              </>
            )}
          </div>

          <aside className="fr-side">
            <div className="fr-side-head">
              <b>Pinned comments</b>
              {pins.length > 0 && <span className="fr-side-count">{pins.length}</span>}
            </div>
            {pins.length === 0 ? (
              <div className="fr-empty">
                <span className="fr-empty-ico"><Icon name="pin" size={18} /></span>
                <p>No pins yet.</p>
                <p className="t-3">Click a spot on the {pdf ? 'PDF' : 'image'} to leave a comment right there. Everyone who opens it will see it.</p>
              </div>
            ) : (
              <ol className="fr-list">
                {pins.map(c => {
                  const p = pinOf(c);
                  const who = byId[c.user_id];
                  const long = (c.body || '').length > 140;
                  return (
                    <li key={c.id}>
                      <div
                        role="button"
                        tabIndex={0}
                        className={`fr-item ${active === c.id ? 'is-on' : ''} ${c.pending ? 'is-pending' : ''}`}
                        onClick={() => { setDraft(null); setActive(c.id); reveal(c.id); }}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActive(c.id); reveal(c.id); } }}
                        onContextMenu={(e) => onMenu(e, c)}
                      >
                        <span className="fr-num">{numbers[c.id] || '•'}</span>
                        <div className="fr-item-main">
                          <div className="fr-item-head">
                            <Avatar person={who || null} name={who ? fullName(who) : 'Someone'} size={18} />
                            <b className="truncate">{c.user_id === uid ? 'You' : who ? fullName(who) : 'Someone'}</b>
                            <span className="t-4" title={longDate(c.created_at)}>{c.pending ? 'Posting…' : ago(c.created_at)}</span>
                            {pdf && <span className="fr-page-tag mono">p.{p.page || 1}</span>}
                          </div>
                          <div className={`fr-item-body ${long && !expanded[c.id] ? 'is-clamped' : ''}`}>{renderBody(c.body)}</div>
                          {long && (
                            <button type="button" className="fr-more" onClick={(e) => { e.stopPropagation(); toggleFold(e.currentTarget.previousElementSibling, !!expanded[c.id], (v) => setExpanded(x => ({ ...x, [c.id]: v })), { closed: withClass('is-clamped') }); }}>
                              {expanded[c.id] ? 'Show less' : 'Show more'}
                            </button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </aside>
        </div>
      </div>
      </div>
    </ModalPortal>
  );
}

// ── One pin: a numbered dot that opens into its comment ──
// Hovering shows the comment; clicking keeps it open until you close it.
// A short delay on leaving lets the pointer cross from the dot to the note.
function Pin({ c, n, author, open, onToggle, onMenu, renderBody }) {
  const p = pinOf(c);
  const name = author ? fullName(author) : 'Someone';
  const [hover, setHover] = useState(false);
  const leave = useRef(0);
  useEffect(() => () => clearTimeout(leave.current), []);
  const enter = () => { clearTimeout(leave.current); setHover(true); };
  const exit = () => { clearTimeout(leave.current); leave.current = setTimeout(() => setHover(false), 140); };
  const shown = open || hover;
  return (
    <div
      className={`fr-pin ${shown ? 'is-open' : ''} ${c.pending ? 'is-pending' : ''}`}
      data-pin={c.id}
      style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
      onMouseEnter={enter}
      onMouseLeave={exit}
    >
      <button type="button" className="fr-pin-dot" onClick={(e) => { e.stopPropagation(); onToggle(); }} aria-expanded={open} aria-label={`Pin ${n || ''} by ${name}`}>
        {n || '•'}
      </button>
      {shown && (
        <div className={`fr-pop is-note ${p.x > 0.62 ? 'is-left' : ''}`} onClick={e => e.stopPropagation()} onContextMenu={onMenu}>
          <div className="fr-note-head">
            <Avatar person={author || null} name={name} size={22} />
            <b className="truncate">{name}</b>
            <span className="t-4" title={longDate(c.created_at)}>{c.pending ? 'Posting…' : ago(c.created_at)}</span>
            <span className="spacer" />
            <button type="button" className="fr-note-btn" onClick={onMenu} aria-label="More"><Icon name="more" size={14} /></button>
            <button type="button" className="fr-note-btn" onClick={() => { setHover(false); if (open) onToggle(); }} aria-label="Close"><Icon name="x" size={13} /></button>
          </div>
          <div className="fr-note-body">{renderBody(c.body)}</div>
        </div>
      )}
    </div>
  );
}

// ── PDF pages, drawn with pdf.js ──
// width: the pages' on-screen width (grows as you zoom in). Pages near the
// view are drawn sharp at that size; ones further away stay at a modest
// resolution, so a long PDF at 400% doesn't hold gigabytes of pixels.
const MAX_CANVAS_W = 4096;   // px, sharpest a page gets
const FAR_CANVAS_W = 1100;   // px, pages out of view

function PdfPages({ url, width, stage, onReady, onPlace, layer }) {
  const [pages, setPages] = useState(null);   // [{ w, h }] at scale 1
  const [error, setError] = useState(null);
  const canvases = useRef([]);
  const docRef = useRef(null);
  const drawRef = useRef(() => {});

  useEffect(() => {
    let live = true;
    let task = null;
    setPages(null); setError(null);
    loadPdfjs().then(async (pdfjs) => {
      task = pdfjs.getDocument({ url, isEvalSupported: false });
      const doc = await task.promise;
      if (!live) { doc.destroy(); return; }
      docRef.current = doc;
      const n = Math.min(doc.numPages, MAX_PAGES);
      const sizes = [];
      for (let i = 1; i <= n; i++) {
        const pg = await doc.getPage(i);
        const v = pg.getViewport({ scale: 1 });
        sizes.push({ w: v.width, h: v.height, more: i === n && doc.numPages > n ? doc.numPages - n : 0 });
      }
      if (live) setPages(sizes);
    }).catch((e) => { if (live) setError(e?.message || 'Couldn’t open this PDF'); });
    return () => {
      live = false;
      task?.destroy?.();
      docRef.current?.destroy?.();
      docRef.current = null;
    };
  }, [url]);

  // One drawing pass at a time; asking again mid-pass restarts it after the
  // page being drawn, with the newest sizes.
  useEffect(() => {
    if (!pages) return undefined;
    let live = true;
    let running = false;
    let again = false;
    const pass = async () => {
      if (running) { again = true; return; }
      running = true;
      do {
        again = false;
        const doc = docRef.current;
        const box = stage.current?.getBoundingClientRect();
        if (!doc || !box) break;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        for (let i = 0; i < pages.length && live && !again; i++) {
          const canvas = canvases.current[i];
          if (!canvas) continue;
          const r = canvas.parentElement.getBoundingClientRect();
          const near = r.bottom > box.top - box.height && r.top < box.bottom + box.height;
          const sharp = Math.min(MAX_CANVAS_W, Math.round(r.width * dpr));
          const target = near ? sharp : Math.min(sharp, FAR_CANVAS_W);
          // Already about right (or a far page that's merely sharper than needed).
          if (canvas.width && Math.abs(canvas.width - target) / target < 0.04) continue;
          if (!near && canvas.width && canvas.width >= target && canvas.width <= FAR_CANVAS_W * 1.05) continue;
          const pg = await doc.getPage(i + 1);
          if (!live) break;
          const v = pg.getViewport({ scale: target / pages[i].w });
          // Draw off-screen, then swap in, so a page never flashes blank.
          const off = document.createElement('canvas');
          off.width = Math.round(v.width);
          off.height = Math.round(v.height);
          try {
            await pg.render({ canvasContext: off.getContext('2d'), viewport: v, canvas: off }).promise;
          } catch { continue; }
          if (!live) break;
          canvas.width = off.width;
          canvas.height = off.height;
          canvas.getContext('2d').drawImage(off, 0, 0);
          off.width = 0; off.height = 0;
          onReady(n => n + 1);
        }
      } while (again && live);
      running = false;
    };
    let t = 0;
    const soon = () => { clearTimeout(t); t = setTimeout(pass, 160); };
    drawRef.current = soon;
    pass();
    const el = stage.current;
    el?.addEventListener('scroll', soon, { passive: true });
    return () => { live = false; clearTimeout(t); el?.removeEventListener('scroll', soon); drawRef.current = () => {}; };
  }, [pages, stage, onReady]);

  // Zooming changes the pages' size: redraw once it settles.
  useEffect(() => { drawRef.current(); }, [width]);

  if (error) {
    return (
      <div className="fr-pdf-msg">
        <Icon name="alert" size={18} />
        <p>Couldn’t show this PDF here.</p>
        <a className="btn btn-sm" href={url} target="_blank" rel="noopener noreferrer">Open it in a new tab</a>
      </div>
    );
  }
  if (!pages) return <div className="fr-pdf-msg"><span className="spinner" /></div>;

  return (
    <div className="fr-pages fr-content" style={width ? { width, maxWidth: 'none' } : undefined}>
      {pages.map((s, i) => (
        <React.Fragment key={i}>
          <div className="fr-page is-pdf" style={{ aspectRatio: `${s.w} / ${s.h}` }} onClick={(e) => onPlace(e, i + 1)}>
            <canvas ref={el => { canvases.current[i] = el; }} />
            {layer(i + 1)}
            <span className="fr-page-no mono">{i + 1}</span>
          </div>
          {s.more > 0 && <p className="fr-pdf-more t-3">{s.more} more page{s.more === 1 ? '' : 's'} not shown. Open the original to see them.</p>}
        </React.Fragment>
      ))}
    </div>
  );
}
