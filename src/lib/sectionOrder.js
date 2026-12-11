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
  // Places that only list your own sections (Edit sections, the tabs menu)
  // save without Review: keep Review where you put it, before the same section.
  const prev = store.peek(uid)?.[projectId];
  if (Array.isArray(prev) && prev.includes('review') && !keys.includes('review')) {
    const at = prev.indexOf('review');
    // Anchor to the next section that didn't just move.
    const base = prev.filter(k => k !== 'review' && keys.includes(k));
    const moved = keys.find(k => base.filter(x => x !== k).join() === keys.filter(x => x !== k).join() && base.join() !== keys.join());
    const next = prev.slice(at + 1).find(k => keys.includes(k) && k !== moved);
    keys = [...keys];
    keys.splice(next ? keys.indexOf(next) : keys.length, 0, 'review');
  }
  store.set(uid, { ...store.peek(uid), [projectId]: keys });
}

/** Move one section before or after another, in your order for that project. */
export function moveSection(uid, projectId, sections, fromKey, toKey, after = false) {
  if (!fromKey || fromKey === toKey) return;
  // A list without Review (the tabs menu) still keeps Review where you put it.
  const prev = store.peek(uid)?.[projectId];
  const full = !sections.some(s => s.key === 'review') && Array.isArray(prev) && prev.includes('review')
    ? inOrder([...sections, { key: 'review' }], prev)
    : sections;
  const keys = full.map(s => s.key).filter(k => k !== fromKey);
  const at = keys.indexOf(toKey);
  if (at < 0) return;
  keys.splice(at + (after ? 1 : 0), 0, fromKey);
  setSectionOrder(uid, projectId, keys);
}
