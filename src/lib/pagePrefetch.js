import { supabase } from './supabase';
import { fetchInto, keep } from './instant';
import { fetchTeamMembers } from './teams';
import { fetchReviewPosts, reviewsKey } from './reviews';
import { fetchMyFocus } from './focus';
import { fetchSubtaskPresets } from './subtaskPresets';
import { contextKey, fetchContextEntries } from '../pages/Context';
import { submissionsKey, fetchSubmissions } from '../pages/Submissions';
import { activityKey, fetchActivity } from '../pages/TeamActivity';
import { format, startOfDay, addDays } from 'date-fns';

// Loads each page's data before you open it, into the same store the pages
// read from (lib/instant), so a page is complete the moment it appears.

const quiet = (p) => Promise.resolve(p).catch(() => {});

const loaders = {
  dashboard: ({ teamId, userId }) => quiet(
    Promise.all([
      supabase.from('tasks').select('*').eq('team_id', teamId).order('date_received', { ascending: false }),
      fetchMyFocus(teamId, userId),
    ]).then(([{ data }, q]) => keep(`dash-full:${teamId}:${userId}`, { tasks: data || [], queue: q || [] }, { persist: false })),
  ),
  context: ({ teamId }) => quiet(fetchInto(contextKey(teamId), () => fetchContextEntries(teamId))),
  submissions: ({ teamId }) => quiet(fetchInto(submissionsKey(teamId), () => fetchSubmissions(teamId))),
  review: ({ teamId }) => quiet(fetchInto(reviewsKey(teamId), () => fetchReviewPosts(teamId))),
  'team-activity': ({ teamId, isAdmin }) => {
    if (!isAdmin) return Promise.resolve();
    const from = startOfDay(new Date());
    return quiet(fetchInto(activityKey(teamId, 'day', format(from, 'yyyy-MM-dd')), () => fetchActivity(teamId, from, addDays(from, 1))));
  },
  settings: ({ teamId }) => quiet(fetchInto(`presets:${teamId}`, () => fetchSubtaskPresets(teamId))),
  members: ({ teamId }) => quiet(fetchTeamMembers(teamId)),
};

/** Refresh one page's data now (hovering its link). */
export function prefetchRoute(path, ctx) {
  if (!ctx.teamId) return;
  const name = path.startsWith('/projects/') || path === '/dashboard' ? 'dashboard' : path.replace(/^\//, '').split(/[/?]/)[0];
  const fn = loaders[name];
  if (!fn) return;
  // Hovering back and forth shouldn't refetch every time: at most every
  // 2 minutes (the task list is the biggest download in the app).
  const k = `${name}:${ctx.teamId}`;
  const now = Date.now();
  if (prefetchRoute.recent[k] && now - prefetchRoute.recent[k] < 120000) return;
  prefetchRoute.recent[k] = now;
  fn(ctx);
}
prefetchRoute.recent = {};

/** Warm every page, one after another, once the app is idle. */
export function prefetchAll(ctx) {
  if (!ctx.teamId) return () => {};
  let cancelled = false;
  const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 400));
  const order = ['members', 'dashboard', 'review', 'context', 'submissions', 'team-activity', 'settings'];
  (async () => {
    for (const name of order) {
      if (cancelled) return;
      await new Promise((r) => idle(r, { timeout: 2000 }));
      if (cancelled) return;
      await loaders[name](ctx);
      prefetchRoute.recent[`${name}:${ctx.teamId}`] = Date.now();
    }
  })();
  return () => { cancelled = true; };
}
