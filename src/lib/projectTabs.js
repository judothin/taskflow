// ============================================================
// Your own tabs on a project page: which views show, in what order, plus
// any of the project's sections as a tab of its own (a list of just that
// section, at /projects/:id/s-<key>). The first tab is where the project
// opens. Per person, per project; stored on user_preferences.project_tabs
// as { [projectId]: [tab ids] } (supabase-section-order-migration.sql).
// ============================================================
import { useCallback, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { makePrefStore } from './prefStore';
import { PROJECT_VIEWS } from './projects';
import { useProjectSections, sectionColor } from './sections';

const store = makePrefStore('project_tabs');

export const SECTION_PREFIX = 's-';
export const isSectionTab = (id) => typeof id === 'string' && id.startsWith(SECTION_PREFIX);
export const sectionKeyOf = (id) => (isSectionTab(id) ? id.slice(SECTION_PREFIX.length) : null);
const DEFAULT = PROJECT_VIEWS.map(v => v.value);

/** Your tab ids for a project, tidied against what exists. */
function tidy(ids, sections) {
  const keys = new Set(sections.map(s => s.key));
  const ok = (Array.isArray(ids) ? ids : []).filter((id, i, a) => a.indexOf(id) === i
    && (DEFAULT.includes(id) || (isSectionTab(id) && keys.has(sectionKeyOf(id)))));
  return ok.length ? ok : DEFAULT;
}

/**
 * The tabs you see on a project, and ways to change them.
 *   tabs:   [{ value, label, section? }] in your order
 *   first:  where the project opens
 */
export function useProjectTabs(projectId) {
  const { user } = useAuth();
  const uid = user?.id;
  const all = store.useValue(uid);
  const { sections } = useProjectSections(projectId);
  const ids = useMemo(() => tidy(all[projectId], sections), [all, projectId, sections]);

  const tabs = useMemo(() => ids.map(id => {
    if (!isSectionTab(id)) return PROJECT_VIEWS.find(v => v.value === id);
    const s = sections.find(x => x.key === sectionKeyOf(id));
    return { value: id, label: s.label, section: s, color: sectionColor(s) };
  }), [ids, sections]);

  const save = useCallback((next) => {
    if (!uid || !projectId || !next.length) return;
    store.set(uid, { ...store.peek(uid), [projectId]: next });
  }, [uid, projectId]);

  const move = useCallback((from, to, after) => {
    if (from === to) return;
    const next = ids.filter(x => x !== from);
    let at = next.indexOf(to);
    if (at < 0) return;
    if (after) at += 1;
    next.splice(at, 0, from);
    save(next);
  }, [ids, save]);
  const toggle = useCallback((id) => {
    if (ids.includes(id)) { if (ids.length > 1) save(ids.filter(x => x !== id)); }
    else save([...ids, id]);
  }, [ids, save]);
  const reset = useCallback(() => save(DEFAULT), [save]);

  return { tabs, ids, first: ids[0], sections, move, toggle, reset, isDefault: ids.join() === DEFAULT.join() };
}
