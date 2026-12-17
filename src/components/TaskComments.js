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
import { Icon, Avatar, Menu, useMenu, toast, ago, fullName, longDate } from '../ui';
import { pinOf, isPdf, isReviewable, realFiles, pinNumbers } from '../lib/filePins';
import VideoPlayer, { isVideoAttachment } from './VideoPlayer';
import FileReview from './FileReview';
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
  const [review, setReview] = useState(null); // { sourceId, files, index, focus }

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
      return id;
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

  // ── Pinned replies sit under the comment whose file they're pinned on ──
  const numbers = useMemo(() => pinNumbers(comments), [comments]);
  const repliesOf = useMemo(() => {
    const ids = new Set(comments.map(c => c.id));
    const map = {};
    comments.forEach(c => {
      const p = pinOf(c);
      if (p && p.of && p.of !== c.id && ids.has(p.of)) (map[p.of] = map[p.of] || []).push(c);
    });
    Object.values(map).forEach(l => l.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))));
    return map;
  }, [comments]);
  const nested = useMemo(() => new Set(Object.values(repliesOf).flat().map(c => c.id)), [repliesOf]);
  const pinCount = useMemo(() => {
    const n = {};
    comments.forEach(c => { const p = pinOf(c); if (p && !c.failed) n[p.url] = (n[p.url] || 0) + 1; });
    return n;
  }, [comments]);

  // Open a comment's file; or, from a pin, the file it's pinned on.
  const openFile = (c, url) => {
    const files = realFiles(c).filter(isReviewable);
    setReview({ sourceId: c.id, files, index: Math.max(0, files.findIndex(a => a.url === url)), focus: null });
  };
  const openPin = (c) => {
    const p = pinOf(c);
    const src = comments.find(x => x.id === p.of);
    const files = src ? realFiles(src).filter(isReviewable) : [];
    const at = files.findIndex(a => a.url === p.url);
    if (at >= 0) setReview({ sourceId: src.id, files, index: at, focus: c.id });
    else setReview({ sourceId: p.of, files: [{ url: p.url, name: p.name, type: p.type, kind: /^image/.test(p.type || '') ? 'image' : 'file' }], index: 0, focus: c.id });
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
    comments.forEach(c => { if (!nested.has(c.id)) list.push({ kind: 'comment', key: c.id, at: c.created_at, c }); });
    list.sort((a, b) => new Date(a.at || 0) - new Date(b.at || 0));
    return list;
  }, [task, creator, comments, tab, nested]);

  const commentProps = (c) => ({
    c,
    author: byId[c.user_id],
    byId, nameOf, uid, users,
    editing: editing === c.id,
    onCancelEdit: () => setEditing(null),
    onSaveEdit: (text, picked) => saveEdit(c, text, picked),
    onEdit: () => setEditing(c.id),
    onLike: () => like(c),
    onMenu: (e) => menu(e, c),
    onRetry: () => retry(c),
    onFile: (url) => openFile(c, url),
    onPin: () => openPin(c),
    pinNo: numbers[c.id],
    pinCount,
  });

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
          <Comment key={ev.key} {...commentProps(ev.c)}>
            {repliesOf[ev.c.id] && (
              <ol className="tc-replies">
                {repliesOf[ev.c.id].map(r => <Comment key={r.id} reply {...commentProps(r)} />)}
              </ol>
            )}
          </Comment>
        )))}
        {/* Below the timeline, so nothing above it moves when comments arrive. */}
        {!loaded && <li className="tc-loading"><span className="spinner" /></li>}
      </ol>

      {dock
        ? createPortal(<Composer taskId={task.id} users={users} uid={uid} onPost={post} />, dock)
        : <div className="tc-dock"><Composer taskId={task.id} users={users} uid={uid} onPost={post} /></div>}
      {review && (
        <FileReview
          files={review.files}
          index={review.index}
          onIndex={(i) => setReview(r => ({ ...r, index: i, focus: null }))}
          sourceId={review.sourceId}
          focus={review.focus}
          comments={comments}
          numbers={numbers}
          byId={byId}
          uid={uid}
          onPost={post}
          onMenu={menu}
          onClose={() => setReview(null)}
          renderBody={(body) => <Body body={body} byId={byId} nameOf={nameOf} />}
          renderComposer={({ onPost, onCancel }) => (
            <Composer compact taskId={task.id} users={users} uid={uid} onPost={onPost} onCancel={onCancel} placeholder="Comment on this spot" />
          )}
        />
      )}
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

function Comment({ c, author, byId, nameOf, uid, users, editing, onCancelEdit, onSaveEdit, onEdit, onLike, onMenu, onRetry, onFile, onPin, pinNo, pinCount, reply = false, children }) {
  const mine = c.user_id === uid;
  const liked = (c.likes || []).includes(uid);
  const all = realFiles(c);
  const pin = pinOf(c);
  const images = all.filter(a => a.kind === 'image');
  const videos = all.filter(a => a.kind !== 'image' && isVideoAttachment(a));
  const files = all.filter(a => a.kind !== 'image' && !isVideoAttachment(a));
  const pinsOn = (url) => (pinCount[url] ? <span className="tc-pins" title={`${pinCount[url]} pinned comment${pinCount[url] === 1 ? '' : 's'}`}><Icon name="pin" size={11} stroke={2.2} />{pinCount[url]}</span> : null);
  const likers = (c.likes || []).map(id => (id === uid ? 'You' : nameOf(id) || 'Someone'));
  return (
    <li className={`tc-comment ${reply ? 'is-reply' : ''} ${c.pending ? 'is-pending' : ''} ${c.failed ? 'is-failed' : ''}`} onContextMenu={(e) => { e.stopPropagation(); onMenu(e); }}>
      <Avatar person={author || null} name={author ? fullName(author) : 'Someone'} size={reply ? 24 : 28} />
      <div className="tc-comment-main">
        <div className="tc-comment-head">
          <b>{author ? fullName(author) : 'Someone'}</b>
          <span className="tc-when" title={longDate(c.created_at)}> · {c.pending ? 'Posting…' : ago(c.created_at)}</span>
          {c.edited_at && <span className="tc-edited">(edited)</span>}
          {c.source === 'asana' && <span className="tc-from" title="Imported from Asana">from Asana</span>}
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
            {pin && (
              <button type="button" className="tc-pin-chip" onClick={onPin} title="Show this pin on the file">
                <span className="tc-pin-no">{pinNo || <Icon name="pin" size={10} stroke={2.4} />}</span>
                <span className="tc-pin-on">Pinned on</span>
                <b className="truncate">{pin.name || 'a file'}</b>
                {/pdf/i.test(pin.type || pin.name || '') ? <span className="t-3">· p.{pin.page || 1}</span> : null}
              </button>
            )}
            {c.body && <div className="tc-body"><Body body={c.body} byId={byId} nameOf={nameOf} /></div>}
            {images.length > 0 && (
              <div className="tc-imgs">
                {images.map(a => (
                  <button key={a.url} type="button" className="tc-img" onClick={() => onFile(a.url)} title="Open to view and pin comments">
                    <img src={a.url} alt={a.name} loading="lazy" />
                    {pinsOn(a.url)}
                  </button>
                ))}
              </div>
            )}
            {videos.map(v => <VideoPlayer key={v.url} src={v.url} name={v.name} className="tc-video" />)}
            {files.map(f => (isPdf(f) ? (
              <div key={f.url} className="tc-file is-pdf">
                <button type="button" className="tc-file-open" onClick={() => onFile(f.url)} title="Open to view and pin comments">
                  <span className="tc-file-ico is-pdf">PDF</span>
                  <span className="tc-file-text"><b className="truncate">{f.name}</b><span className="t-3">{fileSize(f.size)} · Open to comment</span></span>
                </button>
                {pinsOn(f.url)}
                <a className="tc-file-dl" href={f.url} target="_blank" rel="noopener noreferrer" download={f.name} title="Download" aria-label={`Download ${f.name}`}><Icon name="download" size={14} /></a>
              </div>
            ) : (
              <a key={f.url} className="tc-file" href={f.url} target="_blank" rel="noopener noreferrer" download={f.name}>
                <span className="tc-file-ico"><Icon name="file" size={15} /></span>
                <span className="tc-file-text"><b className="truncate">{f.name}</b><span className="t-3">{fileSize(f.size)}</span></span>
              </a>
            )))}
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
        {children}
      </div>
    </li>
  );
}

// ── Composer (also used to edit) ──────────────────────────
// compact: the small box on a pin (no files, no saved draft, opens focused).
function Composer({ taskId, users, uid, onPost, editing = false, compact = false, placeholder, initial, onCancel }) {
  const draftKey = `tf-comment-draft:${taskId}`;
  const [text, setText] = useState(() => {
    if (editing) return initial?.text || '';
    if (compact) return '';
    try { return sessionStorage.getItem(draftKey) || ''; } catch { return ''; }
  });
  const [picked, setPicked] = useState(() => (editing ? initial?.picked || [] : []));
  const [files, setFiles] = useState([]);
  const [focused, setFocused] = useState(editing || compact);
  const [mention, setMention] = useState(null); // { start, query, index }
  const area = useRef(null);
  const pick = useRef(null);
  const addRef = useRef(null);
  // Files dropped or pasted elsewhere on the task land here, ready to send.
  useEffect(() => {
    if (editing || compact) return undefined;
    const on = (e) => {
      if (e.detail?.taskId !== taskId) return;
      addRef.current?.(e.detail.files || []);
      setTimeout(() => { area.current?.focus(); area.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, 30);
    };
    window.addEventListener(COMMENT_FILES, on);
    return () => window.removeEventListener(COMMENT_FILES, on);
  }, [editing, compact, taskId]);
  const emojiMenu = useMenu();

  useEffect(() => {
    if (editing || compact) return;
    try { if (text) sessionStorage.setItem(draftKey, text); else sessionStorage.removeItem(draftKey); } catch { /* ignore */ }
  }, [text, draftKey, editing, compact]);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
  }, [text, focused]);

  useEffect(() => {
    if ((editing || compact) && area.current) { const el = area.current; el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length); }
  }, [editing, compact]);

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
  const canSend = !uploading && (text.trim() || (!compact && ready.length));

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

  const open = compact || focused || text || files.length;

  return (
    <div
      className={`tc-composer ${open ? 'is-open' : ''} ${editing ? 'is-edit' : ''} ${compact ? 'is-compact' : ''}`}
      onDragOver={(e) => { if (!compact && [...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); }}
      onDrop={(e) => { if (!compact && e.dataTransfer?.files?.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } }}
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
        placeholder={placeholder || (editing ? 'Edit your comment' : 'Add a comment or @mention a teammate')}
        onChange={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => { setTimeout(() => setMention(null), 120); if (!text && !files.length && !editing && !compact) setFocused(false); }}
        onClick={(e) => setMention(findMention(e.target.value, e.target.selectionStart))}
        onPaste={(e) => { const p = [...(e.clipboardData?.files || [])]; if (p.length && !editing && !compact) { e.preventDefault(); addFiles(p); } }}
        onKeyDown={(e) => {
          e.stopPropagation(); // keep the sheet's own shortcuts (⌘↵ saves the task) out of here
          if (mention && matches.length) {
            if (e.key === 'ArrowDown') { e.preventDefault(); setMention(m => ({ ...m, index: (m.index + 1) % matches.length })); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); setMention(m => ({ ...m, index: (m.index - 1 + matches.length) % matches.length })); return; }
            if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(matches[mention.index] || matches[0]); return; }
            if (e.key === 'Escape') { e.preventDefault(); setMention(null); return; }
          }
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
          else if (e.key === 'Escape' && (editing || compact)) { e.preventDefault(); onCancel?.(); }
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
          {!editing && !compact && (
            <>
              <button type="button" className="tc-tool" onMouseDown={e => e.preventDefault()} onClick={() => pick.current?.click()} title="Attach files" aria-label="Attach files"><Icon name="plus" size={17} /></button>
              <input ref={pick} type="file" multiple hidden onChange={(e) => { addFiles([...e.target.files]); e.target.value = ''; }} />
            </>
          )}
          <button ref={emojiMenu.anchorRef} type="button" className="tc-tool" onMouseDown={e => e.preventDefault()} onClick={emojiMenu.toggle} title="Emoji" aria-label="Emoji"><Icon name="smile" size={17} /></button>
          <button type="button" className="tc-tool" onMouseDown={e => e.preventDefault()} onClick={() => insert(text && !/\s$/.test(text.slice(0, area.current?.selectionStart ?? text.length)) ? ' @' : '@')} title="Mention someone" aria-label="Mention someone"><Icon name="at" size={17} /></button>
          <span className="spacer" />
          {(editing || compact) && <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>}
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
