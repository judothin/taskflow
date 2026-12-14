import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from './AuthContext';
import { useTeam } from './TeamContext';
import { fetchChats, previewOf } from '../lib/chat';
import { cachedTeamMembers, fetchTeamMembers } from '../lib/teams';
import { peek, keep } from '../lib/instant';
import { desktopNotify } from '../lib/desktop';
import { toast } from '../ui';

// ══════════════════════════════════════════════════════════════
// Messages, app-wide: your chats on this team (newest first), how many
// unread, who's online, and a toast for a new message you're not looking
// at. pages/Messages draws them; the rail shows the unread count.
// ══════════════════════════════════════════════════════════════

const ChatContext = createContext({ chats: [], unread: 0, online: new Set(), people: {} });
export const useChats = () => useContext(ChatContext);

const fullName = (p) => (p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() || p.email || 'Someone' : 'Someone');

export function ChatProvider({ children }) {
  const { user } = useAuth();
  const { activeTeamId } = useTeam();
  const uid = user?.id;
  const key = activeTeamId && uid ? `chats:${activeTeamId}:${uid}` : null;
  const [chats, setChats] = useState(() => (key && peek(key)) || []);
  const [loaded, setLoaded] = useState(() => !!(key && peek(key)));
  const [ready, setReady] = useState(true); // false when the chat tables are missing
  const [online, setOnline] = useState(() => new Set());
  const [members, setMembers] = useState(() => cachedTeamMembers(activeTeamId) || []);
  const openRef = useRef(null); // the chat on screen right now
  const navRef = useRef(null);

  const people = useMemo(() => {
    const m = {};
    members.forEach(p => { m[p.id] = { ...p, name: fullName(p) }; });
    return m;
  }, [members]);
  const peopleRef = useRef(people);
  peopleRef.current = people;

  const refresh = useCallback(async () => {
    if (!activeTeamId || !uid) return;
    try {
      const list = await fetchChats(activeTeamId);
      setChats(list);
      keep(key, list);
      setReady(true);
    } catch (e) {
      if (/chat_list|does not exist|schema cache/i.test(e.message)) setReady(false);
    } finally {
      setLoaded(true);
    }
  }, [activeTeamId, uid, key]);

  useEffect(() => {
    setChats((key && peek(key)) || []);
    setMembers(cachedTeamMembers(activeTeamId) || []);
    if (!activeTeamId) return;
    fetchTeamMembers(activeTeamId).then(m => { if (m?.length) setMembers(m); });
    refresh();
  }, [activeTeamId, key, refresh]);

  // Live: new messages move a chat up and count as unread; joining,
  // leaving and renames reload the list.
  useEffect(() => {
    if (!activeTeamId || !uid) return undefined;
    const ch = supabase.channel(`chat-feed:${activeTeamId}:${Math.random().toString(36).slice(2, 7)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `team_id=eq.${activeTeamId}` }, ({ new: m }) => {
        let known = false;
        let muted = false;
        setChats(list => list.map(c => {
          if (c.id !== m.chat_id) return c;
          known = true;
          muted = c.muted;
          const mine = m.user_id === uid;
          const looking = openRef.current === c.id && document.visibilityState === 'visible';
          return {
            ...c,
            last_message_at: m.created_at,
            last_message: { ...m, files: m.attachments?.length || 0, has_gif: !!m.gif },
            unread: mine || looking ? 0 : (c.unread || 0) + 1,
            last_read_at: mine || looking ? m.created_at : c.last_read_at,
          };
        }).sort((a, b) => new Date(b.last_message_at) - new Date(a.last_message_at)));
        if (!known) { refresh(); return; }
        if (m.user_id !== uid && !muted && openRef.current !== m.chat_id) {
          const who = peopleRef.current[m.user_id]?.name || 'New message';
          desktopNotify({ title: who, body: previewOf(m, uid) || 'Sent something', path: `/messages/${m.chat_id}` });
          toast(`${who}: ${previewOf(m, uid) || 'sent something'}`.slice(0, 120), {
            icon: 'message',
            action: { label: 'Open', onClick: () => navRef.current?.(`/messages/${m.chat_id}`) },
          });
        }
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chats', filter: `team_id=eq.${activeTeamId}` }, ({ new: c }) => {
        setChats(list => list.map(x => (x.id === c.id ? { ...x, name: c.name } : x)));
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_members', filter: `team_id=eq.${activeTeamId}` }, refresh)
      .subscribe();
    // Realtime keeps the list current; coming back re-reads it at most every 2 minutes.
    let lastFocus = Date.now();
    const onFocus = () => { if (Date.now() - lastFocus > 120000) { lastFocus = Date.now(); refresh(); } };
    window.addEventListener('focus', onFocus);
    return () => { supabase.removeChannel(ch); window.removeEventListener('focus', onFocus); };
  }, [activeTeamId, uid, refresh]);

  // Who's online on this team (green dots).
  useEffect(() => {
    if (!activeTeamId || !uid) return undefined;
    const ch = supabase.channel(`presence:${activeTeamId}`, { config: { presence: { key: uid } } });
    ch.on('presence', { event: 'sync' }, () => setOnline(new Set(Object.keys(ch.presenceState()))))
      .subscribe((status) => { if (status === 'SUBSCRIBED') ch.track({ at: Date.now() }); });
    return () => { supabase.removeChannel(ch); };
  }, [activeTeamId, uid]);

  // The page tells us which chat is open, so it isn't counted unread.
  const setOpenChat = useCallback((id) => {
    openRef.current = id;
    if (id) setChats(list => list.map(c => (c.id === id && c.unread ? { ...c, unread: 0, last_read_at: new Date().toISOString() } : c)));
  }, []);
  const patchChat = useCallback((id, patch) => setChats(list => list.map(c => (c.id === id ? { ...c, ...patch } : c))), []);

  const unread = chats.reduce((n, c) => n + (c.muted ? 0 : (c.unread || 0)), 0);

  const value = useMemo(() => ({
    chats, loaded, ready, unread, online, people, members, refresh, setOpenChat, patchChat,
    setNavigate: (fn) => { navRef.current = fn; },
  }), [chats, loaded, ready, unread, online, people, members, refresh, setOpenChat, patchChat]);

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

/** A chat's title: its name, else the other people's names. */
export function chatTitle(chat, people, uid) {
  if (!chat) return '';
  if (chat.kind === 'group' && chat.name) return chat.name;
  const others = (chat.members || []).map(m => m.user_id).filter(id => id !== uid);
  if (!others.length) return 'Just you';
  const names = others.map(id => people[id]?.name || 'Someone');
  if (chat.kind === 'dm') return names[0];
  return names.length > 3 ? `${names.slice(0, 3).map(n => n.split(' ')[0]).join(', ')} +${names.length - 3}` : names.map(n => n.split(' ')[0]).join(', ');
}
