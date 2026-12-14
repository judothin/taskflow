import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ModalPortal from './ModalPortal';
import { Icon, Avatar, useEscapeStack, ago, fullName, longDate } from '../ui';
import { pinOf, isPdf, loadPdfjs } from '../lib/filePins';
import './FileReview.css';

// ══════════════════════════════════════════════════════════════
// Open an image or PDF from a comment and pin replies to spots on it.
// Click anywhere on the file to drop a pin and write a reply; every pin
// shows on the file, numbered, and opens to show its comment. The replies
// also appear in the task's thread, under the comment the file came from.
// ══════════════════════════════════════════════════════════════

const MAX_PAGES = 80;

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

  const pins = useMemo(() => comments
    .filter(c => { const p = pinOf(c); return p && p.url === file?.url && !c.failed; })
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))), [comments, file]);

  // Moving to another file closes whatever was open on the last one.
  useEffect(() => { setDraft(null); }, [file?.url]);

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
      <div className="fr" role="dialog" aria-modal="true" aria-label={`Review ${file.name || 'file'}`}>
        <header className="fr-top">
          <span className="fr-file-ico"><Icon name={pdf ? 'file' : 'image'} size={15} /></span>
          <b className="fr-name truncate" title={file.name}>{file.name || (pdf ? 'PDF' : 'Image')}</b>
          {files.length > 1 && <span className="fr-count mono">{index + 1} / {files.length}</span>}
          <span className="spacer" />
          <span className="fr-hint t-3"><Icon name="pin" size={13} /> Click anywhere on the file to pin a comment</span>
          <a className="fr-btn" href={file.url} target="_blank" rel="noopener noreferrer" title="Open original" aria-label="Open original"><Icon name="external" size={15} /></a>
          <a className="fr-btn" href={file.url} download={file.name} title="Download" aria-label="Download"><Icon name="download" size={15} /></a>
          <button type="button" className="fr-btn" onClick={onClose} title="Close (Esc)" aria-label="Close"><Icon name="x" size={16} /></button>
        </header>

        <div className="fr-body">
          <div className="fr-stage" ref={stage} onClick={(e) => { if (e.target === e.currentTarget) { setDraft(null); setActive(null); } }}>
            {pdf
              ? <PdfPages key={file.url} url={file.url} onReady={setPagesReady} onPlace={place} layer={layer} />
              : (
                <div className="fr-page is-image" onClick={(e) => place(e, 1)}>
                  <img key={file.url} src={file.url} alt={file.name || ''} draggable={false} onLoad={() => setPagesReady(n => n + 1)} />
                  {layer(1)}
                </div>
              )}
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
                            <button type="button" className="fr-more" onClick={(e) => { e.stopPropagation(); setExpanded(x => ({ ...x, [c.id]: !x[c.id] })); }}>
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
    </ModalPortal>
  );
}

// ── One pin: a numbered dot that opens into its comment ──
function Pin({ c, n, author, open, onToggle, onMenu, renderBody }) {
  const p = pinOf(c);
  const name = author ? fullName(author) : 'Someone';
  return (
    <div className={`fr-pin ${open ? 'is-open' : ''} ${c.pending ? 'is-pending' : ''}`} data-pin={c.id} style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}>
      <button type="button" className="fr-pin-dot" onClick={(e) => { e.stopPropagation(); onToggle(); }} aria-expanded={open} aria-label={`Pin ${n || ''} by ${name}`}>
        {n || '•'}
      </button>
      {!open && <span className="fr-pin-peek">{name}: {String(c.body || '').replace(/<@[0-9a-f-]{36}>/g, '@…').slice(0, 60)}</span>}
      {open && (
        <div className={`fr-pop is-note ${p.x > 0.62 ? 'is-left' : ''}`} onClick={e => e.stopPropagation()} onContextMenu={onMenu}>
          <div className="fr-note-head">
            <Avatar person={author || null} name={name} size={22} />
            <b className="truncate">{name}</b>
            <span className="t-4" title={longDate(c.created_at)}>{c.pending ? 'Posting…' : ago(c.created_at)}</span>
            <span className="spacer" />
            <button type="button" className="fr-note-btn" onClick={onMenu} aria-label="More"><Icon name="more" size={14} /></button>
            <button type="button" className="fr-note-btn" onClick={onToggle} aria-label="Collapse"><Icon name="x" size={13} /></button>
          </div>
          <div className="fr-note-body">{renderBody(c.body)}</div>
        </div>
      )}
    </div>
  );
}

// ── PDF pages, drawn with pdf.js ──
function PdfPages({ url, onReady, onPlace, layer }) {
  const [pages, setPages] = useState(null);   // [{ w, h }] at scale 1
  const [error, setError] = useState(null);
  const canvases = useRef([]);
  const docRef = useRef(null);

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

  // Draw each page once its box exists, sharp for the screen's pixel ratio.
  useLayoutEffect(() => {
    if (!pages || !docRef.current) return undefined;
    let live = true;
    const doc = docRef.current;
    (async () => {
      for (let i = 0; i < pages.length && live; i++) {
        const canvas = canvases.current[i];
        if (!canvas) continue;
        const pg = await doc.getPage(i + 1);
        const cssW = canvas.parentElement.clientWidth || pages[i].w;
        const scale = (cssW / pages[i].w) * Math.min(window.devicePixelRatio || 1, 2);
        const v = pg.getViewport({ scale });
        canvas.width = Math.round(v.width);
        canvas.height = Math.round(v.height);
        try { await pg.render({ canvasContext: canvas.getContext('2d'), viewport: v, canvas }).promise; } catch { /* page left blank */ }
        if (live) onReady(n => n + 1);
      }
    })();
    return () => { live = false; };
  }, [pages, onReady]);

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
    <div className="fr-pages">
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
