// ============================================================
// A task's picture for cards: its own image (attachment or screenshot), or
// else the newest picture posted in its comments.
//
//   const fromComments = useCommentImages(tasks);   // Map taskId → url
//   const src = taskImageOf(t, fromComments);
// ============================================================
import { useEffect, useMemo, useState } from 'react';
import { supabase } from './supabase';

const IMG_RE = /\.(png|jpe?g|gif|webp|avif)(\?|$)/i;
const isImage = (a) => a && (a.kind === 'image' || IMG_RE.test(a.url || ''));

/** The task's own picture, if it has one. */
export const ownImageOf = (t) => (t.attachments || []).find(isImage)?.url || t.png_url || null;

/** What a card shows: the task's own picture, else its newest comment picture. */
export const taskImageOf = (t, fromComments) => ownImageOf(t) || fromComments?.get(t.id) || null;

// taskId → url | null (null: looked, no picture). Shared by every card view.
const known = new Map();
const EVENT = 'tf-comment-images';
const announce = () => window.dispatchEvent(new CustomEvent(EVENT));
const inflight = new Set();

async function load(ids) {
  ids.forEach(id => inflight.add(id));
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      // Only comments with a picture, newest first: the first seen per task wins.
      const { data, error } = await supabase.from('task_comments')
        .select('task_id, attachments, created_at')
        .in('task_id', chunk)
        // As JSON (an array given to .contains() is sent as a Postgres array).
        .filter('attachments', 'cs', JSON.stringify([{ kind: 'image' }]))
        .order('created_at', { ascending: false })
        .limit(500);
      // Looked (or couldn't): don't ask again for these until something changes.
      chunk.forEach(id => { if (!known.has(id)) known.set(id, null); });
      if (error) continue;
      const seen = new Set();
      (data || []).forEach(c => {
        if (seen.has(c.task_id)) return;
        const imgs = (c.attachments || []).filter(isImage);
        if (!imgs.length) return;
        seen.add(c.task_id);
        known.set(c.task_id, imgs[imgs.length - 1].url);
      });
    }
  } finally {
    ids.forEach(id => inflight.delete(id));
    announce();
  }
}

/** A comment with pictures was posted: its last one becomes the card picture. */
export function noteCommentImages(taskId, attachments) {
  const imgs = (attachments || []).filter(isImage);
  if (!taskId || !imgs.length) return;
  known.set(taskId, imgs[imgs.length - 1].url);
  announce();
}

/** A comment was removed: look again next time a card asks. */
export function forgetCommentImages(taskId) {
  if (!known.delete(taskId)) return;
  announce();
}

/**
 * Newest comment picture for each of these tasks that has no picture of its
 * own (others aren't looked up: their own picture wins anyway).
 */
export function useCommentImages(tasks, enabled = true) {
  const [tick, setTick] = useState(0);
  const need = useMemo(() => (enabled ? (tasks || []).filter(t => t?.id && !ownImageOf(t)).map(t => t.id) : []), [tasks, enabled]);
  const key = need.join(',');

  useEffect(() => {
    const on = () => setTick(n => n + 1);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);

  useEffect(() => {
    if (!key) return;
    const missing = key.split(',').filter(id => !known.has(id) && !inflight.has(id));
    if (missing.length) load(missing);
  }, [key, tick]);

  // A new Map when anything changes, so cards re-render.
  return useMemo(() => {
    const m = new Map();
    need.forEach(id => { const u = known.get(id); if (u) m.set(id, u); });
    return m;
  }, [need, tick]);
}
