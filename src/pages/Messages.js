import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { format, isToday, isYesterday, isSameDay, differenceInMinutes } from 'date-fns';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { useChats, chatTitle } from '../context/ChatContext';
import {
  fetchMessages, sendMessage, editMessage, deleteMessage, reactTo, markRead, startChat,
  renameChat, addMembers, leaveChat, setMuted, uploadChatFile, previewOf, useTyping,
  searchGifs, GIPHY_KEY, PAGE,
} from '../lib/chat';
import { peek, keep } from '../lib/instant';
import { supabase } from '../lib/supabase';
import { openContextMenu, copyText } from '../lib/events';
import { Icon, Avatar, Dialog, Empty, SearchInput, Lightbox, Menu, useMenu, toast } from '../ui';
import VideoPlayer, { isVideoAttachment } from '../components/VideoPlayer';
import './Messages.css';

// ══════════════════════════════════════════════════════════════
// Messages — DMs and group chats. Conversations on the left, the open one
// on the right (one at a time on a phone). Text, files, GIFs, reactions,
// replies, edits, read receipts and live typing.
// ══════════════════════════════════════════════════════════════

const QUICK = ['👍', '❤️', '😂', '🎉', '😮', '👀'];
const EMOJI = ['😀', '😂', '🥲', '😊', '😍', '😎', '🤔', '😅', '😭', '😤', '🙃', '😴', '👍', '👎', '👏', '🙌', '🙏', '💪', '👀', '🔥', '✨', '🎉', '❤️', '💯', '✅', '❌', '⚠️', '🚀', '💡', '📌', '☕', '🍕'];
const uuid = () => (window.crypto?.randomUUID ? window.crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); }));

const listTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isToday(d)) return format(d, 'h:mm a');
  if (isYesterday(d)) return 'Yesterday';
  if (Date.now() - d < 6 * 864e5) return format(d, 'EEE');
  return format(d, 'MMM d');
};
const dayLabel = (d) => (isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : format(d, 'EEEE, MMMM d'));
const fileSize = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n > 1024 ? `${Math.round(n / 1024)} KB` : `${n || 0} B`);
const onlyEmoji = (s) => !!s && s.length <= 12 && /^(\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u.test(s);

// Links in text become links.
function Linkified({ text }) {
  const parts = text.split(/(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])/g);
  return parts.map((p, i) => (i % 2
    ? <a key={i} href={p} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>{p}</a>
    : <React.Fragment key={i}>{p}</React.Fragment>));
}

// ── Chat avatar: the person for a DM, two faces for a group ──
function ChatAvatar({ chat, people, uid, online, size = 40 }) {
  const others = (chat.members || []).map(m => m.user_id).filter(id => id !== uid);
  if (chat.kind === 'dm' || others.length <= 1) {
    const p = people[others[0]];
    return (
      <span className="ms-av" style={{ width: size, height: size }}>
        <Avatar person={p} size={size} />
        {online?.has(others[0]) && <span className="ms-online" aria-label="Online" />}
      </span>
    );
  }
  const [a, b] = others;
  return (
    <span className="ms-av ms-av-group" style={{ width: size, height: size }}>
      <Avatar person={people[a]} size={Math.round(size * 0.68)} className="ms-av-a" />
      <Avatar person={people[b]} size={Math.round(size * 0.68)} className="ms-av-b" />
    </span>
  );
}

function TypingDots() {
  return <span className="ms-dots" aria-hidden="true"><i /><i /><i /></span>;
}

// ══════════════════════════════════════════════════════════════
export default function Messages() {
  const { chatId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const uid = user?.id;
  const { activeTeamId } = useTeam();
  const { chats, loaded, ready, people, online, members, setOpenChat, setNavigate, patchChat, refresh } = useChats();
  const [query, setQuery] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const rootRef = useRef(null);
  const [height, setHeight] = useState(null);

  // Fill the window under the top bar (and above the phone tab bar). The UI
  // scale zooms <html>, so work in its pixels.
  useLayoutEffect(() => {
    const fit = () => {
      const el = rootRef.current;
      if (!el) return;
      const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      const top = el.getBoundingClientRect().top / z + (document.scrollingElement?.scrollTop || 0) / z;
      const bar = document.querySelector('.tabbar');
      const below = bar && bar.offsetParent ? bar.getBoundingClientRect().height / z : 20;
      setHeight(Math.max(360, Math.floor(window.innerHeight / z - top - below)));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [ready]);

  useEffect(() => { setNavigate(navigate); }, [navigate, setNavigate]);
  useEffect(() => { setOpenChat(chatId || null); return () => setOpenChat(null); }, [chatId, setOpenChat]);

  const chat = chats.find(c => c.id === chatId) || null;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return chats;
    return chats.filter(c => chatTitle(c, people, uid).toLowerCase().includes(q)
      || (c.members || []).some(m => (people[m.user_id]?.name || '').toLowerCase().includes(q)));
  }, [chats, query, people, uid]);

  const open = (id) => navigate(`/messages/${id}`);
  const start = async (ids, name) => {
    try {
      return await startChat(activeTeamId, ids, name);
    } catch (e) { toast(e.message, { icon: 'alert' }); return null; }
  };

  const rowMenu = (e, c) => openContextMenu(e, {
    title: chatTitle(c, people, uid),
    items: [
      { icon: 'arrowUpRight', label: 'Open', onClick: () => open(c.id) },
      c.unread > 0 && { icon: 'check', label: 'Mark as read', onClick: () => { markRead(c.id, uid); patchChat(c.id, { unread: 0 }); } },
      { icon: c.muted ? 'bell' : 'x', label: c.muted ? 'Unmute' : 'Mute', onClick: async () => { patchChat(c.id, { muted: !c.muted }); try { await setMuted(c.id, uid, !c.muted); } catch (err) { toast(err.message, { icon: 'alert' }); } } },
      c.kind === 'group' && '-',
      c.kind === 'group' && { icon: 'logout', label: 'Leave group', danger: true, onClick: async () => { try { await leaveChat(c.id, uid); if (c.id === chatId) navigate('/messages'); refresh(); } catch (err) { toast(err.message, { icon: 'alert' }); } } },
    ].filter(Boolean),
  });

  if (!ready) {
    return (
      <div className="page">
        <Empty icon="message" title="Messages aren’t set up yet">Run supabase-chat-migration.sql in the Supabase SQL editor, then reload.</Empty>
      </div>
    );
  }

  return (
    <div ref={rootRef} className={`ms anim-rise ${chatId ? 'has-chat' : ''}`} style={height ? { height } : undefined}>
      <aside className="ms-side">
        <header className="ms-side-head">
          <h1 className="ms-h1">Messages</h1>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setNewOpen(true)}>
            <Icon name="edit" size={14} />New
          </button>
        </header>
        <div className="ms-search"><SearchInput value={query} onChange={setQuery} placeholder="Search people and chats" /></div>
        <ul className="ms-chats">
          {loaded && shown.length === 0 && (
            <li className="ms-chats-empty">
              {query ? 'No chats match.' : (
                <>
                  <p>No conversations yet.</p>
                  <button type="button" className="btn btn-sm" onClick={() => setNewOpen(true)}>Start one</button>
                </>
              )}
            </li>
          )}
          {shown.map(c => {
            const lm = c.last_message;
            const unread = c.unread > 0 && !c.muted;
            return (
              <li key={c.id}>
                <button
                  type="button"
                  className={`ms-chat ${c.id === chatId ? 'is-on' : ''} ${unread ? 'is-unread' : ''}`}
                  onClick={() => open(c.id)}
                  onContextMenu={(e) => rowMenu(e, c)}
                >
                  <ChatAvatar chat={c} people={people} uid={uid} online={online} size={40} />
                  <span className="ms-chat-body">
                    <span className="ms-chat-top">
                      <span className="ms-chat-name truncate">{chatTitle(c, people, uid)}</span>
                      {c.muted && <Icon name="x" size={11} className="t-4" />}
                      <span className="ms-chat-time">{listTime(lm?.created_at || c.last_message_at)}</span>
                    </span>
                    <span className="ms-chat-bottom">
                      <span className="ms-chat-preview truncate">
                        {c.kind === 'group' && lm && lm.user_id !== uid && people[lm.user_id] ? `${people[lm.user_id].name.split(' ')[0]}: ` : ''}
                        {previewOf(lm, uid) || 'No messages yet'}
                      </span>
                      {unread && <span className="ms-badge">{c.unread > 99 ? '99+' : c.unread}</span>}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      <section className="ms-main">
        {chatId && chat ? (
          <Thread key={chat.id} chat={chat} />
        ) : chatId && loaded ? (
          <div className="ms-none"><Empty icon="message" title="Chat not found">It may have been left or removed.</Empty></div>
        ) : (
          <div className="ms-none">
            <span className="ms-none-icon"><Icon name="message" size={24} /></span>
            <h2>Your messages</h2>
            <p className="t-3">Message a teammate, or start a group.</p>
            <button type="button" className="btn btn-primary" onClick={() => setNewOpen(true)}><Icon name="edit" size={14} />New message</button>
          </div>
        )}
      </section>

      {newOpen && (
        <NewChatDialog
          members={members}
          uid={uid}
          online={online}
          onClose={() => setNewOpen(false)}
          onStart={async (ids, name) => {
            const id = await start(ids, name);
            if (id) { setNewOpen(false); await refresh(); open(id); }
          }}
        />
      )}
    </div>
  );
}

// ── New conversation ────────────────────────────────────────
function NewChatDialog({ members, uid, online, onClose, onStart }) {
  const [picked, setPicked] = useState([]);
  const [name, setName] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const list = members
    .filter(p => p.id !== uid)
    .filter(p => !q.trim() || `${p.first_name || ''} ${p.last_name || ''} ${p.email || ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (id) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));
  const go = async () => {
    if (!picked.length || busy) return;
    setBusy(true);
    try { await onStart(picked, picked.length > 1 ? name : ''); } finally { setBusy(false); }
  };
  return (
    <Dialog
      title="New message"
      onClose={onClose}
      footer={(
        <>
          <span className="t-3 ms-new-note">{picked.length > 1 ? `Group of ${picked.length + 1}` : picked.length ? 'Direct message' : 'Pick one person, or a few for a group'}</span>
          <span className="spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!picked.length || busy} onClick={go}>
            {busy ? <span className="spinner" /> : picked.length > 1 ? 'Start group' : 'Message'}
          </button>
        </>
      )}
    >
      <div className="ms-new">
        {picked.length > 0 && (
          <div className="ms-new-picked">
            {picked.map(id => {
              const p = members.find(m => m.id === id);
              return (
                <button key={id} type="button" className="ms-new-chip" onClick={() => toggle(id)}>
                  <Avatar person={p} size={18} />{`${p?.first_name || ''} ${p?.last_name || ''}`.trim()}<Icon name="x" size={11} />
                </button>
              );
            })}
          </div>
        )}
        <SearchInput value={q} onChange={setQ} placeholder="Search teammates" autoFocus />
        {picked.length > 1 && (
          <input className="input ms-new-name anim-rise" value={name} onChange={e => setName(e.target.value)} placeholder="Group name (optional)" maxLength={80} />
        )}
        <ul className="ms-new-list">
          {list.length === 0 && <li className="t-3 ms-new-empty">Nobody matches.</li>}
          {list.map(p => {
            const on = picked.includes(p.id);
            return (
              <li key={p.id}>
                <button type="button" className={`ms-new-row ${on ? 'is-on' : ''}`} onClick={() => toggle(p.id)}>
                  <span className="ms-av"><Avatar person={p} size={32} />{online.has(p.id) && <span className="ms-online" />}</span>
                  <span className="ms-new-who">
                    <b>{`${p.first_name || ''} ${p.last_name || ''}`.trim() || p.email}</b>
                    <span className="t-3">{online.has(p.id) ? 'Online' : p.email || ''}</span>
                  </span>
                  <span className={`ms-check ${on ? 'is-on' : ''}`}>{on && <Icon name="check" size={13} stroke={2.6} />}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Dialog>
  );
}

// ══════════════════════════════════════════════════════════════
// One conversation
// ══════════════════════════════════════════════════════════════
function Thread({ chat }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const uid = user?.id;
  const { activeTeamId } = useTeam();
  const { people, online, members: team, refresh, patchChat } = useChats();
  const cacheKey = `msgs:${chat.id}`;
  const [messages, setMessages] = useState(() => peek(cacheKey) || []);
  const [loading, setLoading] = useState(() => !peek(cacheKey));
  const [hasMore, setHasMore] = useState(true);
  const [older, setOlder] = useState(false);
  const [reply, setReply] = useState(null);
  const [editing, setEditing] = useState(null);
  const [gallery, setGallery] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [fresh, setFresh] = useState(0); // new messages below while scrolled up
  const [manage, setManage] = useState(null); // 'rename' | 'add'
  const scrollRef = useRef(null);
  const composerRef = useRef(null);
  const typing = useTyping(chat.id, uid);
  const title = chatTitle(chat, people, uid);
  const others = (chat.members || []).map(m => m.user_id).filter(id => id !== uid);

  // Keep the cache (so reopening is instant).
  useEffect(() => { keep(cacheKey, messages.filter(m => !m.pending).slice(-PAGE), { persist: false }); }, [messages, cacheKey]);

  const stick = useRef(true);
  const scrollToEnd = useCallback((smooth) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    setFresh(0);
  }, []);

  // Load the latest page.
  useEffect(() => {
    let live = true;
    fetchMessages(chat.id).then(list => {
      if (!live) return;
      setMessages(prev => {
        const pending = prev.filter(m => m.pending);
        return [...list, ...pending.filter(p => !list.some(m => m.id === p.id))];
      });
      setHasMore(list.length === PAGE);
      setLoading(false);
    }).catch(e => { if (live) { setLoading(false); toast(e.message, { icon: 'alert' }); } });
    markRead(chat.id, uid);
    patchChat(chat.id, { unread: 0 });
    return () => { live = false; };
  }, [chat.id, uid, patchChat]);

  // Live messages, edits, reactions.
  const typingRef = useRef(typing);
  typingRef.current = typing;
  useEffect(() => {
    const ch = supabase_channel(chat.id, (m, kind) => {
      setMessages(list => {
        const i = list.findIndex(x => x.id === m.id);
        if (i >= 0) { const next = [...list]; next[i] = { ...list[i], ...m, pending: false, failed: false }; return next; }
        return kind === 'INSERT' ? [...list, m] : list;
      });
      if (kind === 'INSERT' && m.user_id !== uid) {
        typingRef.current.clear(m.user_id);
        if (document.visibilityState === 'visible') markRead(chat.id, uid);
        if (!stick.current) setFresh(n => n + 1);
      }
    });
    return ch;
  }, [chat.id, uid]);

  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible') markRead(chat.id, uid); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [chat.id, uid]);

  // Stay at the bottom as things arrive, if you were there.
  useLayoutEffect(() => {
    if (stick.current) scrollToEnd(false);
  }, [messages.length, typing.typers.length, loading, scrollToEnd]);

  const onScroll = async () => {
    const el = scrollRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    stick.current = bottom;
    setAtBottom(bottom);
    if (bottom) setFresh(0);
    if (el.scrollTop < 120 && hasMore && !older && messages.length) {
      setOlder(true);
      const before = messages.find(m => !m.pending)?.created_at;
      const prevHeight = el.scrollHeight;
      try {
        const list = await fetchMessages(chat.id, before);
        setHasMore(list.length === PAGE);
        setMessages(cur => [...list.filter(m => !cur.some(x => x.id === m.id)), ...cur]);
        requestAnimationFrame(() => { el.scrollTop += el.scrollHeight - prevHeight; });
      } catch { /* try again on the next scroll */ }
      setOlder(false);
    }
  };

  // ── Sending ──
  const send = async ({ body = '', attachments = [], gif = null }) => {
    const text = body.trim();
    if (!text && !attachments.length && !gif) return;
    const id = uuid();
    const local = {
      id, chat_id: chat.id, team_id: activeTeamId, user_id: uid, body: text, attachments, gif,
      reactions: {}, reply_to: reply?.id || null, created_at: new Date().toISOString(), pending: true,
    };
    stick.current = true;
    setMessages(list => [...list, local]);
    setReply(null);
    typing.stop();
    patchChat(chat.id, { last_message: { ...local, files: attachments.length, has_gif: !!gif }, last_message_at: local.created_at, unread: 0 });
    try {
      const saved = await sendMessage({ id, chatId: chat.id, teamId: activeTeamId, body: text, attachments, gif, replyTo: local.reply_to });
      setMessages(list => list.map(m => (m.id === id ? { ...saved, pending: false } : m)));
    } catch (e) {
      setMessages(list => list.map(m => (m.id === id ? { ...m, pending: false, failed: true } : m)));
      toast(e.message, { icon: 'alert' });
    }
  };
  const retry = (m) => {
    setMessages(list => list.filter(x => x.id !== m.id));
    send({ body: m.body, attachments: m.attachments, gif: m.gif });
  };

  const saveEdit = async (m, body) => {
    const text = body.trim();
    setEditing(null);
    if (!text || text === m.body) return;
    setMessages(list => list.map(x => (x.id === m.id ? { ...x, body: text, edited_at: new Date().toISOString() } : x)));
    try { await editMessage(m.id, text); } catch (e) { toast(e.message, { icon: 'alert' }); }
  };
  const remove = async (m) => {
    setMessages(list => list.map(x => (x.id === m.id ? { ...x, body: '', attachments: [], gif: null, deleted_at: new Date().toISOString() } : x)));
    try { await deleteMessage(m.id); } catch (e) { toast(e.message, { icon: 'alert' }); }
  };
  const react = async (m, emoji) => {
    const mine = (m.reactions?.[emoji] || []).includes(uid);
    const next = { ...(m.reactions || {}) };
    next[emoji] = mine ? next[emoji].filter(x => x !== uid) : [...(next[emoji] || []), uid];
    if (!next[emoji].length) delete next[emoji];
    setMessages(list => list.map(x => (x.id === m.id ? { ...x, reactions: next } : x)));
    try { await reactTo(m.id, emoji); } catch (e) { toast(e.message, { icon: 'alert' }); }
  };

  const msgMenu = (e, m) => {
    if (m.pending || m.deleted_at) return;
    const mine = m.user_id === uid;
    openContextMenu(e, {
      title: mine ? 'Your message' : people[m.user_id]?.name || 'Message',
      sub: format(new Date(m.created_at), 'MMM d, h:mm a'),
      items: [
        ...QUICK.slice(0, 4).map(em => ({ label: `React ${em}`, onClick: () => react(m, em) })),
        '-',
        { icon: 'undo', label: 'Reply', onClick: () => { setReply(m); composerRef.current?.focus(); } },
        m.body && { icon: 'copy', label: 'Copy text', onClick: () => copyText(m.body, 'Copied') },
        mine && m.body && { icon: 'edit', label: 'Edit', onClick: () => setEditing(m.id) },
        mine && '-',
        mine && { icon: 'trash', label: 'Delete', danger: true, onClick: () => remove(m) },
      ].filter(Boolean),
    });
  };

  // ── Drawing ──
  const byId = useMemo(() => {
    const map = {};
    messages.forEach(m => { map[m.id] = m; });
    return map;
  }, [messages]);

  // My last message, for "Seen".
  const lastMine = [...messages].reverse().find(m => m.user_id === uid && !m.pending && !m.failed && !m.deleted_at);
  const readers = lastMine
    ? (chat.members || []).filter(m => m.user_id !== uid && m.last_read_at && new Date(m.last_read_at) >= new Date(lastMine.created_at)).map(m => m.user_id)
    : [];

  const rows = [];
  messages.forEach((m, i) => {
    const prev = messages[i - 1];
    const d = new Date(m.created_at);
    if (!prev || !isSameDay(new Date(prev.created_at), d)) rows.push({ type: 'day', key: `d-${m.id}`, label: dayLabel(d) });
    const joined = prev && prev.user_id === m.user_id && isSameDay(new Date(prev.created_at), d)
      && differenceInMinutes(d, new Date(prev.created_at)) < 5 && !prev.deleted_at;
    const next = messages[i + 1];
    const endsGroup = !next || next.user_id !== m.user_id || differenceInMinutes(new Date(next.created_at), d) >= 5 || !isSameDay(new Date(next.created_at), d);
    rows.push({ type: 'msg', key: m.id, m, first: !joined, last: endsGroup });
  });

  const openImages = (m, url) => {
    const imgs = (m.attachments || []).filter(a => a.kind === 'image').map(a => a.url);
    setGallery({ images: imgs, index: Math.max(0, imgs.indexOf(url)) });
  };

  const headerMenu = useMenu();

  return (
    <div
      className={`ms-thread ${dragOver ? 'is-drop' : ''}`}
      onDragOver={(e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); setDragOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false); }}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); composerRef.current?.addFiles([...(e.dataTransfer?.files || [])]); }}
    >
      <header className="ms-head">
        <button type="button" className="ms-back show-phone" onClick={() => navigate('/messages')} aria-label="Back to chats">
          <Icon name="chevronLeft" size={18} />
        </button>
        <ChatAvatar chat={chat} people={people} uid={uid} online={online} size={36} />
        <div className="ms-head-text">
          <h2 className="truncate">{title}</h2>
          <span className="ms-head-sub">
            {typing.typers.length ? <span className="ms-head-typing">typing<TypingDots /></span>
              : chat.kind === 'dm'
                ? (online.has(others[0]) ? <><span className="ms-online-dot" />Online</> : 'Offline')
                : `${(chat.members || []).length} people${others.some(id => online.has(id)) ? ` · ${others.filter(id => online.has(id)).length} online` : ''}`}
          </span>
        </div>
        <span className="spacer" />
        <button ref={headerMenu.anchorRef} type="button" className="btn btn-ghost btn-icon" onClick={headerMenu.toggle} aria-label="Chat options">
          <Icon name="more" size={17} />
        </button>
        <Menu {...headerMenu.props} align="end" width={220}>
          {chat.kind === 'group' && <button type="button" className="menu-item" data-menu-close onClick={() => setManage('rename')}><Icon name="edit" size={15} />Rename group</button>}
          {chat.kind === 'group' && <button type="button" className="menu-item" data-menu-close onClick={() => setManage('add')}><Icon name="users" size={15} />Add people</button>}
          {chat.kind === 'dm' && <button type="button" className="menu-item" data-menu-close onClick={() => setManage('add')}><Icon name="users" size={15} />Start a group with them</button>}
          <button type="button" className="menu-item" data-menu-close onClick={async () => { patchChat(chat.id, { muted: !chat.muted }); try { await setMuted(chat.id, uid, !chat.muted); } catch (e) { toast(e.message, { icon: 'alert' }); } }}>
            <Icon name="bell" size={15} />{chat.muted ? 'Unmute' : 'Mute notifications'}
          </button>
          {chat.kind === 'group' && (
            <button type="button" className="menu-item is-danger" data-menu-close onClick={async () => { try { await leaveChat(chat.id, uid); navigate('/messages'); refresh(); } catch (e) { toast(e.message, { icon: 'alert' }); } }}>
              <Icon name="logout" size={15} />Leave group
            </button>
          )}
        </Menu>
      </header>

      <div className="ms-scroll" ref={scrollRef} onScroll={onScroll}>
        {older && <div className="ms-older"><span className="spinner" /></div>}
        {!hasMore && !loading && (
          <div className="ms-intro">
            <ChatAvatar chat={chat} people={people} uid={uid} online={online} size={56} />
            <h3>{title}</h3>
            <p className="t-3">
              {chat.kind === 'dm' ? `This is the start of your conversation with ${title.split(' ')[0]}.` : 'This is the start of the group.'}
            </p>
          </div>
        )}
        {loading && !messages.length ? null : rows.map(r => (r.type === 'day' ? (
          <div key={r.key} className="ms-day"><span>{r.label}</span></div>
        ) : (
          <Message
            key={r.key}
            m={r.m}
            first={r.first}
            last={r.last}
            mine={r.m.user_id === uid}
            group={chat.kind === 'group'}
            author={people[r.m.user_id]}
            replyTo={r.m.reply_to ? byId[r.m.reply_to] : null}
            people={people}
            uid={uid}
            editing={editing === r.m.id}
            onEdit={(body) => saveEdit(r.m, body)}
            onCancelEdit={() => setEditing(null)}
            onReact={(em) => react(r.m, em)}
            onReply={() => { setReply(r.m); composerRef.current?.focus(); }}
            onMenu={(e) => msgMenu(e, r.m)}
            onRetry={() => retry(r.m)}
            onImage={(url) => openImages(r.m, url)}
            onJump={(id) => {
              const el = scrollRef.current?.querySelector(`[data-mid="${id}"]`);
              if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('is-flash'); setTimeout(() => el.classList.remove('is-flash'), 1200); }
            }}
            seen={lastMine && r.m.id === lastMine.id ? readers : null}
            dm={chat.kind === 'dm'}
          />
        )))}
        {typing.typers.length > 0 && (
          <div className="ms-typing" aria-live="polite">
            <span className="ms-typing-faces">{typing.typers.slice(0, 3).map(id => <Avatar key={id} person={people[id]} size={22} />)}</span>
            <span className="ms-bubble ms-typing-bubble"><TypingDots /></span>
            <span className="ms-typing-text t-3">
              {typing.typers.length === 1 ? `${people[typing.typers[0]]?.name?.split(' ')[0] || 'Someone'} is typing`
                : typing.typers.length === 2 ? `${typing.typers.map(id => people[id]?.name?.split(' ')[0] || 'Someone').join(' and ')} are typing`
                  : 'Several people are typing'}
            </span>
          </div>
        )}
      </div>

      {!atBottom && (
        <button type="button" className={`ms-jump ${fresh ? 'has-new' : ''}`} onClick={() => { stick.current = true; scrollToEnd(true); }}>
          {fresh ? `${fresh} new message${fresh === 1 ? '' : 's'}` : 'Latest'}<Icon name="chevronDown" size={14} />
        </button>
      )}

      <Composer
        ref={composerRef}
        chatId={chat.id}
        title={title}
        reply={reply}
        replyAuthor={reply ? (reply.user_id === uid ? 'yourself' : people[reply.user_id]?.name) : null}
        onCancelReply={() => setReply(null)}
        onSend={send}
        onTyping={typing.ping}
        onStopTyping={typing.stop}
        onEditLast={() => {
          const m = [...messages].reverse().find(x => x.user_id === uid && x.body && !x.deleted_at && !x.pending);
          if (m) setEditing(m.id);
        }}
      />

      {dragOver && <div className="ms-dropzone"><Icon name="upload" size={22} />Drop to attach</div>}
      {gallery && <Lightbox images={gallery.images} index={gallery.index} onIndex={(i) => setGallery(g => ({ ...g, index: i }))} onClose={() => setGallery(null)} />}
      {manage && (
        <ManageDialog
          mode={manage}
          chat={chat}
          team={team}
          uid={uid}
          onClose={() => setManage(null)}
          onDone={async (id) => { setManage(null); await refresh(); if (id) navigate(`/messages/${id}`); }}
        />
      )}
    </div>
  );
}

// Realtime for one chat's messages (inserts and edits).
function supabase_channel(chatId, onChange) {
  const ch = supabase.channel(`chat-msgs:${chatId}:${Math.random().toString(36).slice(2, 7)}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `chat_id=eq.${chatId}` }, ({ new: m }) => onChange(m, 'INSERT'))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_messages', filter: `chat_id=eq.${chatId}` }, ({ new: m }) => onChange(m, 'UPDATE'))
    .subscribe();
  return () => supabase.removeChannel(ch);
}

// ── One message ─────────────────────────────────────────────
function Message({ m, first, last, mine, group, author, replyTo, people, uid, editing, onEdit, onCancelEdit, onReact, onReply, onMenu, onRetry, onImage, onJump, seen, dm }) {
  const [draft, setDraft] = useState(m.body);
  const reactMenu = useMenu();
  useEffect(() => { if (editing) setDraft(m.body); }, [editing, m.body]);
  const images = (m.attachments || []).filter(a => a.kind === 'image');
  const videos = (m.attachments || []).filter(a => a.kind !== 'image' && isVideoAttachment(a));
  const files = (m.attachments || []).filter(a => a.kind !== 'image' && !isVideoAttachment(a));
  const big = !m.attachments?.length && !m.gif && onlyEmoji(m.body);
  const reactions = Object.entries(m.reactions || {}).filter(([, ids]) => ids?.length);
  const time = format(new Date(m.created_at), 'h:mm a');

  return (
    <div
      data-mid={m.id}
      className={`ms-msg ${mine ? 'is-mine' : ''} ${first ? 'is-first' : ''} ${last ? 'is-last' : ''} ${m.pending ? 'is-pending' : ''} ${m.failed ? 'is-failed' : ''}`}
      onContextMenu={onMenu}
    >
      {!mine && <span className="ms-msg-av">{last && <Avatar person={author} size={28} />}</span>}
      <div className="ms-msg-col">
        {first && !mine && group && <span className="ms-msg-name">{author?.name || 'Someone'}</span>}
        {replyTo && (
          <button type="button" className="ms-quote" onClick={() => onJump(replyTo.id)}>
            <Icon name="undo" size={11} />
            <b>{replyTo.user_id === uid ? 'You' : people[replyTo.user_id]?.name?.split(' ')[0] || 'Someone'}</b>
            <span className="truncate">{replyTo.deleted_at ? 'Message deleted' : previewOf(replyTo) || 'Attachment'}</span>
          </button>
        )}
        <div className="ms-msg-line">
          {m.deleted_at ? (
            <span className="ms-bubble ms-deleted">Message deleted</span>
          ) : editing ? (
            <form className="ms-edit" onSubmit={(e) => { e.preventDefault(); onEdit(draft); }}>
              <textarea
                autoFocus
                value={draft}
                rows={Math.min(6, draft.split('\n').length)}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onEdit(draft); }
                  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancelEdit(); }
                }}
              />
              <span className="ms-edit-hint t-3">Enter to save · Esc to cancel</span>
            </form>
          ) : (
            <div className="ms-content">
              {m.gif && (
                <span className="ms-gif" style={m.gif.w ? { aspectRatio: `${m.gif.w} / ${m.gif.h}` } : undefined}>
                  <img src={m.gif.url} alt={m.gif.title || 'GIF'} loading="lazy" />
                  <span className="ms-gif-tag">GIF</span>
                </span>
              )}
              {images.length > 0 && (
                <span className={`ms-imgs n-${Math.min(images.length, 4)}`}>
                  {images.slice(0, 4).map((a, i) => (
                    <button key={a.url} type="button" className="ms-img" onClick={() => onImage(a.url)} style={images.length === 1 && a.w ? { aspectRatio: `${a.w} / ${a.h}` } : undefined}>
                      <img src={a.url} alt={a.name} loading="lazy" />
                      {i === 3 && images.length > 4 && <span className="ms-img-more">+{images.length - 4}</span>}
                    </button>
                  ))}
                </span>
              )}
              {videos.map(v => <VideoPlayer key={v.url} src={v.url} name={v.name} />)}
              {files.map(f => (
                <a key={f.url} className="ms-file" href={f.url} target="_blank" rel="noopener noreferrer" download={f.name}>
                  <span className="ms-file-icon"><Icon name="file" size={16} /></span>
                  <span className="ms-file-text"><b className="truncate">{f.name}</b><span className="t-3">{fileSize(f.size)}</span></span>
                  <Icon name="upload" size={14} className="ms-file-dl" />
                </a>
              ))}
              {m.body && (
                <span className={`ms-bubble ${big ? 'is-emoji' : ''}`}>
                  <Linkified text={m.body} />
                  {m.edited_at && <span className="ms-edited">(edited)</span>}
                </span>
              )}
            </div>
          )}
          {!m.deleted_at && !editing && !m.pending && (
            <span className="ms-actions">
              <button ref={reactMenu.anchorRef} type="button" className="ms-act" onClick={reactMenu.toggle} title="React" aria-label="React">
                <span aria-hidden="true">☺</span>
              </button>
              <button type="button" className="ms-act" onClick={onReply} title="Reply" aria-label="Reply"><Icon name="undo" size={14} /></button>
              <button type="button" className="ms-act" onClick={onMenu} title="More" aria-label="More"><Icon name="more" size={14} /></button>
              <Menu {...reactMenu.props} align={mine ? 'end' : 'start'} className="ms-react-menu">
                <div className="ms-react-row">
                  {QUICK.map(em => (
                    <button key={em} type="button" className="ms-react-pick" data-menu-close onClick={() => { onReact(em); reactMenu.close(); }}>{em}</button>
                  ))}
                </div>
              </Menu>
            </span>
          )}
        </div>
        {reactions.length > 0 && (
          <div className="ms-reactions">
            {reactions.map(([em, ids]) => (
              <button
                key={em} type="button" className={`ms-reaction ${ids.includes(uid) ? 'is-mine' : ''}`}
                onClick={() => onReact(em)}
                title={ids.map(id => (id === uid ? 'You' : people[id]?.name || 'Someone')).join(', ')}
              >
                {em}<span>{ids.length}</span>
              </button>
            ))}
          </div>
        )}
        {(last || m.failed || seen) && (
          <span className="ms-meta">
            {m.failed ? (
              <button type="button" className="ms-failed" onClick={onRetry}><Icon name="alert" size={12} />Not sent · Retry</button>
            ) : m.pending ? 'Sending…' : (
              <>
                {time}
                {seen && (dm
                  ? <span className="ms-seen">{seen.length ? ' · Seen' : ' · Sent'}</span>
                  : seen.length > 0 && <span className="ms-seen-faces">{seen.slice(0, 5).map(id => <Avatar key={id} person={people[id]} size={14} />)}</span>)}
              </>
            )}
          </span>
        )}
      </div>
    </div>
  );
}

// ── Composer ────────────────────────────────────────────────
const Composer = React.forwardRef(function Composer({ chatId, title, reply, replyAuthor, onCancelReply, onSend, onTyping, onStopTyping, onEditLast }, ref) {
  const draftKey = `tf-chat-draft:${chatId}`;
  const [text, setText] = useState(() => { try { return sessionStorage.getItem(draftKey) || ''; } catch { return ''; } });
  const [files, setFiles] = useState([]); // { id, name, status: 'up' | 'done' | 'error', att, preview }
  const area = useRef(null);
  const pick = useRef(null);
  const gifMenu = useMenu();
  const emojiMenu = useMenu();

  useEffect(() => { try { if (text) sessionStorage.setItem(draftKey, text); else sessionStorage.removeItem(draftKey); } catch { /* ignore */ } }, [text, draftKey]);

  // Grow with the text, up to a point.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  const addFiles = useCallback((list) => {
    list.filter(Boolean).forEach(file => {
      const id = Math.random().toString(36).slice(2);
      const preview = /^image\//.test(file.type) ? URL.createObjectURL(file) : null;
      setFiles(f => [...f, { id, name: file.name, size: file.size, status: 'up', preview }]);
      uploadChatFile(chatId, file)
        .then(att => setFiles(f => f.map(x => (x.id === id ? { ...x, status: 'done', att } : x))))
        .catch(e => { setFiles(f => f.map(x => (x.id === id ? { ...x, status: 'error' } : x))); toast(e.message, { icon: 'alert' }); });
    });
    area.current?.focus();
  }, [chatId]);

  React.useImperativeHandle(ref, () => ({ focus: () => area.current?.focus(), addFiles }), [addFiles]);

  const uploading = files.some(f => f.status === 'up');
  const ready = files.filter(f => f.status === 'done').map(f => f.att);
  const canSend = !uploading && (text.trim() || ready.length);

  const submit = () => {
    if (!canSend) return;
    onSend({ body: text, attachments: ready });
    setText('');
    files.forEach(f => f.preview && URL.revokeObjectURL(f.preview));
    setFiles([]);
  };

  const insert = (s) => {
    const el = area.current;
    const at = el ? el.selectionStart : text.length;
    const next = text.slice(0, at) + s + text.slice(el ? el.selectionEnd : at);
    setText(next);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + s.length, at + s.length); });
  };

  return (
    <div className="ms-composer">
      {reply && (
        <div className="ms-replying">
          <Icon name="undo" size={13} />
          <span className="truncate">Replying to <b>{replyAuthor || 'message'}</b>: {previewOf(reply) || 'Attachment'}</span>
          <button type="button" className="ms-x" onClick={onCancelReply} aria-label="Cancel reply"><Icon name="x" size={13} /></button>
        </div>
      )}
      {files.length > 0 && (
        <div className="ms-tray">
          {files.map(f => (
            <span key={f.id} className={`ms-tray-item is-${f.status}`}>
              {f.preview ? <img src={f.preview} alt="" /> : <span className="ms-tray-file"><Icon name="file" size={15} /><span className="truncate">{f.name}</span></span>}
              {f.status === 'up' && <span className="ms-tray-busy"><span className="spinner" /></span>}
              {f.status === 'error' && <span className="ms-tray-busy"><Icon name="alert" size={15} /></span>}
              <button type="button" className="ms-tray-x" onClick={() => setFiles(list => list.filter(x => x.id !== f.id))} aria-label={`Remove ${f.name}`}><Icon name="x" size={11} /></button>
            </span>
          ))}
        </div>
      )}
      <div className="ms-box">
        <button type="button" className="ms-tool" onClick={() => pick.current?.click()} title="Attach files" aria-label="Attach files"><Icon name="paperclip" size={17} /></button>
        <input ref={pick} type="file" multiple hidden onChange={(e) => { addFiles([...e.target.files]); e.target.value = ''; }} />
        <textarea
          ref={area}
          className="ms-input"
          rows={1}
          value={text}
          placeholder={`Message ${title}`}
          onChange={(e) => { setText(e.target.value); if (e.target.value) onTyping(); else onStopTyping(); }}
          onPaste={(e) => {
            const pasted = [...(e.clipboardData?.files || [])];
            if (pasted.length) { e.preventDefault(); addFiles(pasted); }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
            else if (e.key === 'Escape' && reply) { e.preventDefault(); e.stopPropagation(); onCancelReply(); }
            else if (e.key === 'ArrowUp' && !text) { e.preventDefault(); onEditLast(); }
          }}
          onBlur={onStopTyping}
        />
        <button ref={emojiMenu.anchorRef} type="button" className="ms-tool" onClick={emojiMenu.toggle} title="Emoji" aria-label="Emoji"><span className="ms-tool-emoji" aria-hidden="true">☺</span></button>
        <button ref={gifMenu.anchorRef} type="button" className="ms-tool ms-tool-gif" onClick={gifMenu.toggle} title="GIF" aria-label="Send a GIF">GIF</button>
        <button type="button" className="ms-send" onClick={submit} disabled={!canSend} aria-label="Send"><Icon name="send" size={16} /></button>
      </div>
      <p className="ms-hint t-4 hide-phone">Enter to send · Shift + Enter for a new line · ↑ to edit your last message</p>

      <Menu {...emojiMenu.props} align="end" width={292} className="ms-emoji-menu">
        <div className="ms-emoji-grid">
          {EMOJI.map(em => <button key={em} type="button" className="ms-emoji" onClick={() => insert(em)}>{em}</button>)}
        </div>
      </Menu>
      <Menu {...gifMenu.props} align="end" width={360} className="ms-gif-menu">
        {gifMenu.open && (
          <GifPicker
            onPick={(g) => { gifMenu.close(); onSend({ gif: { url: g.url, still: g.still, w: g.w, h: g.h, title: g.title } }); }}
            onUpload={() => { gifMenu.close(); pick.current?.click(); }}
          />
        )}
      </Menu>
    </div>
  );
});

function GifPicker({ onPick, onUpload }) {
  const [q, setQ] = useState('');
  const [gifs, setGifs] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!GIPHY_KEY) return undefined;
    let live = true;
    const t = setTimeout(() => {
      searchGifs(q).then(g => { if (live) { setGifs(g); setErr(''); } }).catch(e => live && setErr(e.message));
    }, q ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  if (!GIPHY_KEY) {
    return (
      <div className="ms-gif-off">
        <p><b>GIF search isn’t switched on yet.</b></p>
        <p className="t-3">Add a free GIPHY API key as <code>REACT_APP_GIPHY_KEY</code> to search GIFs here. You can still send a GIF file.</p>
        <button type="button" className="btn btn-sm" onClick={onUpload}><Icon name="upload" size={13} />Upload a GIF</button>
      </div>
    );
  }
  return (
    <div className="ms-gifs" onClick={(e) => e.stopPropagation()}>
      <SearchInput value={q} onChange={setQ} placeholder="Search GIPHY" autoFocus />
      <div className="ms-gif-grid">
        {err && <p className="t-3 ms-gif-note">{err}</p>}
        {gifs === null && !err && Array.from({ length: 8 }).map((_, i) => <span key={i} className="ms-gif-ghost" />)}
        {gifs && gifs.length === 0 && <p className="t-3 ms-gif-note">No GIFs for “{q}”.</p>}
        {(gifs || []).map(g => (
          <button key={g.id} type="button" className="ms-gif-pick" onClick={() => onPick(g)} title={g.title} style={{ aspectRatio: `${g.pw} / ${g.ph}` }}>
            <img src={g.preview} alt={g.title} loading="lazy" />
          </button>
        ))}
      </div>
      <span className="ms-giphy t-4">Powered by GIPHY</span>
    </div>
  );
}

// ── Rename / add people ─────────────────────────────────────
function ManageDialog({ mode, chat, team, uid, onClose, onDone }) {
  const [name, setName] = useState(chat.name || '');
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const inChat = new Set((chat.members || []).map(m => m.user_id));
  const candidates = team.filter(p => p.id !== uid && !inChat.has(p.id));

  const save = async () => {
    setBusy(true);
    try {
      if (mode === 'rename') { await renameChat(chat.id, name); await onDone(); return; }
      if (chat.kind === 'dm') {
        // A DM stays a DM: adding people starts a new group with everyone.
        const id = await startChat(chat.team_id || null, [...inChat, ...picked].filter(x => x !== uid), name || '');
        await onDone(id);
        return;
      }
      await addMembers(chat.id, picked);
      await onDone();
    } catch (e) { toast(e.message, { icon: 'alert' }); setBusy(false); }
  };

  return (
    <Dialog
      title={mode === 'rename' ? 'Rename group' : chat.kind === 'dm' ? 'Start a group' : 'Add people'}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy || (mode === 'add' && !picked.length)}>
            {busy ? <span className="spinner" /> : mode === 'rename' ? 'Save' : chat.kind === 'dm' ? 'Start group' : 'Add'}
          </button>
        </>
      )}
    >
      {mode === 'rename' ? (
        <input className="input" autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Group name" maxLength={80}
          onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
      ) : (
        <ul className="ms-new-list">
          {candidates.length === 0 && <li className="t-3 ms-new-empty">Everyone on the team is already here.</li>}
          {candidates.map(p => {
            const on = picked.includes(p.id);
            return (
              <li key={p.id}>
                <button type="button" className={`ms-new-row ${on ? 'is-on' : ''}`} onClick={() => setPicked(x => (on ? x.filter(i => i !== p.id) : [...x, p.id]))}>
                  <Avatar person={p} size={30} />
                  <span className="ms-new-who"><b>{`${p.first_name || ''} ${p.last_name || ''}`.trim() || p.email}</b></span>
                  <span className={`ms-check ${on ? 'is-on' : ''}`}>{on && <Icon name="check" size={13} stroke={2.6} />}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
