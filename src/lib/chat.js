// ============================================================
// Messages: DMs and group chats (tables from supabase-chat-migration.sql).
// Text, files, GIFs, reactions and replies live in chat_messages; typing
// and who's online go over realtime only.
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';

export const PAGE = 50;

export async function fetchChats(teamId) {
  if (!teamId) return [];
  const { data, error } = await supabase.rpc('chat_list', { p_team_id: teamId });
  if (error) throw new Error(error.message);
  return data || [];
}

/** A DM with one person (reused if you already have one), or a new group. */
export async function startChat(teamId, userIds, name) {
  const { data, error } = await supabase.rpc('chat_start', { p_team_id: teamId, p_user_ids: userIds, p_name: name || null });
  if (error) throw new Error(error.message);
  return data;
}

export async function fetchMessages(chatId, before) {
  let q = supabase.from('chat_messages').select('*').eq('chat_id', chatId)
    .order('created_at', { ascending: false }).limit(PAGE);
  if (before) q = q.lt('created_at', before);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data || []).reverse();
}

export async function sendMessage({ id, chatId, teamId, body, attachments = [], gif = null, replyTo = null }) {
  const { data, error } = await supabase.from('chat_messages')
    .insert({ id, chat_id: chatId, team_id: teamId, body: body || '', attachments, gif, reply_to: replyTo })
    .select('*').single();
  if (error) throw new Error(error.message);
  return data;
}

export async function editMessage(id, body) {
  const { error } = await supabase.from('chat_messages').update({ body, edited_at: new Date().toISOString() }).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function deleteMessage(id) {
  const { error } = await supabase.from('chat_messages')
    .update({ body: '', attachments: [], gif: null, deleted_at: new Date().toISOString() }).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function reactTo(id, emoji) {
  const { data, error } = await supabase.rpc('chat_react', { p_message_id: id, p_emoji: emoji });
  if (error) throw new Error(error.message);
  return data;
}

export async function markRead(chatId, uid) {
  if (!chatId || !uid) return;
  await supabase.from('chat_members').update({ last_read_at: new Date().toISOString() }).eq('chat_id', chatId).eq('user_id', uid);
}

export async function renameChat(chatId, name) {
  const { error } = await supabase.from('chats').update({ name: name.trim() || null }).eq('id', chatId);
  if (error) throw new Error(error.message);
}

export async function addMembers(chatId, userIds) {
  const { error } = await supabase.rpc('chat_add_members', { p_chat_id: chatId, p_user_ids: userIds });
  if (error) throw new Error(error.message);
}

export async function leaveChat(chatId, uid) {
  const { error } = await supabase.from('chat_members').delete().eq('chat_id', chatId).eq('user_id', uid);
  if (error) throw new Error(error.message);
}

export async function setMuted(chatId, uid, muted) {
  const { error } = await supabase.from('chat_members').update({ muted }).eq('chat_id', chatId).eq('user_id', uid);
  if (error) throw new Error(error.message);
}

// Images report their size so the thread can hold their space while they load.
function imageSize(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { resolve({ w: img.naturalWidth, h: img.naturalHeight }); URL.revokeObjectURL(url); };
    img.onerror = () => { resolve({}); URL.revokeObjectURL(url); };
    img.src = url;
  });
}

export const MAX_FILE = 50 * 1024 * 1024;

export const uploadChatFile = (chatId, file) => uploadFileTo(`chat/${chatId}`, file);

/** Upload one file into the shared bucket under `folder`; returns an attachment. */
export async function uploadFileTo(folder, file) {
  if (file.size > MAX_FILE) throw new Error(`${file.name} is over 50 MB`);
  const isImage = /^image\//.test(file.type);
  const ext = (file.name?.split('.').pop() || file.type.split('/')[1] || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext || 'bin'}`;
  const [{ error }, size] = await Promise.all([
    supabase.storage.from('task-images').upload(path, file, { contentType: file.type || 'application/octet-stream' }),
    isImage ? imageSize(file) : Promise.resolve({}),
  ]);
  if (error) throw new Error(error.message);
  return {
    url: supabase.storage.from('task-images').getPublicUrl(path).data.publicUrl,
    name: file.name || `file.${ext}`,
    size: file.size,
    type: file.type,
    kind: isImage ? 'image' : /^video\//.test(file.type) ? 'video' : 'file',
    ...size,
  };
}

/** A short line for a chat list: "You: sure", "📎 2 files", "GIF". */
export function previewOf(m, uid) {
  if (!m) return 'No messages yet';
  const who = m.user_id === uid ? 'You: ' : '';
  if (m.deleted_at) return `${who}Message deleted`;
  if (m.body) return `${who}${m.body.replace(/\s+/g, ' ').trim()}`;
  if (m.has_gif || m.gif) return `${who}GIF`;
  const n = m.files ?? m.attachments?.length ?? 0;
  if (n) return `${who}📎 ${n === 1 ? 'A file' : `${n} files`}`;
  return '';
}

/**
 * Typing in one chat, over a realtime broadcast channel.
 *   typers  — ids of others typing now
 *   ping()  — call as you type (throttled); stop() when you send or clear
 */
export function useTyping(chatId, uid) {
  const [typers, setTypers] = useState([]);
  const channelRef = useRef(null);
  const lastSent = useRef(0);
  const timers = useRef({});

  useEffect(() => {
    if (!chatId || !uid) return undefined;
    setTypers([]);
    const ch = supabase.channel(`chat-typing:${chatId}`, { config: { broadcast: { self: false } } });
    const drop = (id) => { clearTimeout(timers.current[id]); delete timers.current[id]; setTypers(t => t.filter(x => x !== id)); };
    ch.on('broadcast', { event: 'typing' }, ({ payload }) => {
      const id = payload?.user_id;
      if (!id || id === uid) return;
      if (payload.stop) { drop(id); return; }
      setTypers(t => (t.includes(id) ? t : [...t, id]));
      clearTimeout(timers.current[id]);
      timers.current[id] = setTimeout(() => drop(id), 4500);
    }).subscribe();
    channelRef.current = ch;
    const all = timers.current;
    return () => {
      Object.values(all).forEach(clearTimeout);
      timers.current = {};
      supabase.removeChannel(ch);
      channelRef.current = null;
    };
  }, [chatId, uid]);

  const ping = useCallback(() => {
    const now = Date.now();
    if (now - lastSent.current < 2000) return;
    lastSent.current = now;
    channelRef.current?.send({ type: 'broadcast', event: 'typing', payload: { user_id: uid } });
  }, [uid]);
  const stop = useCallback(() => {
    if (!lastSent.current) return;
    lastSent.current = 0;
    channelRef.current?.send({ type: 'broadcast', event: 'typing', payload: { user_id: uid, stop: true } });
  }, [uid]);

  // Someone who sent a message has stopped typing.
  const clear = useCallback((id) => setTypers(t => t.filter(x => x !== id)), []);
  return { typers, ping, stop, clear };
}

// ── GIFs (GIPHY; needs REACT_APP_GIPHY_KEY) ──────────────────
export const GIPHY_KEY = process.env.REACT_APP_GIPHY_KEY || '';

export async function searchGifs(query, offset = 0) {
  if (!GIPHY_KEY) return [];
  const base = query.trim()
    ? `https://api.giphy.com/v1/gifs/search?q=${encodeURIComponent(query.trim())}&`
    : 'https://api.giphy.com/v1/gifs/trending?';
  const res = await fetch(`${base}api_key=${GIPHY_KEY}&limit=24&offset=${offset}&rating=pg-13&bundle=messaging_non_clips`);
  if (!res.ok) throw new Error('Couldn’t load GIFs');
  const json = await res.json();
  return (json.data || []).map(g => {
    const full = g.images?.downsized_medium || g.images?.original || {};
    const small = g.images?.fixed_width || full;
    return {
      id: g.id,
      title: g.title || 'GIF',
      url: full.url,
      preview: small.webp || small.url,
      still: g.images?.fixed_width_still?.url,
      w: Number(full.width) || 0,
      h: Number(full.height) || 0,
      pw: Number(small.width) || 200,
      ph: Number(small.height) || 150,
    };
  }).filter(g => g.url);
}
