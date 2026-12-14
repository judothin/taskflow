import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from './AuthContext';
import { useTeam } from './TeamContext';
import { fetchUserPrefs, saveUserPrefs, saveUserPrefsDebounced } from '../lib/userPrefs';
import { desktopApp, desktopNotify, inDesktopApp } from '../lib/desktop';
import { taskTitle } from '../lib/taskText';

// ── Notification types ──────────────────────────────────────
// `icon` names an Icon from src/ui; `tone` is a status dot (.dot-<tone>).
// `group` sorts them in settings and the inbox filters; `hint` explains each.
export const NOTIF_TYPES = {
  task_assigned:   { label: 'Assigned to you',  icon: 'user',     tone: 'in_progress', group: 'you',    hint: 'Tasks and subtasks someone puts you on' },
  task_comment:    { label: 'Comments',         icon: 'message',  tone: 'in_progress', group: 'you',    hint: 'Comments on tasks you made, are on, or commented on — and @mentions' },
  task_due:        { label: 'Due dates',        icon: 'calendar', tone: 'on_hold',     group: 'you',    hint: 'The day before your open tasks are due, and when they slip' },
  review_request:  { label: 'Review request',   icon: 'eye',      tone: 'open',        group: 'review', hint: 'Posts sent for review or resubmitted' },
  review_decision: { label: 'Review decision',  icon: 'check',    tone: 'completed',   group: 'review', hint: 'Approved, needs work, or marked live' },
  review_comment:  { label: 'Review comment',   icon: 'message',  tone: 'in_progress', group: 'review', hint: 'New comments on review posts' },
  task_created:    { label: 'Task created',     icon: 'plus',     tone: 'open',        group: 'team',   hint: 'New tasks on your team' },
  task_completed:  { label: 'Task completed',   icon: 'done',     tone: 'completed',   group: 'team',   hint: 'Tasks your team finishes' },
  submission:      { label: 'Guest submission', icon: 'inbox',    tone: 'on_hold',     group: 'team',   hint: 'Requests that come in through the guest portal' },
};
export const NOTIF_GROUPS = [
  { id: 'you', label: 'Your work' },
  { id: 'review', label: 'Ready for review' },
  { id: 'team', label: 'Team activity' },
];

// When a due-date reminder goes off: 9am the day before.
const dueAt = (due) => {
  const [y, m, d] = String(due).slice(0, 10).split('-').map(Number);
  if (!y) return null;
  return new Date(y, m - 1, d - 1, 9).getTime();
};

const REVIEW_TYPES = new Set(['review_request', 'review_decision', 'review_comment']);
const REVIEW_EVENT_TYPE = {
  submitted: 'review_request', resubmitted: 'review_request',
  approved: 'review_decision', needs_work: 'review_decision', went_live: 'review_decision',
};
const REVIEW_EVENT_SUBTITLE = {
  submitted: () => 'Ready for review',
  resubmitted: (e) => `Resubmitted for review · round ${e.round}`,
  approved: () => 'Reviewed — ready for live',
  needs_work: () => 'Reviewed — needs work',
  went_live: () => 'Marked live',
};

const DEFAULT_SETTINGS = {
  types: {
    task_assigned: true, task_due: true, task_comment: true,
    task_completed: true, task_created: true, submission: true,
    review_request: true, review_decision: true, review_comment: true,
  },
  desktop: false,            // browser alerts for new notifications while TaskFlow is in the background
  desktopApp: true,          // native alerts in the desktop app (desktop/), while its window isn't in front
  completedScope: 'all',     // 'all' | 'selected'
  completedPeople: [],       // names matched against tasks.completed_by when scope === 'selected'
  includeSelf: false,        // notify me about things *I* do — off by default (people rarely want to be pinged for their own actions)
  reviewScope: 'involved',   // 'involved' (posts I wrote or review) | 'all' — Ready for Review notifications
};

const WINDOW_DAYS = 30;
const MAX_ITEMS = 120;
// The feed re-reads itself at most this often (realtime keeps it live between).
const SAFETY_REFRESH_MS = 5 * 60 * 1000;

const NotificationContext = createContext({});
export const useNotifications = () => useContext(NotificationContext);

// The last feed per team, so the bell and the inbox open full rather than
// filling in once the backfill lands.
const itemsKey = (uid, team) => `tf-notif-items:${uid}:${team}`;
function loadItems(uid, team) {
  if (!uid || !team) return [];
  try { const v = JSON.parse(localStorage.getItem(itemsKey(uid, team))); return Array.isArray(v) ? v : []; } catch { return []; }
}

const settingsKey = (uid) => `tf-notif-settings-${uid || 'anon'}`;
const readsKey    = (uid) => `tf-notif-reads-${uid || 'anon'}`;

function normalizeSettings(parsed) {
  return {
    ...DEFAULT_SETTINGS,
    ...(parsed || {}),
    types: { ...DEFAULT_SETTINGS.types, ...(parsed?.types || {}) },
    completedPeople: Array.isArray(parsed?.completedPeople) ? parsed.completedPeople : [],
  };
}

function loadSettings(uid) {
  try {
    const raw = localStorage.getItem(settingsKey(uid));
    if (!raw) return DEFAULT_SETTINGS;
    return normalizeSettings(JSON.parse(raw));
  } catch { return DEFAULT_SETTINGS; }
}

function loadReads(uid) {
  try {
    const raw = localStorage.getItem(readsKey(uid));
    return new Set(raw ? JSON.parse(raw) : []);
  } catch { return new Set(); }
}

export function NotificationProvider({ children }) {
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  const uid = user?.id;
  // The signed-in user's display name, used to recognise notifications about
  // their own activity (completions store a name string, not an id).
  const myName = `${profile?.first_name || ''} ${profile?.last_name || ''}`.trim().toLowerCase();

  const [items, setItems]       = useState(() => loadItems(uid, activeTeamId)); // raw notifications (unfiltered)
  const [settings, setSettings] = useState(() => loadSettings(uid));
  const [reads, setReads]       = useState(() => loadReads(uid));
  const [people, setPeople]     = useState([]);     // full names for the per-person filter

  // Lookup maps for enriching realtime events that arrive without joins.
  const profilesRef = useRef({});   // id -> "First Last"
  const profileMetaRef = useRef({}); // lowercased "first last" -> { avatar_url, color }
  const seenRef     = useRef(new Set());
  // Ready for Review: post id -> { title, created_by }, and the posts I review.
  const reviewPostsRef = useRef({});
  const myReviewsRef   = useRef(new Set());
  const uidRef = useRef(uid);
  uidRef.current = uid;

  // Reload per-user persisted state when the signed-in user changes, then
  // reconcile settings with the server so they're identical across devices.
  useEffect(() => {
    setSettings(loadSettings(uid));
    setReads(loadReads(uid));
    if (!uid) return;
    let cancelled = false;
    (async () => {
      const prefs = await fetchUserPrefs(uid);
      if (cancelled) return;
      if (prefs && prefs.notif_settings) {
        const remote = normalizeSettings(prefs.notif_settings);
        setSettings(remote);
        try { localStorage.setItem(settingsKey(uid), JSON.stringify(remote)); } catch {}
      } else {
        saveUserPrefs(uid, { notif_settings: loadSettings(uid) });
      }

      // Reconcile read-state: union of what this device knows and what the
      // server has, so viewing a notification on one device carries over.
      const remoteReads = Array.isArray(prefs?.notif_reads) ? prefs.notif_reads : null;
      if (remoteReads) {
        setReads(prev => {
          const union = new Set([...prev, ...remoteReads]);
          const arr = [...union].slice(-1000);
          try { localStorage.setItem(readsKey(uid), JSON.stringify(arr)); } catch {}
          if (union.size !== remoteReads.length) saveUserPrefs(uid, { notif_reads: arr });
          return union;
        });
      } else {
        // No server read-state yet — seed it from this device.
        const local = [...loadReads(uid)].slice(-1000);
        if (local.length) saveUserPrefs(uid, { notif_reads: local });
      }
    })();
    return () => { cancelled = true; };
  }, [uid]);

  const addItems = useCallback((incoming) => {
    setItems(prev => {
      const map = new Map(prev.map(n => [n.id, n]));
      incoming.forEach(n => { if (n) map.set(n.id, n); });
      return [...map.values()]
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .slice(0, MAX_ITEMS);
    });
  }, []);

  const buildTaskNotifs = useCallback((task) => {
    const out = [];
    if (!task) return out;
    const title = taskTitle(task);
    // Brought over from Asana: it was already made and assigned there, so
    // no New task / Assigned to you notices (due dates still remind).
    const imported = task.source === 'asana';
    if (task.created_at && !imported) {
      out.push({
        id: `tk-${task.id}`, type: 'task_created', createdAt: task.created_at,
        title, subtitle: `New task · ${task.roi || 'medium'} ROI`,
        from: profilesRef.current[task.created_by] || task.noticed_by || null,
        data: { kind: 'task', task },
      });
    }
    if (task.status === 'completed' && task.date_completed && !imported) {
      out.push({
        id: `tc-${task.id}`, type: 'task_completed', createdAt: task.date_completed,
        title, subtitle: 'Task completed',
        from: task.completed_by || null,
        data: { kind: 'task', task },
      });
    }
    const me = uidRef.current;
    if (me) {
      const by = profilesRef.current[task.created_by] || task.noticed_by || null;
      // When you were put on it isn't stored: a task made with you on it
      // dates from its creation, otherwise from its last change.
      const when = task.updated_at && task.updated_at > (task.created_at || '') ? task.updated_at : task.created_at;
      const onIt = (task.assignee_ids || []).includes(me) || task.assignee_id === me;
      if (onIt && task.created_by !== me && !imported) {
        out.push({
          id: `ta-${task.id}`, type: 'task_assigned', createdAt: task.created_at || when,
          title, subtitle: 'Assigned to you',
          from: by,
          data: { kind: 'task', task },
        });
      }
      (Array.isArray(task.subtasks) ? task.subtasks : []).forEach(sub => {
        const ids = sub.assignee_ids || (sub.assignee_id ? [sub.assignee_id] : []);
        if (imported || !ids.includes(me) || sub.done || task.status === 'completed') return;
        // `assigned` says who put you on it. Older subtasks lack it: on
        // your own task that was you, otherwise it's unknown.
        const stamp = sub.assigned?.[me];
        if (stamp ? stamp.by === me : task.created_by === me) return;
        out.push({
          id: `ts-${task.id}-${sub.id}`, type: 'task_assigned', createdAt: stamp?.at || when || new Date().toISOString(),
          title: sub.text || 'A subtask', subtitle: `Subtask on ${title}`,
          from: stamp ? (profilesRef.current[stamp.by] || null) : null,
          data: { kind: 'task', task, subtask: sub },
        });
      });
      const at = onIt && task.due_date && task.status !== 'completed' ? dueAt(task.due_date) : null;
      if (at && at <= Date.now()) {
        out.push({
          id: `td-${task.id}-${String(task.due_date).slice(0, 10)}`, type: 'task_due', createdAt: new Date(at).toISOString(),
          title, subtitle: 'Due soon',
          from: null,
          data: { kind: 'task', task, due: String(task.due_date).slice(0, 10) },
        });
      }
    }
    return out;
  }, []);

  const buildReviewEventNotif = useCallback((e) => {
    const type = REVIEW_EVENT_TYPE[e.kind];
    if (!type) return null; // 'reopened' (an undo) isn't worth a ping
    const post = reviewPostsRef.current[e.post_id];
    return {
      id: `rv-${e.id}`, type, createdAt: e.created_at || new Date().toISOString(),
      title: post?.title || 'A review post',
      subtitle: REVIEW_EVENT_SUBTITLE[e.kind](e),
      from: profilesRef.current[e.actor] || 'Someone',
      data: { kind: 'review', postId: e.post_id, postTitle: post?.title, event: e, actorId: e.actor },
    };
  }, []);

  // Task comments reach the people on the task: whoever made it, its
  // assignees, anyone who has commented on it, and anyone @mentioned.
  const commentersRef = useRef({}); // task id → Set of user ids who commented
  const buildTaskCommentNotif = useCallback((c, task) => {
    if (!c || !task) return null;
    const seen = commentersRef.current[c.task_id] || new Set();
    const mentioned = (c.mentions || []).includes(uid);
    const involved = mentioned || task.created_by === uid || (task.assignee_ids || []).includes(uid) || seen.has(uid);
    commentersRef.current[c.task_id] = new Set([...seen, c.user_id]);
    // Brought over from Asana: old news, nobody's told.
    if (!involved || c.source === 'asana') return null;
    const text = String(c.body || '').replace(/<@([0-9a-f-]{36})>/g, (_, id) => `@${profilesRef.current[id] || 'someone'}`);
    return {
      id: `cm-${c.id}`, type: 'task_comment', createdAt: c.created_at || new Date().toISOString(),
      title: taskTitle(task),
      subtitle: mentioned ? 'Mentioned you' : 'New comment',
      from: profilesRef.current[c.user_id] || 'Someone',
      data: { kind: 'task', task, comment: c, commentText: text || ((c.attachments || []).length ? '📎 Attachment' : ''), mentioned, actorId: c.user_id },
    };
  }, [uid]);

  const buildReviewCommentNotif = useCallback((c) => {
    const post = reviewPostsRef.current[c.post_id];
    return {
      id: `rc-${c.id}`, type: 'review_comment', createdAt: c.created_at || new Date().toISOString(),
      title: post?.title || 'A review post',
      subtitle: 'New comment',
      from: profilesRef.current[c.user_id] || 'Someone',
      data: { kind: 'review', postId: c.post_id, postTitle: post?.title, comment: c, actorId: c.user_id },
    };
  }, []);

  // ── Initial backfill ─────────────────────────────────────
  const lastBackfill = useRef(0);
  const backfill = useCallback(async () => {
    if (!activeTeamId) return;
    lastBackfill.current = Date.now();
    const since = new Date(Date.now() - WINDOW_DAYS * 864e5).toISOString();

    const results = await Promise.allSettled([
      supabase.from('profiles').select('id, first_name, last_name, avatar_url, color'),
      supabase.from('tasks').select('*').eq('team_id', activeTeamId).order('created_at', { ascending: false }).limit(80),
      supabase.from('submissions').select('*').eq('team_id', activeTeamId).gte('created_at', since)
        .order('created_at', { ascending: false }).limit(30),
      Promise.resolve({ data: [] }), // was file_entries (Files page removed); kept so the indexes below line up
      // Ready for Review (tables from supabase-review-migration.sql — if
      // they're missing these just come back empty).
      supabase.from('review_posts').select('id, title, created_by').eq('team_id', activeTeamId),
      supabase.from('review_reviewers').select('post_id').eq('team_id', activeTeamId).eq('user_id', uid),
      supabase.from('review_events').select('*').eq('team_id', activeTeamId).gte('created_at', since)
        .order('created_at', { ascending: false }).limit(60),
      supabase.from('review_comments').select('id, post_id, user_id, content, created_at').eq('team_id', activeTeamId)
        .gte('created_at', since).order('created_at', { ascending: false }).limit(60),
      // Everything I'm on, however old, for assignments and due dates.
      uid ? supabase.from('tasks').select('*').eq('team_id', activeTeamId).contains('assignee_ids', [uid])
        .order('updated_at', { ascending: false }).limit(60) : Promise.resolve({ data: [] }),
      // Task comments (supabase-task-comments-migration.sql), oldest first so
      // "has commented before" builds up in order.
      supabase.from('task_comments').select('*').eq('team_id', activeTeamId)
        .gte('created_at', since).order('created_at', { ascending: true }).limit(200),
    ]);
    const val = (i) => (results[i].status === 'fulfilled' ? results[i].value.data : null) || [];

    const profs = val(0);
    profs.forEach(p => {
      const full = `${p.first_name || ''} ${p.last_name || ''}`.trim();
      profilesRef.current[p.id] = full;
      if (full) profileMetaRef.current[full.toLowerCase()] = { avatar_url: p.avatar_url || null, color: p.color || '#6366f1' };
    });
    setPeople(profs.map(p => `${p.first_name || ''} ${p.last_name || ''}`.trim()).filter(Boolean).sort());

    const out = [];
    val(1).forEach(t => out.push(...buildTaskNotifs(t)));
    val(8).forEach(t => out.push(...buildTaskNotifs(t)));
    val(2).forEach(s => out.push({
      id: `sb-${s.id}`, type: 'submission', createdAt: s.created_at,
      title: s.page || 'Guest submission',
      subtitle: 'Guest submission',
      from: s.noticed_by || 'a guest',
      data: { kind: 'submission', submission: s },
    }));


    const posts = {};
    val(4).forEach(p => { posts[p.id] = p; });
    reviewPostsRef.current = posts;
    myReviewsRef.current = new Set(val(5).map(r => r.post_id));
    val(6).forEach(e => { const n = buildReviewEventNotif(e); if (n) out.push(n); });
    val(7).forEach(c => out.push(buildReviewCommentNotif(c)));
    // Each comment's task, downloaded once: most are already in the lists
    // above, so only fetch the rest.
    const comments = val(9);
    const tasksById = {};
    [...val(1), ...val(8)].forEach(t => { tasksById[t.id] = t; });
    const missing = [...new Set(comments.map(c => c.task_id))].filter(id => id && !tasksById[id]);
    if (missing.length) {
      const { data: more } = await supabase.from('tasks').select('*').in('id', missing);
      (more || []).forEach(t => { tasksById[t.id] = t; });
    }
    commentersRef.current = {};
    comments.forEach(c => { const n = buildTaskCommentNotif(c, tasksById[c.task_id] || null); if (n) out.push(n); });

    out.forEach(n => seenRef.current.add(n.id));
    addItems(out);
  }, [activeTeamId, uid, addItems, buildTaskNotifs, buildReviewEventNotif, buildReviewCommentNotif, buildTaskCommentNotif]);

  // A realtime review event can be about a post this feed hasn't seen yet
  // (created moments ago). Look it up, and whether I review it, before
  // building the notification so it has a title and the right scope.
  const ensureReviewPost = useCallback(async (postId) => {
    if (reviewPostsRef.current[postId]) return;
    const [{ data: post }, { data: mine }] = await Promise.all([
      supabase.from('review_posts').select('id, title, created_by').eq('id', postId).maybeSingle(),
      supabase.from('review_reviewers').select('post_id').eq('post_id', postId).eq('user_id', uid),
    ]);
    if (post) reviewPostsRef.current = { ...reviewPostsRef.current, [postId]: post };
    if (mine?.length) myReviewsRef.current = new Set([...myReviewsRef.current, postId]);
  }, [uid]);

  useEffect(() => {
    if (!uid || !activeTeamId) { setItems([]); return; }
    setItems(loadItems(uid, activeTeamId)); // the last feed we saw for this team, until the backfill lands
    seenRef.current = new Set();
    backfill();

    const teamFilter = `team_id=eq.${activeTeamId}`;
    const channel = supabase
      .channel(`notif-feed-${activeTeamId}-${Math.random().toString(36).slice(2, 7)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tasks', filter: teamFilter },
        (p) => addItems(buildTaskNotifs(p.new)))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tasks', filter: teamFilter },
        (p) => addItems(buildTaskNotifs(p.new)))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'submissions', filter: teamFilter },
        (p) => {
          const s = p.new;
          addItems([{
            id: `sb-${s.id}`, type: 'submission', createdAt: s.created_at || new Date().toISOString(),
            title: s.page || 'Guest submission', subtitle: 'Guest submission',
            from: s.noticed_by || 'a guest',
            data: { kind: 'submission', submission: s },
          }]);
        })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'review_events', filter: teamFilter },
        async (p) => {
          await ensureReviewPost(p.new.post_id);
          const n = buildReviewEventNotif(p.new);
          if (n) addItems([n]);
        })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'review_comments', filter: teamFilter },
        async (p) => {
          await ensureReviewPost(p.new.post_id);
          addItems([buildReviewCommentNotif(p.new)]);
        })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'task_comments', filter: teamFilter },
        async (p) => {
          const { data: task } = await supabase.from('tasks').select('*').eq('id', p.new.task_id).maybeSingle();
          const n = buildTaskCommentNotif(p.new, task);
          if (n) addItems([n]);
        })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'review_reviewers', filter: teamFilter },
        (p) => { if (p.new.user_id === uid) myReviewsRef.current = new Set([...myReviewsRef.current, p.new.post_id]); })
      .subscribe();

    // Realtime (above) keeps the feed live. As a safety net, re-read it when
    // you come back to the app or change something, but at most once every
    // few minutes. This used to also poll every 30 seconds in every open tab,
    // which ran ten queries each time and used most of the Supabase quota.
    const soft = () => { if (Date.now() - lastBackfill.current > SAFETY_REFRESH_MS) backfill(); };
    const onVisible = () => { if (document.visibilityState === 'visible') soft(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', soft);
    window.addEventListener('tasks-changed', soft);
    window.addEventListener('queue-changed', soft);
    window.addEventListener('reviews-changed', soft);

    return () => {
      supabase.removeChannel(channel);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', soft);
      window.removeEventListener('tasks-changed', soft);
      window.removeEventListener('queue-changed', soft);
      window.removeEventListener('reviews-changed', soft);
    };
  }, [uid, activeTeamId, backfill, addItems, buildTaskNotifs, buildReviewEventNotif, buildReviewCommentNotif, buildTaskCommentNotif, ensureReviewPost]);

  useEffect(() => {
    if (!uid || !activeTeamId || !items.length) return undefined;
    const t = setTimeout(() => {
      try { localStorage.setItem(itemsKey(uid, activeTeamId), JSON.stringify(items.slice(0, 80))); } catch { /* full: skip */ }
    }, 800);
    return () => clearTimeout(t);
  }, [items, uid, activeTeamId]);

  // ── Settings ─────────────────────────────────────────────
  const updateSettings = useCallback((next) => {
    setSettings(prev => {
      const merged = typeof next === 'function' ? next(prev) : { ...prev, ...next };
      try { localStorage.setItem(settingsKey(uid), JSON.stringify(merged)); } catch {}
      saveUserPrefs(uid, { notif_settings: merged }); // sync across devices
      return merged;
    });
  }, [uid]);

  // ── Read state (synced across devices) ───────────────────
  const persistReads = useCallback((set) => {
    const arr = [...set].slice(-1000); // cap growth; ids are stable & de-duped
    try { localStorage.setItem(readsKey(uid), JSON.stringify(arr)); } catch {}
    saveUserPrefsDebounced(uid, { notif_reads: arr });
  }, [uid]);

  const markRead = useCallback((id) => {
    setReads(prev => {
      if (prev.has(id)) return prev;
      const next = new Set(prev); next.add(id); persistReads(next); return next;
    });
  }, [persistReads]);

  // Resolve a notification's `from` name to that teammate's profile picture +
  // color, so the feed can show their pfp. Returns null for names with no
  // matching profile (e.g. guest submitters) — the UI falls back to an initial.
  const senderMeta = useCallback((name) => {
    if (!name) return null;
    const key = name.trim().toLowerCase();
    return profileMetaRef.current[key]
      || profileMetaRef.current[key.split(',')[0].trim()]  // completed_by can list several names
      || null;
  }, []);

  // Is this notification about something the signed-in user did themselves?
  // task_created / review items carry the actor's id; task_completed stores a
  // (possibly comma-separated) list of names. Guest submissions and file
  // adds aren't attributable to a signed-in teammate, so they're never "self".
  const isSelf = useCallback((n) => {
    const d = n.data || {};
    if (n.type === 'task_created') return !!uid && d.task?.created_by === uid;
    // Assignments name whoever made the task; if that's you, you did it.
    if (n.type === 'task_assigned') return (!!uid && d.task?.created_by === uid) || (!!myName && (n.from || '').trim().toLowerCase() === myName);
    if (REVIEW_TYPES.has(n.type) || n.type === 'task_comment') return !!uid && d.actorId === uid;
    if (n.type === 'task_completed') {
      if (!myName) return false;
      return (d.task?.completed_by || '')
        .split(',').map(s => s.trim().toLowerCase()).includes(myName);
    }
    return false;
  }, [uid, myName]);

  // ── Settings-aware filtering ─────────────────────────────
  const passesSettings = useCallback((n) => {
    if (!settings.types[n.type]) return false;
    if (!settings.includeSelf && isSelf(n)) return false;
    // Ready for Review: by default only posts I wrote or am a reviewer on.
    if (REVIEW_TYPES.has(n.type) && settings.reviewScope !== 'all') {
      const postId = n.data?.postId;
      const post = reviewPostsRef.current[postId];
      return (!!post && post.created_by === uid) || myReviewsRef.current.has(postId);
    }
    if (n.type === 'task_completed' && settings.completedScope === 'selected') {
      const by = (n.data?.task?.completed_by || '').toLowerCase();
      if (!settings.completedPeople.length) return false;
      return settings.completedPeople.some(name => by.includes(name.toLowerCase()));
    }
    return true;
  }, [settings, isSelf, uid]);

  // Read and archived state live in one synced list: an archived id is
  // stored as "a:<id>" next to its plain (read) id.
  const all = items
    .filter(n => n.type !== 'task_due' || n.data?.task?.status !== 'completed')
    .filter(passesSettings)
    .map(n => ({ ...n, read: reads.has(n.id), archived: reads.has(`a:${n.id}`) }));
  const visible = all.filter(n => !n.archived);

  const changeReads = useCallback((fn) => {
    setReads(prev => {
      const next = new Set(prev);
      fn(next);
      persistReads(next);
      return next;
    });
  }, [persistReads]);

  const markAllRead = useCallback(() => {
    changeReads(next => visible.forEach(n => next.add(n.id)));
  }, [visible, changeReads]);
  const markUnread = useCallback((id) => changeReads(next => next.delete(id)), [changeReads]);
  const archive = useCallback((ids) => changeReads(next => [].concat(ids).forEach(id => { next.add(id); next.add(`a:${id}`); })), [changeReads]);
  const unarchive = useCallback((ids) => changeReads(next => [].concat(ids).forEach(id => next.delete(`a:${id}`))), [changeReads]);

  const unreadCount = visible.filter(n => !n.read).length;

  // Desktop alerts: new, unread notifications that arrive while the tab is
  // in the background. The first batch for a team only sets the baseline.
  const knownRef = useRef(null);
  useEffect(() => { knownRef.current = null; }, [activeTeamId, uid]);
  useEffect(() => {
    if (!items.length) return;
    if (!knownRef.current) { knownRef.current = new Set(visible.map(n => n.id)); return; }
    const fresh = visible.filter(n => !knownRef.current.has(n.id));
    fresh.forEach(n => knownRef.current.add(n.id));
    // The desktop app: native alerts whenever its window isn't the one you're in.
    if (inDesktopApp()) {
      if (settings.desktopApp === false) return;
      fresh.filter(n => !n.read && Date.now() - new Date(n.createdAt).getTime() < 10 * 60000).slice(0, 3).forEach(n => {
        const d = n.data || {};
        const path = d.kind === 'task' && d.task?.id ? `/tasks/${d.task.id}`
          : d.kind === 'review' && d.postId ? `/review?post=${d.postId}` : '/inbox';
        desktopNotify({ title: n.from ? `${n.from} · ${NOTIF_TYPES[n.type]?.label || ''}` : NOTIF_TYPES[n.type]?.label || 'TaskFlow', body: n.title, path });
      });
      return;
    }
    if (!settings.desktop || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (document.visibilityState === 'visible') return;
    fresh.filter(n => !n.read && Date.now() - new Date(n.createdAt).getTime() < 10 * 60000).slice(0, 3).forEach(n => {
      try {
        const alert = new Notification(n.from ? `${n.from} · ${NOTIF_TYPES[n.type]?.label || ''}` : NOTIF_TYPES[n.type]?.label || 'TaskFlow', {
          body: n.title, tag: n.id, icon: '/favicon.ico',
        });
        alert.onclick = () => { window.focus(); window.location.assign('/inbox'); };
      } catch { /* some browsers only allow alerts from a service worker */ }
    });
  }, [items, visible, settings.desktop, settings.desktopApp]);

  // The desktop app's taskbar / dock count.
  useEffect(() => { desktopApp()?.setBadge(unreadCount); }, [unreadCount]);

  return (
    <NotificationContext.Provider value={{
      notifications: visible,
      allNotifications: all,
      unreadCount,
      markUnread,
      archive,
      unarchive,
      settings,
      updateSettings,
      people,
      senderMeta,
      markRead,
      markAllRead,
    }}>
      {children}
    </NotificationContext.Provider>
  );
}
