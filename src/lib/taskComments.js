import { supabase } from './supabase';
import { uploadFileTo } from './files';

// ══════════════════════════════════════════════════════════════
// Task comments (supabase-task-comments-migration.sql).
// A mention is stored in the body as <@user-id> and listed in `mentions`,
// so names stay right if someone renames themselves.
// ══════════════════════════════════════════════════════════════

export const MENTION_RE = /<@([0-9a-f-]{36})>/g;

export async function fetchComments(taskId) {
  const { data, error } = await supabase.from('task_comments').select('*')
    .eq('task_id', taskId).order('created_at', { ascending: true }).limit(500);
  if (error) throw error;
  return data || [];
}

export async function addComment({ id, taskId, teamId, body, mentions = [], attachments = [] }) {
  const { data, error } = await supabase.from('task_comments')
    .insert({ id, task_id: taskId, team_id: teamId, body, mentions, attachments })
    .select().single();
  if (error) throw error;
  return data;
}

export async function editComment(id, body, mentions) {
  const { error } = await supabase.from('task_comments')
    .update({ body, mentions, edited_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
}

export async function deleteComment(id) {
  const { error } = await supabase.from('task_comments').delete().eq('id', id);
  if (error) throw error;
}

export async function likeComment(id) {
  const { data, error } = await supabase.rpc('task_comment_like', { p_comment_id: id });
  if (error) throw error;
  return data || [];
}

export const uploadCommentFile = (taskId, file) => uploadFileTo(`comments/${taskId}`, file);

/** Body with mentions turned into "@Name", for previews and notifications. */
export function commentText(body, nameOf) {
  return String(body || '').replace(MENTION_RE, (_, id) => `@${nameOf(id) || 'someone'}`);
}

/**
 * The composer shows "@Trish Gilmore"; picked people are remembered so the
 * text can be stored as <@id>. Returns { body, mentions }.
 */
export function encodeMentions(text, picked) {
  let body = text;
  const mentions = new Set();
  // Longest names first, so "@Theo Martin" wins over "@Theo".
  [...picked].sort((a, b) => b.name.length - a.name.length).forEach(p => {
    const token = `@${p.name}`;
    if (body.includes(token)) {
      body = body.split(token).join(`<@${p.id}>`);
      mentions.add(p.id);
    }
  });
  return { body: body.trim(), mentions: [...mentions] };
}

/** The reverse, for editing: <@id> back to "@Name" plus the picked list. */
export function decodeMentions(body, nameOf) {
  const picked = [];
  const text = String(body || '').replace(MENTION_RE, (_, id) => {
    const name = nameOf(id) || 'someone';
    if (!picked.some(p => p.id === id)) picked.push({ id, name });
    return `@${name}`;
  });
  return { text, picked };
}
