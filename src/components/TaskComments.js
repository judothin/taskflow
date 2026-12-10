import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import {
  fetchComments, addComment, editComment, deleteComment, likeComment, uploadCommentFile,
  encodeMentions, decodeMentions, MENTION_RE,
} from '../lib/taskComments';
import { peek, keep } from '../lib/instant';
import { openContextMenu, copyText } from '../lib/events';
import { noteCommentImages, forgetCommentImages } from '../lib/taskImages';
import { Icon, Avatar, Lightbox, Menu, useMenu, toast, ago, fullName, longDate } from '../ui';
import VideoPlayer, { isVideoAttachment } from './VideoPlayer';
import './TaskComments.css';

// ══════════════════════════════════════════════════════════════
// The bottom of a task: Comments / All activity, oldest or newest first,
// and a composer with @mentions, emoji and files.
// ══════════════════════════════════════════════════════════════

const EMOJI = ['👍', '🙏', '🎉', '✅', '👀', '🔥', '❤️', '😂', '😅', '🤔', '💯', '🚀', '⚠️', '❌', '💡', '📌'];
const uuid = () => (window.crypto?.randomUUID ? window.crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); }));
const fileSize = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n > 1024 ? `${Math.round(n / 1024)} KB` : `${n || 0} B`);
// Something else on the page (the task sheet) hands files to the composer.
export const COMMENT_FILES = 'tf-comment-files';

// dock: an element to render the composer into (the task sheet keeps it
// pinned to the bottom of the task, always in view). Without one it sits
// after the newest comment.
export default function TaskComments({ task, users = [], dock = null }) {
  const { user } = useAuth();
  const uid = user?.id;
  const { activeTeamId } = useTeam();
  const cacheKey = `comments:${task.id}`;
  const [comments, setComments] = useState(() => peek(cacheKey) || []);
  const [loaded, setLoaded] = useState(() => !!peek(cacheKey));
  const [missing, setMissing] = useState(false);
  const [tab, setTab] = useState('comments');
  const [editing, setEditing] = useState(null);
  const [gallery, setGallery] = useState(null);

  const byId = useMemo(() => Object.fromEntries(users.map(u => [u.id, u])), [users]);
  const nameOf = useCallback((id) => (byId[id] ? fullName(byId[id]) : ''), [byId]);

  useEffect(() => { keep(cacheKey, comments.filter(c => !c.pending), { persist: false }); }, [comments, cacheKey]);

  useEffect(() => {
    let live = true;
    fetchComments(task.id).then(list => {
      if (!live) return;
      setComments(prev => [...list, ...prev.filter(c => c.pending && !list.some(x => x.id === c.id))]);
      setLoaded(true);
    }).catch(e => {
      if (!live) return;
      setLoaded(true);
      if (/task_comments/.test(e.message || '')) setMissing(true);
      else toast(e.message, { icon: 'alert' });
    });
    const ch = supabase.channel(`task-comments:${task.id}:${Math.random().toString(36).slice(2, 7)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_comments', filter: `task_id=eq.${task.id}` }, (p) => {
        if (p.eventType === 'DELETE') { setComments(list => list.filter(c => c.id !== p.old.id)); return; }
        const c = p.new;
        setComments(list => {
          const i = list.findIndex(x => x.id === c.id);
          if (i < 0) return [...list, c];
          const next = [...list]; next[i] = { ...list[i], ...c, pending: false, failed: false }; return next;
        });
      })
      .subscribe();
    return () => { live = false; supabase.removeChannel(ch); };
  }, [task.id]);

  // ── Like a chat: with the composer pinned (dock), the task opens scrolled
  // to the newest comment, and stays there while they load, unless you've
  // scrolled away. Posting brings you back down.
  const scroller = useCallback(() => {
    let el = dock?.parentElement;
    while (el && el !== document.body) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) return el;
      el = el.parentElement;
    }
    return null;
  }, [dock]);
  const pinned = useRef(true);
  const toBottom = useCallback(() => {
    const el = scroller();
    if (el) el.scrollTop = el.scrollHeight;
  }, [scroller]);
  useEffect(() => {
    const el = scroller();
    if (!el) return undefined;
    const on = () => { pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; };
    el.addEventListener('scroll', on, { passive: true });
    return () => el.removeEventListener('scroll', on);
  }, [scroller, loaded]);
  useLayoutEffect(() => {
    // No comments yet: nothing to scroll to, so the task opens at its title.
    if (!dock || !loaded || !comments.length || !pinned.current) return undefined;
    toBottom();
    // Again once images and the like have taken their room.
    const t = setTimeout(() => { if (pinned.current) toBottom(); }, 350);
    return () => clearTimeout(t);
  }, [dock, loaded, comments.length, toBottom]);

  // ── Actions ──
  const post = async ({ body, mentions, attachments }) => {
    const id = uuid();
    const local = { id, task_id: task.id, team_id: activeTeamId, user_id: uid, body, mentions, attachments, likes: [], created_at: new Date().toISOString(), pending: true };
    pinned.current = true;
    setComments(list => [...list, local]);
    try {
      const saved = await addComment({ id, taskId: task.id, teamId: task.team_id || activeTeamId, body, mentions, attachments });
      setComments(list => list.map(c => (c.id === id ? { ...saved, pending: false } : c)));
      noteCommentImages(task.id, attachments); // its card shows the new picture
      return true;
    } catch (e) {
      setComments(list => list.map(c => (c.id === id ? { ...c, pending: false, failed: true } : c)));
      toast(e.message, { icon: 'alert' });
      return false;
    }
  };
  const retry = (c) => { setComments(list => list.filter(x => x.id !== c.id)); post(c); };
  const saveEdit = async (c, text, picked) => {
    const { body, mentions } = encodeMentions(text, picked);
    setEditing(null);
    if (!body || body === c.body) return;
    setComments(list => list.map(x => (x.id === c.id ? { ...x, body, mentions, edited_at: new Date().toISOString() } : x)));
    try { await editComment(c.id, body, mentions); } catch (e) { toast(e.message, { icon: 'alert' }); }
  };
  const remove = async (c) => {
    setComments(list => list.filter(x => x.id !== c.id));
    try { await deleteComment(c.id); forgetCommentImages(task.id); toast('Comment deleted', { icon: 'trash' }); } catch (e) {
      setComments(list => [...list, c].sort((a, b) => a.created_at.localeCompare(b.created_at)));
      toast(e.message, { icon: 'alert' });
    }
  };
  const like = async (c) => {
    const mine = (c.likes || []).includes(uid);
    const likes = mine ? c.likes.filter(x => x !== uid) : [...(c.likes || []), uid];
    setComments(list => list.map(x => (x.id === c.id ? { ...x, likes } : x)));
    try { await likeComment(c.id); } catch (e) { toast(e.message, { icon: 'alert' }); }
  };
  const menu = (e, c) => {
    if (c.pending) return;
    const mine = c.user_id === uid;
    openContextMenu(e, {
      title: mine ? 'Your comment' : `${nameOf(c.user_id) || 'Someone'}’s comment`,
      sub: longDate(c.created_at),
      items: [
        { icon: 'thumb', label: (c.likes || []).includes(uid) ? 'Unlike' : 'Like', onClick: () => like(c) },
        c.body && { icon: 'copy', label: 'Copy text', onClick: () => copyText(c.body.replace(MENTION_RE, (_, id) => `@${nameOf(id) || 'someone'}`), 'Copied') },
        mine && c.body && { icon: 'edit', label: 'Edit', onClick: () => setEditing(c.id) },
        mine && '-',
        mine && { icon: 'trash', label: 'Delete comment', danger: true, onClick: () => remove(c) },
      ].filter(Boolean),
    });
  };

  // ── Timeline ──
  const creator = byId[task.created_by];
  const events = useMemo(() => {
    const list = [{ kind: 'event', key: 'created', at: task.created_at || task.date_received, who: creator, whoName: creator ? fullName(creator) : (task.noticed_by || 'Someone'), text: 'created this task' }];
    if (tab === 'all') {
      (task.subtasks || []).forEach(s => {
        if (s.done && s.done_at) list.push({ kind: 'event', key: `s-${s.id}`, at: s.done_at, icon: 'check', text: <>completed <b>{s.text || 'a subtask'}</b></>, whoName: '' });
      });
      if (task.status === 'completed' && task.date_completed) {
        list.push({ kind: 'event', key: 'done', at: task.date_completed, icon: 'done', whoName: task.completed_by || 'Someone', text: 'marked this task complete', ok: true });
      }
    }
    comments.forEach(c => list.push({ kind: 'comment', key: c.id, at: c.created_at, c }));
    list.sort((a, b) => new Date(a.at || 0) - new Date(b.at || 0));
    return list;
  }, [task, creator, comments, tab]);

  if (missing) {
    return <p className="tc-missing t-3">Comments need <code>supabase-task-comments-migration.sql</code> run in Supabase.</p>;
  }

  const count = comments.filter(c => !c.failed).length;

  return (
    <section className="tc">
      <div className="tc-bar">
        <div className="tc-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'comments'} className={`tc-tab ${tab === 'comments' ? 'is-on' : ''}`} onClick={() => setTab('comments')}>
            Comments{count > 0 && <span className="tc-count">{count}</span>}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'all'} className={`tc-tab ${tab === 'all' ? 'is-on' : ''}`} onClick={() => setTab('all')}>All activity</button>
        </div>
      </div>

      <ol className="tc-list">
        {events.map(ev => (ev.kind === 'event' ? (
          <li key={ev.key} className="tc-event">
            {ev.icon
              ? <span className={`tc-event-ico ${ev.ok ? 'is-ok' : ''}`}><Icon name={ev.icon} size={12} stroke={2.4} /></span>
              : <Avatar person={ev.who || null} name={ev.whoName} size={28} />}
            <span className="tc-event-text">
              {ev.whoName && <b>{ev.whoName} </b>}{ev.text}
              <span className="tc-when" title={ev.at ? longDate(ev.at) : ''}> · {ago(ev.at)}</span>
            </span>
          </li>
        ) : (
          <Comment
            key={ev.key}
            c={ev.c}
            author={byId[ev.c.user_id]}
            byId={byId}
            nameOf={nameOf}
            uid={uid}
            users={users}
            editing={editing === ev.c.id}
            onCancelEdit={() => setEditing(null)}
            onSaveEdit={(text, picked) => saveEdit(ev.c, text, picked)}
            onEdit={() => setEditing(ev.c.id)}
            onLike={() => like(ev.c)}
            onMenu={(e) => menu(e, ev.c)}
            onRetry={() => retry(ev.c)}
            onImage={(url) => {
              const imgs = (ev.c.attachments || []).filter(a => a.kind === 'image').map(a => a.url);
              setGallery({ images: imgs, index: Math.max(0, imgs.indexOf(url)) });
            }}
          />
        )))}
        {/* Below the timeline, so nothing above it moves when comments arrive. */}
        {!loaded && <li className="tc-loading"><span className="spinner" /></li>}
      </ol>

      {dock
        ? createPortal(<Composer taskId={task.id} users={users} uid={uid} onPost={post} />, dock)
        : <div className="tc-dock"><Composer taskId={task.id} users={users} uid={uid} onPost={post} /></div>}
      {gallery && <Lightbox images={gallery.images} index={gallery.index} onIndex={(i) => setGallery(g => ({ ...g, index: i }))} onClose={() => setGallery(null)} />}
    </section>
  );
}

// ── Body text with mention chips and links ──
function Body({ body, byId, nameOf }) {
  const parts = String(body || '').split(/(<@[0-9a-f-]{36}>|https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])/g);
  return parts.map((p, i) => {
    const m = /^<@([0-9a-f-]{36})>$/.exec(p);
    if (m) {
      return (
        <span key={i} className="tc-mention">
          <Avatar person={byId[m[1]] || null} name={nameOf(m[1]) || '?'} size={18} />{nameOf(m[1]) || 'Someone'}
        </span>
      );
    }
    if (/^https?:\/\//.test(p)) return <a key={i} href={p} target="_blank" rel="noopener noreferrer">{p}</a>;
    return <React.Fragment key={i}>{p}</React.Fragment>;
  });
}

function Comment({ c, author, byId, nameOf, uid, users, editing, onCancelEdit, onSaveEdit, onEdit, onLike, onMenu, onRetry, onImage }) {
  const mine = c.user_id === uid;
  const liked = (c.likes || []).includes(uid);
  const images = (c.attachments || []).filter(a => a.kind === 'image');
  const videos = (c.attachments || []).filter(a => a.kind !== 'image' && isVideoAttachment(a));
  const files = (c.attachments || []).filter(a => a.kind !== 'image' && !isVideoAttachment(a));
  const likers = (c.likes || []).map(id => (id === uid ? 'You' : nameOf(id) || 'Someone'));
  return (
    <li className={`tc-comment ${c.pending ? 'is-pending' : ''} ${c.failed ? 'is-failed' : ''}`} onContextMenu={onMenu}>
      <Avatar person={author || null} name={author ? fullName(author) : 'Someone'} size={28} />
      <div className="tc-comment-main">
        <div className="tc-comment-head">
          <b>{author ? fullName(author) : 'Someone'}</b>
          <span className="tc-when" title={longDate(c.created_at)}> · {c.pending ? 'Posting…' : ago(c.created_at)}</span>
          {c.edited_at && <span className="tc-edited">(edited)</span>}
          {!c.pending && !editing && (
            <span className="tc-acts">
              <button type="button" className={`tc-act ${liked ? 'is-on' : ''}`} onClick={onLike} title={liked ? 'Unlike' : 'Like'} aria-label="Like"><Icon name="thumb" size={14} /></button>
              {mine && c.body && <button type="button" className="tc-act" onClick={onEdit} title="Edit" aria-label="Edit"><Icon name="edit" size={14} /></button>}
              <button type="button" className="tc-act" onClick={onMenu} title="More" aria-label="More"><Icon name="more" size={14} /></button>
            </span>
          )}
        </div>
        {editing ? (
          <Composer
            editing
            initial={decodeMentions(c.body, nameOf)}
            users={users}
            uid={uid}
            onPost={({ text, picked }) => { onSaveEdit(text, picked); return true; }}
            onCancel={onCancelEdit}
          />
        ) : (
          <>
            {c.body && <div className="tc-body"><Body body={c.body} byId={byId} nameOf={nameOf} /></div>}
            {images.length > 0 && (
              <div className="tc-imgs">
                {images.map(a => (
                  <button key={a.url} type="button" className="tc-img" onClick={() => onImage(a.url)}><img src={a.url} alt={a.name} loading="lazy" /></button>
                ))}
              </div>
            )}
            {videos.map(v => <VideoPlayer key={v.url} src={v.url} name={v.name} className="tc-video" />)}
            {files.map(f => (
              <a key={f.url} className="tc-file" href={f.url} target="_blank" rel="noopener noreferrer" download={f.name}>
                <span className="tc-file-ico"><Icon name="file" size={15} /></span>
                <span className="tc-file-text"><b className="truncate">{f.name}</b><span className="t-3">{fileSize(f.size)}</span></span>
              </a>
            ))}
          </>
        )}
        {(likers.length > 0 || c.failed) && (
          <div className="tc-foot">
            {likers.length > 0 && (
              <button type="button" className={`tc-likes ${liked ? 'is-on' : ''}`} onClick={onLike} title={likers.join(', ')}>
                <Icon name="thumb" size={12} />{likers.length}
              </button>
            )}
            {c.failed && <button type="button" className="tc-failed" onClick={onRetry}><Icon name="alert" size={12} />Didn’t post · Retry</button>}
          </div>
        )}
      </div>
    </li>
  );
}

// ── Composer (also used to edit) ──────────────────────────
function Composer({ taskId, users, uid, onPost, editing = false, initial, onCancel }) {
  const draftKey = `tf-comment-draft:${taskId}`;
  const [text, setText] = useState(() => {
    if (editing) return initial?.text || '';
    try { return sessionStorage.getItem(draftKey) || ''; } catch { return ''; }
  });
  const [picked, setPicked] = useState(() => (editing ? initial?.picked || [] : []));
  const [files, setFiles] = useState([]);
  const [focused, setFocused] = useState(editing);
  const [mention, setMention] = useState(null); // { start, query, index }
  const area = useRef(null);
  const pick = useRef(null);
  const addRef = useRef(null);
  // Files dropped or pasted elsewhere on the task land here, ready to send.
  useEffect(() => {
    if (editing) return undefined;
    const on = (e) => {
      if (e.detail?.taskId !== taskId) return;
      addRef.current?.(e.detail.files || []);
      setTimeout(() => { area.current?.focus(); area.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, 30);
    };
    window.addEventListener(COMMENT_FILES, on);
    return () => window.removeEventListener(COMMENT_FILES, on);
  }, [editing, taskId]);
  const emojiMenu = useMenu();

  useEffect(() => {
    if (editing) return;
    try { if (text) sessionStorage.setItem(draftKey, text); else sessionStorage.removeItem(draftKey); } catch { /* ignore */ }
  }, [text, draftKey, editing]);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
  }, [text, focused]);

  useEffect(() => {
    if (editing && area.current) { const el = area.current; el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  }, [editing]);

  const people = useMemo(() => users.map(u => ({ id: u.id, name: fullName(u), person: u })).filter(p => p.name), [users]);
  const matches = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.toLowerCase();
    return people.filter(p => p.name.toLowerCase().startsWith(q) || p.name.toLowerCase().split(' ').some(w => w.startsWith(q))).slice(0, 6);
  }, [mention, people]);

  // Is the caret right after "@something"?
  const findMention = (value, caret) => {
    const before = value.slice(0, caret);
    const m = /(^|\s)@([^\s@]{0,20}(?: [^\s@]{0,20})?)$/.exec(before);
    if (!m) return null;
    return { start: caret - m[2].length - 1, query: m[2], index: 0 };
  };
  const onChange = (e) => {
    setText(e.target.value);
    setMention(findMention(e.target.value, e.target.selectionStart));
  };
  const choose = (p) => {
    if (!mention) return;
    const el = area.current;
    const caret = el ? el.selectionStart : text.length;
    const token = `@${p.name} `;
    const next = text.slice(0, mention.start) + token + text.slice(caret);
    setText(next);
    setPicked(list => (list.some(x => x.id === p.id) ? list : [...list, { id: p.id, name: p.name }]));
    setMention(null);
    const at = mention.start + token.length;
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at, at); });
  };
  const insert = (s) => {
    const el = area.current;
    const a = el ? el.selectionStart : text.length;
    const b = el ? el.selectionEnd : text.length;
    const next = text.slice(0, a) + s + text.slice(b);
    setText(next);
    setFocused(true);
    if (s === '@') setMention({ start: a, query: '', index: 0 });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + s.length, a + s.length); });
  };

  const addFiles = (list) => {
    list.filter(Boolean).forEach(file => {
      const id = Math.random().toString(36).slice(2);
      const preview = /^image\//.test(file.type) ? URL.createObjectURL(file) : null;
      setFiles(f => [...f, { id, name: file.name, status: 'up', preview }]);
      uploadCommentFile(taskId, file)
        .then(att => setFiles(f => f.map(x => (x.id === id ? { ...x, status: 'done', att } : x))))
        .catch(e => { setFiles(f => f.map(x => (x.id === id ? { ...x, status: 'error' } : x))); toast(e.message, { icon: 'alert' }); });
    });
    setFocused(true);
  };

  addRef.current = addFiles;

  const uploading = files.some(f => f.status === 'up');
  const ready = files.filter(f => f.status === 'done').map(f => f.att);
  const canSend = !uploading && (text.trim() || ready.length);

  const submit = async () => {
    if (!canSend) return;
    if (editing) { onPost({ text, picked }); return; }
    const { body, mentions } = encodeMentions(text, picked);
    const t = text; const p = picked; const f = files;
    setText(''); setPicked([]); setFiles([]); setMention(null);
    const ok = await onPost({ body, mentions, attachments: ready });
    if (!ok) { setText(t); setPicked(p); setFiles(f); }
    else f.forEach(x => x.preview && URL.revokeObjectURL(x.preview));
  };

  const open = focused || text || files.length;

  return (
    <div
      className={`tc-composer ${open ? 'is-open' : ''} ${editing ? 'is-edit' : ''}`}
      onDragOver={(e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); }}
      onDrop={(e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } }}
    >
      {mention && matches.length > 0 && (
        <ul className="tc-suggest" role="listbox">
          {matches.map((p, i) => (
            <li key={p.id}>
              <button
                type="button"
                className={`tc-suggest-row ${i === mention.index ? 'is-on' : ''}`}
                onMouseDown={(e) => { e.preventDefault(); choose(p); }}
                onMouseEnter={() => setMention(m => ({ ...m, index: i }))}
              >
                <Avatar person={p.person} size={22} /><span className="truncate">{p.name}</span>
                {p.id === uid && <span className="t-4">you</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={area}
        className="tc-input"
        rows={1}
        value={text}
        placeholder={editing ? 'Edit your comment' : 'Add a comment or @mention a teammate'}
        onChange={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => { setTimeout(() => setMention(null), 120); if (!text && !files.length && !editing) setFocused(false); }}
        onClick={(e) => setMention(findMention(e.target.value, e.target.selectionStart))}
        onPaste={(e) => { const p = [...(e.clipboardData?.files || [])]; if (p.length && !editing) { e.preventDefault(); addFiles(p); } }}
        onKeyDown={(e) => {
          e.stopPropagation(); // keep the sheet's own shortcuts (⌘↵ saves the task) out of here
          if (mention && matches.length) {
            if (e.key === 'ArrowDown') { e.preventDefault(); setMention(m => ({ ...m, index: (m.index + 1) % matches.length })); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); setMention(m => ({ ...m, index: (m.index - 1 + matches.length) % matches.length })); return; }
            if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(matches[mention.index] || matches[0]); return; }
            if (e.key === 'Escape') { e.preventDefault(); setMention(null); return; }
          }
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
          else if (e.key === 'Escape' && editing) { e.preventDefault(); onCancel?.(); }
          else if (e.key === 'Escape' && text) { e.preventDefault(); area.current?.blur(); }
        }}
      />
      {files.length > 0 && (
        <div className="tc-tray">
          {files.map(f => (
            <span key={f.id} className={`tc-tray-item is-${f.status}`}>
              {f.preview ? <img src={f.preview} alt="" /> : <span className="tc-tray-file"><Icon name="file" size={14} /><span className="truncate">{f.name}</span></span>}
              {f.status === 'up' && <span className="tc-tray-busy"><span className="spinner" /></span>}
              {f.status === 'error' && <span className="tc-tray-busy"><Icon name="alert" size={14} /></span>}
              <button type="button" className="tc-tray-x" onClick={() => setFiles(l => l.filter(x => x.id !== f.id))} aria-label={`Remove ${f.name}`}><Icon name="x" size={10} /></button>
            </span>
          ))}
        </div>
      )}
      <div className="tc-tools">
          {!editing && (
            <>
              <button type="button" className="tc-tool" onMouseDown={e => e.preventDefault()} onClick={() => pick.current?.click()} title="Attach files" aria-label="Attach files"><Icon name="plus" size={17} /></button>
              <input ref={pick} type="file" multiple hidden onChange={(e) => { addFiles([...e.target.files]); e.target.value = ''; }} />
            </>
          )}
          <button ref={emojiMenu.anchorRef} type="button" className="tc-tool" onMouseDown={e => e.preventDefault()} onClick={emojiMenu.toggle} title="Emoji" aria-label="Emoji"><Icon name="smile" size={17} /></button>
          <button type="button" className="tc-tool" onMouseDown={e => e.preventDefault()} onClick={() => insert(text && !/\s$/.test(text.slice(0, area.current?.selectionStart ?? text.length)) ? ' @' : '@')} title="Mention someone" aria-label="Mention someone"><Icon name="at" size={17} /></button>
          <span className="spacer" />
          {editing && <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>}
          {editing ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={submit} disabled={!text.trim()}>Save</button>
          ) : (
            <button type="button" className="tc-send" onMouseDown={e => e.preventDefault()} onClick={submit} disabled={!canSend} title="Comment (Enter)" aria-label="Post comment">
              {uploading ? <span className="spinner" /> : <Icon name="arrowUp" size={16} stroke={2.2} />}
            </button>
          )}
          <Menu {...emojiMenu.props} align="start" width={264}>
            <div className="tc-emoji-grid">
              {EMOJI.map(em => <button key={em} type="button" className="tc-emoji" data-menu-close onClick={() => insert(em)}>{em}</button>)}
            </div>
          </Menu>
      </div>
    </div>
  );
}
