import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useNotifications, NOTIF_TYPES, NOTIF_GROUPS } from '../context/NotificationContext';
import { openTask } from '../lib/events';
import { statusInfo } from '../lib/sections';
import { taskPreview, pageLabel, htmlToText } from '../lib/taskText';
import {
  Icon, Avatar, Segmented, Empty, SheetLabel, useEscapeStack,
  shortDate, longDate, STATUS_LABEL, cap,
} from '../ui';
import './NotificationCenter.css';
import { inDesktopApp } from '../lib/desktop';

// ══════════════════════════════════════════════════════════════
// Notifications. The pieces here are shared by two places:
//   NotificationPopout → hangs under the top-bar bell: latest few,
//                        with its own settings view
//   pages/Inbox        → the whole page, archive and all
// ══════════════════════════════════════════════════════════════

const REVIEW_VERB = {
  submitted: 'posted for review',
  resubmitted: 'resubmitted',
  approved: 'approved',
  needs_work: 'asked for changes on',
  went_live: 'marked live',
};

// "now", "4m", "3h", "2d", then a short date.
export function rel(iso) {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return shortDate(iso);
}

// "is due tomorrow", "is due today", "is 3 days overdue".
export function dueText(due) {
  if (!due) return 'is due';
  const [y, m, d] = due.split('-').map(Number);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.round((new Date(y, m - 1, d) - today) / 864e5);
  if (days > 1) return `is due ${shortDate(due)}`;
  if (days === 1) return 'is due tomorrow';
  if (days === 0) return 'is due today';
  return days === -1 ? 'was due yesterday' : `is ${-days} days overdue`;
}

// One line about what happened: who, did what, to what.
export function Sentence({ n }) {
  const d = n.data || {};
  const obj = <span className="nc-obj">{n.title}</span>;
  const who = n.from && <b>{n.from}</b>;
  switch (n.type) {
    case 'task_due': return <>{obj} {dueText(d.due)}</>;
    case 'task_assigned':
      return d.subtask
        ? <>{who || 'Someone'} gave you a subtask: {obj}</>
        : <>{who || 'Someone'} assigned you {obj}</>;
    case 'task_created': return <>{who} added {obj}</>;
    case 'task_completed': return <>{who} completed {obj}</>;
    case 'submission': return <>{who} submitted {obj}</>;
    case 'review_comment': return <>{who} commented on {obj}</>;
    case 'task_comment': return d.mentioned ? <>{who} mentioned you on {obj}</> : <>{who} commented on {obj}</>;
    case 'review_request':
    case 'review_decision': return <>{who} {REVIEW_VERB[d.event?.kind] || 'updated'} {obj}</>;
    default: return obj;
  }
}

// Where a notification leads.
export function targetFor(n) {
  const d = n.data || {};
  if (d.kind === 'task') return d.task?.id ? { label: 'Open task', task: d.task.id } : null;
  if (d.kind === 'submission') return { label: 'Open submissions', to: '/submissions' };
  if (d.kind === 'review') return { label: 'Open review', to: `/review?post=${d.postId}` };
  return null;
}

export function useGo() {
  const navigate = useNavigate();
  return (n) => {
    const t = targetFor(n);
    if (!t) return;
    if (t.task) openTask(t.task);
    else navigate(t.to);
  };
}

// ── A row ───────────────────────────────────────────────────
// The main button opens it; the small buttons on the right (shown on hover,
// focus or when selected) mark it read / unread and archive it.
export function NotifRow({ n, onOpen, selected, onSelectRef }) {
  const { senderMeta, markRead, markUnread, archive, unarchive } = useNotifications();
  const meta = NOTIF_TYPES[n.type] || {};
  const sender = n.from ? senderMeta(n.from) : null;
  return (
    <li
      ref={onSelectRef}
      className={`nc-row ${n.read ? '' : 'is-unread'} ${selected ? 'is-selected' : ''}`}
    >
      <button type="button" className="nc-row-main" onClick={() => onOpen(n)} aria-current={selected || undefined}>
        <span className="nc-avatar">
          {n.from
            ? <Avatar src={sender?.avatar_url} name={n.from} size={32} />
            : <span className={`nc-type-icon nc-tone-${meta.tone || 'open'}`}><Icon name={meta.icon || 'bell'} size={15} /></span>}
          {n.from && (
            <span className={`nc-badge nc-badge-${meta.tone || 'open'}`} aria-hidden="true">
              <Icon name={meta.icon || 'bell'} size={9} stroke={2.6} />
            </span>
          )}
        </span>
        <span className="nc-row-body">
          <span className="nc-row-text"><Sentence n={n} /></span>
          <span className="nc-row-meta">
            {meta.label}
            {n.type === 'task_assigned' && n.data?.subtask && <><span className="nc-sep">·</span><span className="truncate">{n.subtitle}</span></>}
          </span>
        </span>
        <span className="nc-row-time mono">{rel(n.createdAt)}</span>
      </button>
      {!n.read && <span className="nc-unread" aria-label="Unread" />}
      <span className="nc-row-acts">
        <button
          type="button" className="nc-act"
          onClick={() => (n.read ? markUnread(n.id) : markRead(n.id))}
          title={n.read ? 'Mark as unread' : 'Mark as read'} aria-label={n.read ? 'Mark as unread' : 'Mark as read'}
        >
          <Icon name={n.read ? 'dot' : 'check'} size={14} />
        </button>
        <button
          type="button" className="nc-act"
          onClick={() => (n.archived ? unarchive(n.id) : archive(n.id))}
          title={n.archived ? 'Move back to inbox' : 'Archive'} aria-label={n.archived ? 'Move back to inbox' : 'Archive'}
        >
          <Icon name={n.archived ? 'undo' : 'archive'} size={14} />
        </button>
      </span>
    </li>
  );
}

// ── Detail (the inbox's reading pane) ───────────────────────
export function detailRows(notif) {
  const d = notif.data || {};
  if (d.kind === 'task') {
    const t = d.task || {};
    return [
      d.comment && ['Comment', d.commentText || '—', 'nc-prose'],
      d.subtask && ['Subtask', d.subtask.text || '—'],
      d.subtask && ['On task', notif.subtitle.replace(/^Subtask on /, '')],
      ['Page', pageLabel(t.page) || '—', 'mono'],
      ['Status', t.status ? <><span className="dot dot-sec" style={{ '--c': statusInfo(t).color }} />{statusInfo(t).label}</> : '—'],
      t.due_date && ['Due', longDate(t.due_date), 'mono'],
      ['ROI', cap(t.roi) || '—', ['high', 'critical'].includes(t.roi) ? 'prio-high' : ''],
      ['Created by', t.noticed_by || '—'],
      notif.type === 'task_completed' && ['Completed by', t.completed_by || '—'],
      notif.type === 'task_completed' && t.date_completed && ['Completed', longDate(t.date_completed), 'mono'],
      ['Description', taskPreview(t, 900) || '—', 'nc-prose'],
    ].filter(Boolean);
  }
  if (d.kind === 'submission') {
    const s = d.submission || {};
    return [
      ['Page', pageLabel(s.page) || '—', 'mono'],
      ['From', s.noticed_by || '—'],
      ['Details', htmlToText(s.feedback) || '—', 'nc-prose'],
    ];
  }
  if (d.kind === 'review') {
    return [
      ['Post', d.postTitle || notif.title],
      ['What', notif.subtitle],
      d.event?.note && ['Note', d.event.note, 'nc-prose'],
      d.comment && ['Comment', htmlToText(d.comment.content) || '(attachment)', 'nc-prose'],
      ['From', notif.from || '—'],
    ].filter(Boolean);
  }
  return [];
}

export function NotifDetail({ notif, actions }) {
  const { senderMeta } = useNotifications();
  const meta = NOTIF_TYPES[notif.type] || {};
  const sender = notif.from ? senderMeta(notif.from) : null;
  const rows = detailRows(notif);
  return (
    <div className="nc-detail" key={notif.id}>
      <div className="nc-detail-head">
        <span className="nc-detail-kind"><span className={`dot dot-${meta.tone || 'open'}`} />{meta.label}</span>
        <h2 className="nc-detail-title">{notif.title}</h2>
        <div className="nc-detail-from">
          {notif.from && <Avatar src={sender?.avatar_url} name={notif.from} size={22} />}
          <span><Sentence n={notif} /></span>
          <span className="mono t-3">· {rel(notif.createdAt)}</span>
        </div>
        {actions && <div className="nc-detail-acts">{actions}</div>}
      </div>
      <div className="meta nc-meta stagger">
        {rows.map(([k, v, cls]) => (
          <React.Fragment key={k}>
            <span className="meta-k">{k}</span>
            <span className={`meta-v ${cls || ''} ${v === '—' ? 'is-empty' : ''}`}>{v}</span>
          </React.Fragment>
        ))}
      </div>
      <p className="nc-detail-date mono">{longDate(notif.createdAt)}</p>
    </div>
  );
}

// ── Settings ────────────────────────────────────────────────
export function NotifSettings() {
  const { settings, updateSettings, people } = useNotifications();
  const [perm, setPerm] = useState(() => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission));

  const toggleType = (key) =>
    updateSettings(prev => ({ ...prev, types: { ...prev.types, [key]: !prev.types[key] } }));
  const togglePerson = (name) =>
    updateSettings(prev => {
      const has = prev.completedPeople.includes(name);
      return { ...prev, completedPeople: has ? prev.completedPeople.filter(x => x !== name) : [...prev.completedPeople, name] };
    });
  const setGroup = (group, on) =>
    updateSettings(prev => {
      const types = { ...prev.types };
      Object.entries(NOTIF_TYPES).forEach(([k, m]) => { if (m.group === group) types[k] = on; });
      return { ...prev, types };
    });

  const inApp = inDesktopApp();
  const toggleDesktop = async () => {
    if (inApp) { updateSettings({ desktopApp: settings.desktopApp === false }); return; }
    if (settings.desktop) { updateSettings({ desktop: false }); return; }
    let p = perm;
    if (p === 'default') { try { p = await Notification.requestPermission(); } catch { p = 'denied'; } setPerm(p); }
    if (p === 'granted') updateSettings({ desktop: true });
  };

  const reviewOn = settings.types.review_request || settings.types.review_decision || settings.types.review_comment;

  return (
    <div className="nc-settings">
      {NOTIF_GROUPS.map(g => {
        const keys = Object.keys(NOTIF_TYPES).filter(k => NOTIF_TYPES[k].group === g.id);
        const allOn = keys.every(k => settings.types[k]);
        return (
          <section key={g.id} className="nc-set-section">
            <div className="nc-set-head">
              <SheetLabel>{g.label}</SheetLabel>
              <button type="button" className="nc-set-all" onClick={() => setGroup(g.id, !allOn)}>{allOn ? 'Turn all off' : 'Turn all on'}</button>
            </div>
            <div className="nc-set-list">
              {keys.map(key => {
                const meta = NOTIF_TYPES[key];
                return (
                  <label key={key} className="nc-set-row">
                    <span className={`nc-set-icon nc-tone-${meta.tone}`}><Icon name={meta.icon} size={14} /></span>
                    <span className="nc-set-label">
                      {meta.label}
                      <span className="nc-set-hint">{meta.hint}</span>
                    </span>
                    <input type="checkbox" className="switch" checked={!!settings.types[key]} onChange={() => toggleType(key)} />
                  </label>
                );
              })}
            </div>

            {g.id === 'review' && reviewOn && (
              <div className="nc-set-scope anim-rise">
                <span className="nc-set-scope-label">Which posts</span>
                <Segmented
                  size="sm"
                  value={settings.reviewScope === 'all' ? 'all' : 'involved'}
                  onChange={(v) => updateSettings({ reviewScope: v })}
                  options={[{ value: 'involved', label: "Ones I'm on" }, { value: 'all', label: 'Every post' }]}
                />
              </div>
            )}

            {g.id === 'team' && settings.types.task_completed && (
              <div className="nc-set-scope anim-rise">
                <span className="nc-set-scope-label">Completed by</span>
                <Segmented
                  size="sm"
                  value={settings.completedScope === 'selected' ? 'selected' : 'all'}
                  onChange={(v) => updateSettings({ completedScope: v })}
                  options={[{ value: 'all', label: 'Everyone' }, { value: 'selected', label: 'Specific people' }]}
                />
              </div>
            )}
            {g.id === 'team' && settings.types.task_completed && settings.completedScope === 'selected' && (
              <>
                <div className="chip-row nc-people stagger">
                  {people.length === 0 && <span className="t-3 nc-set-hint">No teammates found.</span>}
                  {people.map(name => {
                    const on = settings.completedPeople.includes(name);
                    return (
                      <button key={name} type="button" className={`chip-toggle ${on ? 'is-on' : ''}`} onClick={() => togglePerson(name)} aria-pressed={on}>
                        {on && <Icon name="check" size={13} stroke={2.6} />}{name}
                      </button>
                    );
                  })}
                </div>
                {settings.completedPeople.length === 0 && people.length > 0 && (
                  <p className="nc-set-hint nc-warn">Pick at least one person, or you won't hear about any completions.</p>
                )}
              </>
            )}
          </section>
        );
      })}

      <section className="nc-set-section">
        <SheetLabel>Delivery</SheetLabel>
        <div className="nc-set-list">
          <label className="nc-set-row">
            <span className="nc-set-icon"><Icon name="user" size={14} /></span>
            <span className="nc-set-label">
              Things I do
              <span className="nc-set-hint">Include tasks you add or complete, and your own review activity</span>
            </span>
            <input
              type="checkbox" className="switch" checked={!!settings.includeSelf}
              onChange={() => updateSettings(prev => ({ ...prev, includeSelf: !prev.includeSelf }))}
            />
          </label>
          <label className={`nc-set-row ${perm === 'unsupported' ? 'is-disabled' : ''}`}>
            <span className="nc-set-icon"><Icon name="monitor" size={14} /></span>
            <span className="nc-set-label">
              Desktop alerts
              <span className="nc-set-hint">
                {inApp ? 'A notification from your computer when something new comes in while TaskFlow isn’t the window you’re in'
                  : perm === 'denied' ? 'Blocked by your browser. Allow notifications for this site to turn them on.'
                  : perm === 'unsupported' ? "This browser can't show alerts."
                  : 'A pop-up from your browser when something new comes in while TaskFlow is in the background'}
              </span>
            </span>
            <input
              type="checkbox" className="switch"
              checked={inApp ? settings.desktopApp !== false : !!settings.desktop && perm === 'granted'}
              disabled={!inApp && (perm === 'denied' || perm === 'unsupported')} onChange={toggleDesktop}
            />
          </label>
        </div>
      </section>
      <p className="nc-set-foot">Saved as you go, on every device.</p>
    </div>
  );
}

// ── The popout under the bell ───────────────────────────────
const POP_MAX = 40;

export default function NotificationPopout({ anchorRef, onClose, closing, onClosed }) {
  const { notifications, unreadCount, markRead, markAllRead } = useNotifications();
  const navigate = useNavigate();
  const go = useGo();
  const ref = useRef(null);
  const [tab, setTab] = useState(unreadCount > 0 ? 'unread' : 'all');
  const [view, setView] = useState('list'); // 'list' | 'settings'
  const [pos, setPos] = useState(null);

  // Esc: settings → list → closed.
  useEscapeStack(() => (view === 'settings' ? setView('list') : onClose()), !closing);

  // Unmount once the exit has played (or straight away with reduced motion).
  useEffect(() => {
    if (!closing) return undefined;
    const t = setTimeout(onClosed, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200);
    return () => clearTimeout(t);
  }, [closing, onClosed]);

  useLayoutEffect(() => {
    const place = () => {
      const a = anchorRef.current?.getBoundingClientRect();
      if (!a) return;
      // Rects are screen pixels; the UI scale zooms <html>, so convert.
      const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      const vw = document.documentElement.clientWidth / z;
      const vh = window.innerHeight / z;
      const width = Math.min(440, vw - 16);
      const top = a.bottom / z + 8;
      const right = Math.max(8, Math.min(vw - a.right / z - 6, vw - width - 8));
      const arrow = Math.max(16, Math.min(width - 16, vw - right - (a.left + a.width / 2) / z));
      setPos({ top, right, width, maxHeight: Math.max(280, Math.min(680, vh - top - 16)), arrow });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchorRef]);

  useEffect(() => {
    if (closing) return undefined;
    const onDown = (e) => {
      if (ref.current?.contains(e.target) || anchorRef.current?.contains(e.target)) return;
      // A click in something the popout opened (a menu, a dialog) isn't "outside".
      if (e.target.closest?.('.menu, .modal-root, .dialog')) return;
      onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [anchorRef, onClose, closing]);

  const shown = (tab === 'unread' ? notifications.filter(n => !n.read) : notifications).slice(0, POP_MAX);
  const total = tab === 'unread' ? unreadCount : notifications.length;
  const open = (n) => { markRead(n.id); onClose(); go(n); };
  const toInbox = () => { onClose(); navigate('/inbox'); };

  return createPortal(
    <div
      ref={ref}
      className={`np ${closing ? 'is-closing' : ''}`}
      inert={closing ? '' : undefined}
      role="dialog"
      aria-label="Notifications"
      style={pos ? { top: pos.top, right: pos.right, width: pos.width, maxHeight: pos.maxHeight, '--arrow': `${pos.arrow}px` } : { top: -9999, right: 0 }}
    >
      {view === 'settings' ? (
        <div className="np-view np-view-settings" key="settings">
          <header className="np-head">
            <button type="button" className="nc-back" onClick={() => setView('list')} aria-label="Back to notifications">
              <Icon name="chevronLeft" size={16} />
            </button>
            <h2 className="np-title">Notification settings</h2>
          </header>
          <div className="np-body"><NotifSettings /></div>
        </div>
      ) : (
        <div className="np-view np-view-list" key="list">
          <header className="np-head">
            <h2 className="np-title">Notifications</h2>
            <span className="spacer" />
            {unreadCount > 0 && (
              <button type="button" className="np-icon" onClick={markAllRead} title="Mark all as read" aria-label="Mark all as read">
                <Icon name="checkAll" size={16} />
              </button>
            )}
            <button type="button" className="np-icon nc-gear" onClick={() => setView('settings')} title="Notification settings" aria-label="Notification settings">
              <Icon name="settings" size={15} />
            </button>
          </header>
          <div className="np-tabs">
            <Segmented
              size="sm"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'unread', label: unreadCount ? `Unread · ${unreadCount}` : 'Unread' },
                { value: 'all', label: 'All' },
              ]}
            />
          </div>
          <div className="np-body">
            {shown.length === 0 ? (
              <Empty icon="bell" title={tab === 'unread' ? "You're all caught up" : 'No notifications yet'}>
                {tab === 'unread' ? 'New activity shows up here.' : 'Activity from the last 30 days shows up here.'}
              </Empty>
            ) : (
              <ul key={tab} className="nc-list stagger">
                {shown.map(n => <NotifRow key={n.id} n={n} onOpen={open} />)}
              </ul>
            )}
          </div>
          <footer className="np-foot">
            <button type="button" className="np-inbox" onClick={toInbox}>
              <Icon name="inbox" size={15} />Open inbox
              {total > shown.length && <span className="t-3">· {total - shown.length} more</span>}
              <Icon name="arrowRight" size={14} className="np-inbox-arrow" />
            </button>
          </footer>
        </div>
      )}
    </div>,
    document.body,
  );
}
