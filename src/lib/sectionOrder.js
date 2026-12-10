// ============================================================
// Your own order for each project's sections. Only changes what you see:
// the project's sections themselves (names, colours, which exist) stay
// shared. Stored on user_preferences.section_order as
// { [projectId]: [section keys] } (supabase-section-order-migration.sql).
//
//   const order = useSectionOrder(uid);         // { projectId: keys }
//   inOrder(sections, order[projectId])         // sections, your way
//   setSectionOrder(uid, projectId, keys)
// ============================================================
import { makePrefStore } from './prefStore';

const store = makePrefStore('section_order');

/** Your section orders, by project id; re-renders when they change. */
export const useSectionOrder = (uid) => store.useValue(uid);

/**
 * Sections in your order: the ones you've placed first, as you placed them,
 * then any you haven't (new since you last reordered) in the project's order.
 */
export function inOrder(sections, keys) {
  if (!Array.isArray(keys) || !keys.length) return sections;
  const rank = new Map(keys.map((k, i) => [k, i]));
  return sections
    .map((s, i) => ({ s, r: rank.has(s.key) ? rank.get(s.key) : keys.length + i }))
    .sort((a, b) => a.r - b.r)
    .map(x => x.s);
}

export function setSectionOrder(uid, projectId, keys) {
  if (!uid || !projectId) return;
  store.set(uid, { ...store.peek(uid), [projectId]: keys });
}
