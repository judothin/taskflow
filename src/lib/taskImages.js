// ============================================================
// A task's picture for cards: its own image (attachment or screenshot), or
// else the newest picture posted in its comments.
//
//   const fromComments = useCommentImages(tasks);   // Map taskId → url
//   const src = taskImageOf(t, fromComments);
// ============================================================
import { useEffect, useMemo, useState } from 'react';
import { supabase } from './supabase';

// ── Pictures ready before their cards ─────────────────────────
// Card pictures used to wait for the task list (the slowest query on the
// page), then for the cards to render, then download, then fade in one by
// one. Instead, the pictures from last time are remembered in this browser
// and fetched the moment the app opens, alongside the task list, so they're
// usually ready by the time their cards appear and show with them at once.
// New ones are fetched as soon as their URL is known.
const SEEN_KEY = 'tf-card-pics';
const SEEN_MAX = 80;
const ready = new Set();   // downloaded and decoded: show without a fade
const warming = new Map(); // url → Promise
let recent = [];
try { recent = JSON.parse(localStorage.getItem(SEEN_KEY)) || []; } catch { recent = []; }
let saveTimer = null;
const remember = (url) => {
  if (recent[0] === url) return;
  recent = [url, ...recent.filter(u => u !== url)].slice(0, SEEN_MAX);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem(SEEN_KEY, JSON.stringify(recent)); } catch { /* full */ } }, 800);
};

/** Start fetching (and decoding) a card picture now. */
export function warmImage(url) {
  if (!url || typeof Image === 'undefined') return Promise.resolve();
  remember(url);
  if (warming.has(url)) return warming.get(url);
  const im = new Image();
  im.decoding = 'async';
  im.fetchPriority = 'high';
  im.src = url;
  const p = (im.decode ? im.decode() : new Promise((ok, no) => { im.onload = ok; im.onerror = no; }))
    .then(() => { ready.add(url); }, () => {});
  warming.set(url, p);
  return p;
}
/** Already downloaded and decoded: show it straight away, no fade. */
export const isImageReady = (url) => ready.has(url);

if (typeof window !== 'undefined') recent.slice(0, 40).forEach(u => warmImage(u));

const IMG_RE = /\.(png|jpe?g|gif|webp|avif)(\?|$)/i;
const isImage = (a) => a && (a.kind === 'image' || IMG_RE.test(a.url || ''));

/** The task's own picture, if it has one. */
export const ownImageOf = (t) => (t.attachments || []).find(isImage)?.url || t.png_url || null;

/** What a card shows: the task's own picture, else its newest comment picture. */
export const taskImageOf = (t, fromComments) => {
  const url = ownImageOf(t) || fromComments?.get(t.id) || null;
  if (url && !warming.has(url)) warmImage(url);
  return url;
};

// taskId → url | null (null: looked, no picture). Shared by every card view.
// Remembered from last time too, so a card knows its comment picture on
// first paint; still looked up again once per visit.
const KNOWN_KEY = 'tf-comment-pics';
const known = new Map((() => { try { return JSON.parse(localStorage.getItem(KNOWN_KEY)) || []; } catch { return []; } })());
const checked = new Set();
let knownTimer = null;
const saveKnown = () => {
  clearTimeout(knownTimer);
  knownTimer = setTimeout(() => {
    try { localStorage.setItem(KNOWN_KEY, JSON.stringify([...known].filter(([, u]) => u).slice(-300))); } catch { /* full */ }
  }, 800);
};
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
      chunk.forEach(id => { checked.add(id); if (!known.has(id)) known.set(id, null); });
      if (error) continue;
      const seen = new Set();
      (data || []).forEach(c => {
        if (seen.has(c.task_id)) return;
        const imgs = (c.attachments || []).filter(isImage);
        if (!imgs.length) return;
        seen.add(c.task_id);
        known.set(c.task_id, imgs[imgs.length - 1].url);
        warmImage(imgs[imgs.length - 1].url);
      });
    }
  } finally {
    ids.forEach(id => inflight.delete(id));
    saveKnown();
    announce();
  }
}

/** A comment with pictures was posted: its last one becomes the card picture. */
export function noteCommentImages(taskId, attachments) {
  const imgs = (attachments || []).filter(isImage);
  if (!taskId || !imgs.length) return;
  known.set(taskId, imgs[imgs.length - 1].url);
  checked.add(taskId);
  warmImage(imgs[imgs.length - 1].url);
  saveKnown();
  announce();
}

/** A comment was removed: look again next time a card asks. */
export function forgetCommentImages(taskId) {
  checked.delete(taskId);
  if (!known.delete(taskId)) return;
  saveKnown();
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
    const missing = key.split(',').filter(id => !checked.has(id) && !inflight.has(id));
    if (missing.length) load(missing);
  }, [key, tick]);

  // A new Map when anything changes, so cards re-render.
  return useMemo(() => {
    const m = new Map();
    need.forEach(id => { const u = known.get(id); if (u) m.set(id, u); });
    return m;
  }, [need, tick]);
}
