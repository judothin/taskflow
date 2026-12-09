// ============================================================
// Ready for Review — data helpers
// ------------------------------------------------------------
// Shared by the page (pages/Review.js), its dashboard widget, the sidebar
// badge and the notification feed. Tables and RPCs come from
// supabase-review-migration.sql: status only ever changes through the
// review_* RPCs, which check that the caller is an assigned reviewer (or
// the author/an admin, for resubmitting and editing reviewers).
// ============================================================
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import useRefresh from './useRefresh';
import { peek, fetchInto } from './instant';

// `dot` is the shared .dot-* class; `short` is the tab / eyebrow word.
export const REVIEW_STATUS = {
  pending:    { label: 'Waiting for review', short: 'Open',           dot: 'open' },
  approved:   { label: 'Ready for live',     short: 'Ready for live', dot: 'completed' },
  needs_work: { label: 'Needs work',         short: 'Needs work',     dot: 'in_progress' },
  live:       { label: 'Live',               short: 'Live',           dot: 'live' },
};

// Row label for one person: an open post they're a reviewer on reads
// "Needs your review" (red) rather than "Waiting for review".
export function reviewStatusFor(post, uid) {
  if (isWaitingOn(post, uid)) return { label: 'Needs your review', dot: 'needs' };
  const s = REVIEW_STATUS[post.status] || REVIEW_STATUS.pending;
  return { label: s.label, dot: s.dot };
}

// "Files to push" (merged in from Go Live): one file per line, anything
// after a spaced dash is a note about that file.
const NOTE_SPLIT = /\s+[—–-]\s+/;
export function parseFiles(text) {
  return (text || '').split('\n').map(l => l.trim()).filter(Boolean).map(line => {
    const m = line.match(NOTE_SPLIT);
    if (!m) return { path: line, note: '' };
    return { path: line.slice(0, m.index), note: line.slice(m.index + m[0].length) };
  });
}

// Fired after any change made from this tab, so lists elsewhere on screen
// (widget, badge) refresh without waiting for realtime.
export const REVIEWS_CHANGED = 'reviews-changed';
export const notifyReviewsChanged = () => window.dispatchEvent(new CustomEvent(REVIEWS_CHANGED));

const POST_SELECT = '*, author:profiles!created_by(id, first_name, last_name, color, avatar_url)';

export const fullName = (p) => (p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() : '');
export const initialsOf = (p) =>
  p ? `${p.first_name?.[0] || ''}${p.last_name?.[0] || ''}`.toUpperCase() || '?' : '?';

export const isUrl = (s) => /^https?:\/\/\S+$/i.test((s || '').trim());
export function shortUrl(s) {
  try {
    const u = new URL(s);
    return (u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/$/, '')) || s;
  } catch { return s; }
}
// "example.com/page" typed without a scheme still makes a working link.
export const normalizeUrl = (s) => {
  const t = (s || '').trim();
  if (!t || /^https?:\/\//i.test(t)) return t;
  return /^[\w-]+(\.[\w-]+)+/.test(t) ? `https://${t}` : t;
};

// Everything the list needs for one team: posts in the team's order,
// each with its reviewer ids and comment count.
export async function fetchReviewPosts(teamId) {
  if (!teamId) return [];
  const [{ data: posts, error }, { data: reviewers }, { data: comments }] = await Promise.all([
    // The team's shared order (set by owners/admins); unplaced posts first.
    supabase.from('review_posts').select(POST_SELECT).eq('team_id', teamId)
      .order('position', { ascending: true, nullsFirst: true })
      .order('updated_at', { ascending: false }),
    supabase.from('review_reviewers').select('post_id, user_id').eq('team_id', teamId),
    supabase.from('review_comments').select('post_id').eq('team_id', teamId),
  ]);
  if (error) throw error;
  const byPost = {};
  (reviewers || []).forEach(r => { (byPost[r.post_id] = byPost[r.post_id] || []).push(r.user_id); });
  const counts = {};
  (comments || []).forEach(c => { counts[c.post_id] = (counts[c.post_id] || 0) + 1; });
  return (posts || []).map(p => ({ ...p, reviewers: byPost[p.id] || [], commentCount: counts[p.id] || 0 }));
}

// One post's history and comments, oldest first.
export async function fetchReviewThread(postId) {
  const [{ data: events }, { data: comments }] = await Promise.all([
    supabase.from('review_events').select('*').eq('post_id', postId).order('created_at'),
    supabase.from('review_comments').select('*').eq('post_id', postId).order('created_at'),
  ]);
  return { events: events || [], comments: comments || [] };
}

export const isWaitingOn = (post, uid) =>
  !!uid && post.status === 'pending' && post.reviewers.includes(uid);

// ── Mutations ──────────────────────────────────────────────
async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  notifyReviewsChanged();
  return data;
}

// p_files only goes over the wire when there are files, so posting still
// works against a database that hasn't had the Go Live merge SQL yet.
// The post lands in the team's first project (a database trigger); posting
// from inside another project moves it there straight after.
export async function createReview({ teamId, projectId, taskId, title, url, description, screenshots, reviewers, files }) {
  const id = await rpc('review_create', {
    p_team_id: teamId, p_title: title, p_url: normalizeUrl(url), p_description: description,
    p_screenshots: screenshots, p_reviewers: reviewers,
    ...(files && files.trim() ? { p_files: files.trim() } : {}),
  });
  const link = {
    ...(projectId && projectId !== 'all' ? { project_id: projectId } : {}),
    ...(taskId ? { task_id: taskId } : {}),
  };
  if (Object.keys(link).length) {
    const { error } = await supabase.from('review_posts').update(link).eq('id', id);
    if (error) console.warn('Could not link the post to its project/task:', error.message);
    notifyReviewsChanged();
  }
  return id;
}
export const decideReview = (postId, verdict, note) =>
  rpc('review_decide', { p_post_id: postId, p_verdict: verdict, p_note: note || '' });
export const reopenReview = (postId) => rpc('review_reopen', { p_post_id: postId });
// Ready for live → live (it leaves the active lists for everyone), and back.
export const markReviewLive = (postId) => rpc('review_mark_live', { p_post_id: postId });
export const unmarkReviewLive = (postId) => rpc('review_unmark_live', { p_post_id: postId });
export const resubmitReview = (postId, note) => rpc('review_resubmit', { p_post_id: postId, p_note: note || '' });
// Owners/admins only (checked server-side). `ids` is the full list, top first.
export const reorderReviews = (teamId, ids) =>
  rpc('review_reorder', { p_team_id: teamId, p_ids: ids });
export const setReviewers = (postId, reviewers) =>
  rpc('review_set_reviewers', { p_post_id: postId, p_reviewers: reviewers });

export async function updateReview(postId, patch) {
  const { error } = await supabase.from('review_posts').update({
    ...patch, ...(patch.url != null ? { url: normalizeUrl(patch.url) } : {}),
  }).eq('id', postId);
  if (error) throw new Error(error.message);
  notifyReviewsChanged();
}

// Old-style posts (made on this page, before reviews came from tasks) have
// no task. This makes one from the post — title, page link, description,
// screenshots, project, its author — and links the post to it, so it reads
// like any other task review. The post keeps its status, history and
// comments; its description moves to the task. The task is dated from the
// post, so it doesn't turn up as new activity. Author or admin only.
const escapeHtml = (t) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const textToHtml = (t) => (t || '').trim().split(/\n{2,}/).filter(Boolean)
  .map(par => `<p>${escapeHtml(par).replace(/\n/g, '<br>')}</p>`).join('');

export async function turnReviewIntoTask(post) {
  if (post.task_id) return post.task_id;
  const shots = (post.screenshots || []).filter(Boolean);
  const live = post.status === 'live';
  const author = post.author;
  const { data: task, error } = await supabase.from('tasks').insert({
    team_id: post.team_id,
    ...(post.project_id ? { project_id: post.project_id } : {}),
    title: post.title,
    page: post.url || '',
    feedback: textToHtml(post.description),
    noticed_by: author ? `${author.first_name || ''} ${author.last_name || ''}`.trim() : '',
    status: live ? 'completed' : 'in_progress',
    ...(live ? { date_completed: post.went_live_at || post.updated_at } : {}),
    created_by: post.created_by,
    assignee_ids: post.created_by ? [post.created_by] : [],
    assignee_id: post.created_by || null,
    attachments: shots.map((url, i) => ({ url, name: decodeURIComponent(url.split('/').pop().split('?')[0]) || `screenshot-${i + 1}.png`, kind: 'image' })),
    png_url: shots[0] || null,
    date_received: post.created_at,
    created_at: post.created_at,
    updated_at: post.created_at,
  }).select('id').single();
  if (error) throw new Error(error.message);
  const { error: linkErr } = await supabase.from('review_posts')
    .update({ task_id: task.id, description: '' }).eq('id', post.id);
  if (linkErr) {
    // Don't leave a stray task behind.
    await supabase.from('tasks').delete().eq('id', task.id);
    throw new Error(linkErr.message);
  }
  notifyReviewsChanged();
  return task.id;
}

export async function deleteReview(postId) {
  const { error } = await supabase.from('review_posts').delete().eq('id', postId);
  if (error) throw new Error(error.message);
  notifyReviewsChanged();
}

export async function addReviewComment({ postId, teamId, userId, content }) {
  const { error } = await supabase.from('review_comments')
    .insert({ post_id: postId, team_id: teamId, user_id: userId, content: content.trim() });
  if (error) throw new Error(error.message);
  notifyReviewsChanged();
}

export async function deleteReviewComment(id) {
  const { error } = await supabase.from('review_comments').delete().eq('id', id);
  if (error) throw new Error(error.message);
  notifyReviewsChanged();
}

export async function uploadReviewScreenshot(teamId, file) {
  const ext = (file.name?.split('.').pop() || file.type.split('/')[1] || 'png').toLowerCase();
  const path = `reviews/${teamId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from('task-images').upload(path, file, { contentType: file.type });
  if (error) throw new Error(error.message);
  return supabase.storage.from('task-images').getPublicUrl(path).data.publicUrl;
}

// ── Team default reviewers ─────────────────────────────────
export async function fetchDefaultReviewers(teamId) {
  if (!teamId) return [];
  const { data } = await supabase.from('review_settings').select('default_reviewers').eq('team_id', teamId).maybeSingle();
  return data?.default_reviewers || [];
}

export async function saveDefaultReviewers(teamId, ids) {
  const { error } = await supabase.from('review_settings')
    .upsert({ team_id: teamId, default_reviewers: ids, updated_at: new Date().toISOString() }, { onConflict: 'team_id' });
  if (error) throw new Error(error.message);
}

// ── Live data hook ─────────────────────────────────────────
// Posts for the active team, kept current by realtime plus this tab's own
// change events (burst-coalesced, latest-only — see useRefresh).
export const reviewsKey = (teamId) => teamId && `reviews:${teamId}`;
export function useReviewPosts(teamId) {
  const [posts, setPosts] = useState(() => peek(reviewsKey(teamId)) || []);
  const [loading, setLoading] = useState(() => !peek(reviewsKey(teamId)));
  const [error, setError] = useState('');

  const { run, refresh } = useRefresh(async (isStale) => {
    if (!teamId) { setPosts([]); setLoading(false); return; }
    try {
      const list = await fetchInto(reviewsKey(teamId), () => fetchReviewPosts(teamId));
      if (isStale()) return;
      setPosts(list);
      setError('');
    } catch (e) {
      if (isStale()) return;
      setError(e.message || 'Could not load reviews.');
    }
    setLoading(false);
  });

  useEffect(() => {
    const had = peek(reviewsKey(teamId));
    if (had) { setPosts(had); setLoading(false); } else setLoading(true);
    run();
    if (!teamId) return undefined;
    const filter = `team_id=eq.${teamId}`;
    const channel = supabase
      .channel(`reviews-${teamId}-${Math.random().toString(36).slice(2, 7)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'review_posts', filter }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'review_reviewers', filter }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'review_comments', filter }, refresh)
      .subscribe();
    window.addEventListener(REVIEWS_CHANGED, refresh);
    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener(REVIEWS_CHANGED, refresh);
    };
  }, [teamId, run, refresh]);

  return { posts, loading, error, refresh };
}

// How many open posts are waiting on this user's verdict — the sidebar badge.
// A count query rather than the whole list, since the shell is always mounted.
// Pass projectId to count only that project's posts.
export function useWaitingOnMeCount(teamId, uid, projectId) {
  const [count, setCount] = useState(0);
  const { run, refresh } = useRefresh(async (isStale) => {
    if (!teamId || !uid) { setCount(0); return; }
    let q = supabase
      .from('review_reviewers')
      .select('post_id, review_posts!inner(status, project_id)', { count: 'exact', head: true })
      .eq('team_id', teamId).eq('user_id', uid).eq('review_posts.status', 'pending');
    if (projectId && projectId !== 'all') q = q.eq('review_posts.project_id', projectId);
    const { count: n } = await q;
    if (isStale()) return;
    setCount(n || 0);
  });

  useEffect(() => {
    run();
    if (!teamId || !uid) return undefined;
    const filter = `team_id=eq.${teamId}`;
    const channel = supabase
      .channel(`review-badge-${teamId}-${Math.random().toString(36).slice(2, 7)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'review_posts', filter }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'review_reviewers', filter }, refresh)
      .subscribe();
    window.addEventListener(REVIEWS_CHANGED, refresh);
    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener(REVIEWS_CHANGED, refresh);
    };
  }, [teamId, uid, run, refresh]);

  return count;
}
