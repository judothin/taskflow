import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNotifications, NOTIF_TYPES } from '../context/NotificationContext';
import { NotifRow, NotifDetail, NotifSettings, targetFor, useGo } from '../components/NotificationCenter';
import { Icon, Tabs, Empty, PageHeader, SearchInput } from '../ui';
import './Inbox.css';

// ══════════════════════════════════════════════════════════════
// Inbox — every notification, like a mail client: the list on the left
// (grouped by day), the one you picked on the right. Archive clears it out
// of the inbox without losing it.
//   ↑ ↓ / j k  move     Enter  open     e  archive     u  read / unread
// ══════════════════════════════════════════════════════════════

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'you', label: 'Assigned & due', match: (n) => NOTIF_TYPES[n.type]?.group === 'you' },
  { id: 'review', label: 'Reviews', match: (n) => NOTIF_TYPES[n.type]?.group === 'review' },
  { id: 'team', label: 'Team', match: (n) => NOTIF_TYPES[n.type]?.group === 'team' },
];

function dayGroup(iso) {
  const d = new Date(iso);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.floor((today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return 'Earlier this week';
  if (diff < 31) return 'Earlier this month';
  return 'Older';
}

export default function Inbox() {
  const { allNotifications, markRead, markUnread, markAllRead, archive, unarchive, unreadCount } = useNotifications();
  const go = useGo();
  const [box, setBox] = useState('inbox'); // 'inbox' | 'archive'
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [pane, setPane] = useState('detail'); // 'detail' | 'settings'
  const rowRefs = useRef({});
  const splitRef = useRef(null);
  const [height, setHeight] = useState(null);

  // The split fills the rest of the window. The UI scale zooms <html>, so
  // work in its pixels.
  useLayoutEffect(() => {
    const fit = () => {
      const el = splitRef.current;
      if (!el) return;
      if (window.matchMedia('(max-width: 900px)').matches) { setHeight(null); return; }
      const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      const top = el.getBoundingClientRect().top / z + (document.scrollingElement?.scrollTop || 0) / z;
      setHeight(Math.max(460, Math.floor(window.innerHeight / z - top - 28)));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  const inBox = useMemo(
    () => allNotifications.filter(n => (box === 'archive' ? n.archived : !n.archived)),
    [allNotifications, box],
  );
  const list = useMemo(() => {
    const f = FILTERS.find(x => x.id === filter);
    const q = query.trim().toLowerCase();
    return inBox.filter(n =>
      // Opening one marks it read; it stays in "Unread" until you move on.
      (filter === 'unread' ? !n.read || n.id === selectedId : !f?.match || f.match(n))
      && (!q || `${n.title} ${n.from || ''} ${n.subtitle || ''}`.toLowerCase().includes(q)));
  }, [inBox, filter, query, selectedId]);

  const counts = useMemo(() => {
    const c = {};
    FILTERS.forEach(f => {
      c[f.id] = f.id === 'all' ? inBox.length : f.id === 'unread' ? inBox.filter(n => !n.read).length : inBox.filter(f.match).length;
    });
    return c;
  }, [inBox]);

  const selected = list.find(n => n.id === selectedId) || null;
  const index = selected ? list.indexOf(selected) : -1;

  const select = (n) => {
    if (!n) { setSelectedId(null); return; }
    // Phones have no reading pane: go straight to the thing.
    if (window.matchMedia('(max-width: 900px)').matches) { markRead(n.id); go(n); return; }
    setSelectedId(n.id);
    setPane('detail');
    if (!n.read) markRead(n.id);
  };

  // When the open one leaves the list (archived, filtered out), move to its
  // neighbour so the reading pane never goes blank mid-triage.
  const lastIndex = useRef(-1);
  useEffect(() => {
    if (selected) { lastIndex.current = index; return; }
    if (selectedId && list.length) {
      const next = list[Math.min(lastIndex.current, list.length - 1)];
      if (next) { setSelectedId(next.id); if (!next.read) markRead(next.id); }
    }
  }, [selected, selectedId, index, list, markRead]);

  useEffect(() => {
    rowRefs.current[selectedId]?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);

  // Keyboard triage.
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t.closest?.('input, textarea, select, [contenteditable="true"], .menu, .modal-root, .sheet')) return;
      if (document.querySelector('.sheet, .dialog, .np')) return;
      const k = e.key;
      if (k === 'ArrowDown' || k === 'j') { e.preventDefault(); select(list[Math.min(list.length - 1, index + 1)] || list[0]); }
      else if (k === 'ArrowUp' || k === 'k') { e.preventDefault(); select(list[Math.max(0, index - 1)] || list[0]); }
      else if (!selected) return;
      else if (k === 'Enter') { e.preventDefault(); go(selected); }
      else if (k === 'e') { e.preventDefault(); (selected.archived ? unarchive : archive)(selected.id); }
      else if (k === 'u') { e.preventDefault(); (selected.read ? markUnread : markRead)(selected.id); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Group the list by day, keeping order.
  const groups = [];
  list.forEach(n => {
    const g = dayGroup(n.createdAt);
    if (!groups.length || groups[groups.length - 1].label !== g) groups.push({ label: g, items: [] });
    groups[groups.length - 1].items.push(n);
  });

  const readInView = list.filter(n => n.read).map(n => n.id);
  const target = selected && targetFor(selected);

  const sub = box === 'archive'
    ? 'Things you archived. Move any back whenever you like.'
    : unreadCount ? `${unreadCount} unread · the last 30 days of activity for you and your team` : "You're all caught up";

  return (
    <div className="page ib-page">
      <PageHeader
        title="Inbox"
        sub={sub}
        actions={(
          <>
            {box === 'inbox' && unreadCount > 0 && (
              <button type="button" className="btn" onClick={markAllRead}><Icon name="checkAll" size={15} />Mark all read</button>
            )}
            {box === 'inbox' && readInView.length > 0 && (
              <button type="button" className="btn" onClick={() => archive(readInView)} title="Archive everything here that you've read">
                <Icon name="archive" size={15} />Archive read
              </button>
            )}
            <button
              type="button" className={`btn btn-icon ${pane === 'settings' ? 'is-on' : ''}`}
              onClick={() => setPane(p => (p === 'settings' ? 'detail' : 'settings'))}
              title="Notification settings" aria-label="Notification settings" aria-pressed={pane === 'settings'}
            >
              <Icon name="settings" size={16} />
            </button>
          </>
        )}
      />

      <div className="ib-bar anim-rise">
        <Tabs
          value={box}
          onChange={(v) => { setBox(v); setSelectedId(null); }}
          items={[
            { value: 'inbox', label: 'Inbox', count: allNotifications.filter(n => !n.archived).length },
            { value: 'archive', label: 'Archive', count: allNotifications.filter(n => n.archived).length },
          ]}
        />
        <SearchInput value={query} onChange={setQuery} placeholder="Search notifications" className="ib-search" />
      </div>

      <div ref={splitRef} className="ib-split anim-rise" style={height ? { height } : undefined}>
        <section className="ib-list" aria-label="Notifications">
          <div className="ib-filters">
            {FILTERS.map(f => (
              <button
                key={f.id} type="button" className={`ib-chip ${filter === f.id ? 'is-on' : ''}`}
                onClick={() => setFilter(f.id)} aria-pressed={filter === f.id}
              >
                {f.label}{counts[f.id] > 0 && <span className="ib-chip-n">{counts[f.id]}</span>}
              </button>
            ))}
          </div>
          <div className="ib-scroll">
            {list.length === 0 ? (
              <Empty icon={box === 'archive' ? 'archive' : 'bell'} title={
                query.trim() ? 'No matches' : box === 'archive' ? 'Nothing archived' : filter === 'unread' ? "You're all caught up" : 'Nothing here'
              }>
                {query.trim() ? `Nothing here matches “${query}”.`
                  : box === 'archive' ? 'Archive a notification to tidy it away. It stays here.'
                  : 'New activity for you and your team lands here.'}
              </Empty>
            ) : groups.map(g => (
              <div key={g.label} className="ib-group">
                <h3 className="ib-group-label">{g.label}</h3>
                <ul className="nc-list">
                  {g.items.map(n => (
                    <NotifRow
                      key={n.id} n={n} onOpen={select} selected={n.id === selectedId}
                      onSelectRef={(el) => { rowRefs.current[n.id] = el; }}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section className="ib-pane" aria-label={pane === 'settings' ? 'Notification settings' : 'Notification'}>
          {pane === 'settings' ? (
            <div className="ib-settings" key="settings">
              <header className="ib-pane-head">
                <h2>Notification settings</h2>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPane('detail')}>Done</button>
              </header>
              <NotifSettings />
            </div>
          ) : selected ? (
            <NotifDetail
              key={selected.id}
              notif={selected}
              actions={(
                <>
                  {target && (
                    <button type="button" className="btn btn-primary" onClick={() => go(selected)}>
                      {target.label}<Icon name="arrowRight" size={14} />
                    </button>
                  )}
                  <button type="button" className="btn" onClick={() => (selected.archived ? unarchive : archive)(selected.id)}>
                    <Icon name={selected.archived ? 'undo' : 'archive'} size={15} />{selected.archived ? 'Move to inbox' : 'Archive'}
                    <kbd className="ib-kbd">E</kbd>
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => (selected.read ? markUnread : markRead)(selected.id)}>
                    {selected.read ? 'Mark as unread' : 'Mark as read'}<kbd className="ib-kbd">U</kbd>
                  </button>
                </>
              )}
            />
          ) : (
            <div className="ib-none">
              <span className="ib-none-icon"><Icon name="inbox" size={22} /></span>
              <p>{list.length ? 'Pick a notification to read it here.' : 'Nothing to read.'}</p>
              {list.length > 0 && <p className="t-3 ib-keys"><kbd>↑</kbd><kbd>↓</kbd> move · <kbd>E</kbd> archive · <kbd>U</kbd> unread · <kbd>Enter</kbd> open</p>}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
