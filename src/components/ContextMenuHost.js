import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  OPEN_CONTEXT_MENU, openNewTask, openQuickContext, openSearch, openNotifications,
  tasksChanged, queueChanged, copyText,
} from '../lib/events';
import { Icon, Menu, MenuSep } from '../ui';
import { hotkeyLabel as hk } from '../lib/hotkeys';

// Where the browser's own menu is more useful than ours.
const NATIVE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], a[href], img, video, .menu, .sheet, .dialog';

function Row({ icon, label, hint, danger, disabled, onClick }) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`menu-item tcm-item ${danger ? 'is-danger' : ''}`}
      onClick={onClick}
      disabled={disabled}
      data-menu-close=""
    >
      {icon ? <Icon name={icon} size={16} /> : <span style={{ width: 16 }} />}
      <span className="truncate" style={{ flex: 1 }}>{label}</span>
      {hint && <span className="tcm-hint">{hint}</span>}
    </button>
  );
}

/**
 * The one right-click menu for everything that isn't a task (tasks have
 * TaskContextMenu). Pages call openContextMenu(e, { title, sub, items }).
 * Right-clicking empty space anywhere in the app opens the app menu: new
 * task, new post, search, go to a page, refresh.
 */
export default function ContextMenuHost() {
  const navigate = useNavigate();
  const [menu, setMenu] = useState(null); // { x, y, title, sub, items }

  const close = useCallback(() => setMenu(null), []);

  const appMenu = useCallback((x, y) => ({
    x, y,
    title: 'TaskFlow',
    items: [
      { icon: 'plus', label: 'New task', hint: hk('newTask'), onClick: () => openNewTask() },
      { icon: 'book', label: 'New context post', hint: hk('newPost'), onClick: () => openQuickContext() },
      { icon: 'search', label: 'Search', hint: hk('search'), onClick: () => openSearch() },
      { icon: 'bell', label: 'Notifications', hint: hk('notifications'), onClick: () => openNotifications() },
      '-',
      { icon: 'home', label: 'My project', hint: hk('goDashboard'), onClick: () => navigate('/dashboard') },
      { icon: 'done', label: 'Completed tasks', hint: hk('goCompleted'), onClick: () => navigate('/completed') },
      { icon: 'eye', label: 'Ready for review', hint: hk('goReview'), onClick: () => navigate('/review') },
      { icon: 'book', label: 'Context board', hint: hk('goContext'), onClick: () => navigate('/context') },
      '-',
      { icon: 'refresh', label: 'Refresh', onClick: () => { tasksChanged(); queueChanged(); window.dispatchEvent(new CustomEvent('context-changed')); } },
      { icon: 'link', label: 'Copy page link', onClick: () => copyText(window.location.href, 'Link copied') },
    ],
  }), [navigate]);

  useEffect(() => {
    const onOpen = (e) => setMenu(e.detail || null);
    // Anything a page didn't claim (it would have called preventDefault):
    // empty space gets the app menu; text, fields, links and images keep the
    // browser's menu, and Shift + right-click always does.
    const onNative = (e) => {
      if (e.defaultPrevented || e.shiftKey) return;
      if (e.target.closest?.(NATIVE)) return;
      if (String(window.getSelection?.() || '').trim()) return;
      if (!e.target.closest?.('.app, main, .rail')) return;
      e.preventDefault();
      setMenu(appMenu(e.clientX, e.clientY));
    };
    window.addEventListener(OPEN_CONTEXT_MENU, onOpen);
    document.addEventListener('contextmenu', onNative);
    return () => {
      window.removeEventListener(OPEN_CONTEXT_MENU, onOpen);
      document.removeEventListener('contextmenu', onNative);
    };
  }, [appMenu]);

  // Menu wants an anchor element; a zero-size rect at the cursor stands in.
  const anchorRef = useMemo(() => ({
    current: menu && {
      getBoundingClientRect: () => ({ left: menu.x, right: menu.x, top: menu.y, bottom: menu.y, width: 0, height: 0 }),
      contains: () => false,
    },
  }), [menu]);
  const point = useMemo(() => (menu ? { x: menu.x, y: menu.y } : null), [menu]);

  const items = (menu?.items || []).filter(Boolean);

  return (
    <Menu anchorRef={anchorRef} open={!!menu} onClose={close} width={280} point={point} className="tcm">
      {menu?.title && (
        <>
          <div className="tcm-head">
            <div className="tcm-title">{menu.title}</div>
            {menu.sub && <div className="tcm-meta truncate">{menu.sub}</div>}
          </div>
          <MenuSep />
        </>
      )}
      {items.map((it, i) => (it === '-'
        ? <MenuSep key={`sep-${i}`} />
        : <Row key={`${it.label}-${i}`} {...it} />))}
    </Menu>
  );
}
