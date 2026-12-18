import React, { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { useTeam } from '../context/TeamContext';
import { fetchTeamMembers } from '../lib/teams';
import { consumeNewTaskDeepLink, clearDeepLinkFromUrl } from '../lib/deepLink';
import { useNavigate } from 'react-router-dom';
import {
  OPEN_NEW_TASK, OPEN_TASK, OPEN_QUICK_LOG, OPEN_SEARCH,
  openSearch, openQuickContext, openNotifications, openNoteScan,
} from '../lib/events';
import { HOTKEY_ACTIONS, getHotkeys, comboOf, isSingleKey, isRecording, IS_MAC } from '../lib/hotkeys';
import { toast } from '../ui';
import TaskSheet from './TaskSheet';
import './FeedbackEditor.css';
import '../pages/QuickLog.css';
import lazyPage from '../lib/lazyPage';

// Quick log downloads when first opened (lib/lazyPage).
const QuickLogModal = lazyPage(() => import('../pages/QuickLog'));

export { OPEN_NEW_TASK, OPEN_QUICK_LOG };

const isTyping = (el) => !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
const overlayOpen = () => [...document.querySelectorAll('.sheet, .dialog, .gs-overlay, .more-sheet, .qlp')]
  .some(el => !el.closest('.modal-portal-exit'));

// Owns the app-wide task sheet and quick log, and runs the keyboard
// shortcuts set in Settings → Shortcuts (lib/hotkeys.js). By default:
//   /  search   n  new task   q  quick log   p  new context post
//   Alt+1…5  jump to a page
// Anything that wants one of these fires the event in lib/events.js.
export default function GlobalShortcuts() {
  const { activeTeamId } = useTeam();
  const navigate = useNavigate();
  const [sheet, setSheet] = useState(null); // { task?, prefill?, key }
  const [quickLog, setQuickLog] = useState(false);
  const [users, setUsers] = useState([]);
  const usersFor = useRef(null);

  const loadUsers = useCallback(async () => {
    if (!activeTeamId || usersFor.current === activeTeamId) return;
    usersFor.current = activeTeamId;
    const members = await fetchTeamMembers(activeTeamId);
    setUsers((members || []).sort((a, b) => (a.first_name || '').localeCompare(b.first_name || '')));
  }, [activeTeamId]);

  useEffect(() => { usersFor.current = null; loadUsers(); }, [activeTeamId, loadUsers]);

  // A deep link (?new=1&page=…) opens a pre-filled new task once signed in.
  useEffect(() => {
    let dl = null;
    try { dl = consumeNewTaskDeepLink(); } catch { dl = null; }
    if (!dl) return;
    setSheet({ prefill: dl, key: Date.now() });
    clearDeepLinkFromUrl();
  }, []);

  useEffect(() => {
    const openNew = (e) => { loadUsers(); setSheet({ prefill: e.detail || null, key: Date.now() }); };
    const openOne = async (e) => {
      loadUsers();
      const d = e.detail || {};
      if (d.task) { setSheet({ task: d.task, key: Date.now() }); return; }
      if (!d.id) return;
      const { data, error } = await supabase.from('tasks').select('*').eq('id', d.id).maybeSingle();
      if (error || !data) { toast('That task couldn’t be found', { icon: 'alert' }); return; }
      setSheet({ task: data, key: Date.now() });
    };
    const openLog = () => setQuickLog(true);
    const run = {
      search: openSearch,
      newTask: () => openNew({ detail: null }),
      quickLog: openLog,
      newPost: openQuickContext,
      noteScan: openNoteScan,
      notifications: openNotifications,
    };
    const onKey = (e) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || isRecording()) return;
      if (e.getModifierState?.('AltGraph')) return;
      const m = getHotkeys();
      const tries = [comboOf(e)];
      if (IS_MAC && e.metaKey && !e.ctrlKey) tries.push(comboOf(e, true));
      const hit = HOTKEY_ACTIONS.find(a => m[a.id] && tries.includes(m[a.id]));
      if (!hit) return;
      // Single keys never fire while typing or with a sheet/dialog on top.
      if (isSingleKey(m[hit.id]) && (isTyping(e.target) || overlayOpen())) return;
      e.preventDefault();
      if (hit.to) navigate(hit.to);
      else run[hit.id]?.();
    };
    window.addEventListener(OPEN_NEW_TASK, openNew);
    window.addEventListener(OPEN_TASK, openOne);
    window.addEventListener(OPEN_QUICK_LOG, openLog);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(OPEN_NEW_TASK, openNew);
      window.removeEventListener(OPEN_TASK, openOne);
      window.removeEventListener(OPEN_QUICK_LOG, openLog);
      window.removeEventListener('keydown', onKey);
    };
  }, [loadUsers, navigate]);

  return (
    <>
      {sheet && (
        <TaskSheet
          key={sheet.key}
          task={sheet.task}
          prefill={sheet.prefill}
          users={users}
          onClose={() => setSheet(null)}
        />
      )}
      {quickLog && <React.Suspense fallback={null}><QuickLogModal onClose={() => setQuickLog(false)} /></React.Suspense>}
    </>
  );
}

// Kept for older imports of the search event name.
export { OPEN_SEARCH };
