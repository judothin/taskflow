import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { format, isToday, isSameMonth, eachDayOfInterval, startOfMonth, endOfMonth, isAfter, startOfDay, subDays, subMonths, getDate, getDaysInMonth } from 'date-fns';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { fetchTeamMembers } from '../lib/teams';
import { completeTask } from '../lib/completeTask';
import useRefresh from '../lib/useRefresh';
import { taskTitle, pageLabel, taskBodyHtml, htmlToText, isUrl } from '../lib/taskText';
import { asSubtasks, sortSubtasks, subtaskProgress } from '../lib/subtasks';
import { openTask, openTaskMenu, openNewTask, tasksChanged, queueChanged, TASKS_CHANGED, QUEUE_CHANGED } from '../lib/events';
import { TopBarPortal } from '../context/HeaderActionsContext';
import TaskTable, { GROUPS } from '../components/TaskTable';
import { Icon, Menu, MenuItem, useMenu, SearchInput, Lightbox, shortDate, cap, toast, fullName } from '../ui';
import './Dashboard.css';

const CACHE = 'tf-dash-cache-v2';
const loadCache = (team) => {
  try { const c = JSON.parse(localStorage.getItem(CACHE)); return c && c.team === team ? c : null; } catch { return null; }
};

// One line under a task title: page · priority · date
function TaskMeta({ t }) {
  const page = pageLabel(t.page);
  return (
    <span className="db-meta">
      {page && <span className="truncate">{page}</span>}
      {page && <span className="db-dot">·</span>}
      <span className={`prio prio-${t.roi}`}>{cap(t.roi || 'medium')}</span>
      <span className="db-dot">·</span>
      <span>{shortDate(t.date_received || t.created_at)}</span>
    </span>
  );
}

// A task's files, newest shape first: `attachments`, else the legacy `png_url`.
const taskFiles = (t) => (t.attachments?.length ? t.attachments : t.png_url ? [{ url: t.png_url, name: 'screenshot.png', kind: 'image' }] : []);
const isImage = (f) => f.kind === 'image' || /\.(png|jpe?g|gif|webp|avif|svg)(\?|$)/i.test(f.url || '');

// Shared lightbox state for every thumbnail on the dashboard.
const LightboxCtx = React.createContext(() => {});

/** Small image strip for a task row; click opens the lightbox. */
function Thumbs({ t, max = 3 }) {
  const view = React.useContext(LightboxCtx);
  const imgs = taskFiles(t).filter(isImage).map(f => f.url).filter(Boolean);
  if (!imgs.length) return null;
  return (
    <span className="db-thumbs">
      {imgs.slice(0, max).map((u, i) => (
        <button key={u} type="button" className="db-thumb" onClick={(e) => { e.stopPropagation(); view(imgs, i); }} aria-label="View image">
          <img src={u} alt="" loading="lazy" />
          {i === max - 1 && imgs.length > max && <span className="db-thumb-more">+{imgs.length - max}</span>}
        </button>
      ))}
    </span>
  );
}

function FocusRow({ t, index, actions, drag }) {
  return (
    <div
      className={`db-frow ${drag?.isDragging ? 'is-dragging' : ''} ${drag?.dropClass || ''}`}
      draggable={!!drag}
      onDragStart={drag?.onDragStart}
      onDragOver={drag?.onDragOver}
      onDrop={drag?.onDrop}
      onDragEnd={drag?.onDragEnd}
      onContextMenu={(e) => openTaskMenu(e, t)}
    >
      {drag && <span className="grip db-grip" aria-hidden="true"><Icon name="grip" size={14} stroke={2.4} /></span>}
      {index != null && <span className="db-fnum mono">{index}</span>}
      <button type="button" className="db-fmain" onClick={() => openTask(t)}>
        <span className="db-ftitle">{taskTitle(t)}</span>
        <TaskMeta t={t} />
      </button>
      <Thumbs t={t} />
      <div className="db-factions">{actions}</div>
    </div>
  );
}

/**
 * Everything you need to work on the task in focus without opening it:
 * where, who noticed, the problem itself, the checklist (tick it off right
 * here), and any screenshots.
 */
function FocusDetail({ t, onPatch }) {
  const [expanded, setExpanded] = useState(false);
  const problem = useMemo(() => htmlToText(taskBodyHtml(t)), [t]);
  const subtasks = useMemo(() => asSubtasks(t.subtasks), [t.subtasks]);
  const { done, total, pct } = subtaskProgress(subtasks);
  const view = React.useContext(LightboxCtx);
  const files = taskFiles(t);
  const imgs = files.filter(isImage).map(f => f.url).filter(Boolean);
  const long = problem.length > 420 || problem.split('\n').length > 6;
  const due = t.due_date ? new Date(`${t.due_date}T23:59:59`) : null;

  const toggle = async (id) => {
    const next = sortSubtasks(subtasks.map(s => (s.id === id ? { ...s, done: !s.done } : s)));
    onPatch({ subtasks: next });
    const { error } = await supabase.from('tasks').update({ subtasks: next, updated_at: new Date().toISOString() }).eq('id', t.id);
    if (error) { toast(error.message, { icon: 'alert' }); onPatch({ subtasks }); return; }
    tasksChanged();
  };

  return (
    <div className="db-detail">
      <dl className="db-facts">
        {t.page && (
          <div className="db-fact">
            <dt>Page</dt>
            <dd>
              {isUrl(t.page)
                ? <a href={t.page} target="_blank" rel="noreferrer" className="db-link">{pageLabel(t.page)}<Icon name="external" size={12} /></a>
                : pageLabel(t.page)}
            </dd>
          </div>
        )}
        <div className="db-fact"><dt>Priority</dt><dd className={`prio prio-${t.roi}`}>{cap(t.roi || 'medium')}</dd></div>
        {t.noticed_by && <div className="db-fact"><dt>Noticed by</dt><dd>{t.noticed_by}</dd></div>}
        <div className="db-fact"><dt>Posted</dt><dd>{shortDate(t.date_received || t.created_at)}</dd></div>
        {due && <div className="db-fact"><dt>Due</dt><dd className={due < new Date() ? 't-bad' : ''}>{shortDate(`${t.due_date}T12:00:00`)}</dd></div>}
      </dl>

      {problem && (
        <section className="db-block">
          <div className="eyebrow">Problem</div>
          <p className={`db-problem ${long && !expanded ? 'is-clamped' : ''}`}>{problem}</p>
          {long && (
            <button type="button" className="db-more" onClick={() => setExpanded(v => !v)}>
              {expanded ? 'Show less' : 'Show more'}
            </button>
          )}
        </section>
      )}

      {total > 0 && (
        <section className="db-block">
          <div className="db-sub-top">
            <span className="eyebrow">Subtasks</span>
            <span className="db-sub-track"><span className="db-sub-fill" style={{ width: `${pct}%` }} /></span>
            <span key={done} className="mono db-sub-count bump">{done}/{total}</span>
          </div>
          <ul className="db-subs">
            {subtasks.map(s => (
              <li key={s.id} className={`db-subrow ${s.done ? 'is-done' : ''}`}>
                <label>
                  <input type="checkbox" className="check" checked={s.done} onChange={() => toggle(s.id)} />
                  <span>{s.text}</span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      {files.length > 0 && (
        <section className="db-block">
          <div className="eyebrow">Attachments <span className="count">{files.length}</span></div>
          <div className="db-files">
            {files.map((f, i) => (isImage(f)
              ? (
                <button key={f.url || i} type="button" className="db-file" title={f.name} onClick={() => view(imgs, imgs.indexOf(f.url))}>
                  <img src={f.url} alt={f.name || ''} loading="lazy" />
                </button>
              ) : (
                <a key={f.url || i} href={f.url} target="_blank" rel="noreferrer" className="db-file" title={f.name}>
                  <span className="db-file-doc"><Icon name="file" size={16} /><span className="truncate">{f.name || 'File'}</span></span>
                </a>
              )))}
          </div>
        </section>
      )}
    </div>
  );
}

/** Daily completions for the month, as a bar per day. */
function MonthChart({ completed, month, color }) {
  const days = useMemo(() => eachDayOfInterval({ start: startOfMonth(month), end: endOfMonth(month) }), [month]);
  const counts = useMemo(() => {
    const m = new Map();
    completed.forEach(t => {
      if (!t.date_completed) return;
      const k = format(new Date(t.date_completed), 'yyyy-MM-dd');
      m.set(k, (m.get(k) || 0) + 1);
    });
    return m;
  }, [completed]);
  const max = Math.max(1, ...days.map(d => counts.get(format(d, 'yyyy-MM-dd')) || 0));
  const todayIdx = days.findIndex(d => isToday(d));
  const [hover, setHover] = useState(null);

  return (
    <div className="db-chart" style={color ? { '--chart': color } : undefined} onMouseLeave={() => setHover(null)}>
      <div className="db-bars">
        {days.map((d, i) => {
          const n = counts.get(format(d, 'yyyy-MM-dd')) || 0;
          const future = isAfter(startOfDay(d), startOfDay(new Date()));
          return (
            <div
              key={i}
              className={`db-bar-slot ${isToday(d) ? 'is-today' : ''} ${hover === i ? 'is-hover' : ''}`}
              onMouseEnter={() => setHover(i)}
            >
              {n > 0 ? (
                <span className="db-bar" style={{ height: `${Math.max(8, (n / max) * 100)}%`, animationDelay: `${i * 14}ms` }} />
              ) : (
                <span className={`db-bar-empty ${future ? 'is-future' : ''}`} />
              )}
              {hover === i && (
                <span className="db-tip">{format(d, 'MMM d')} · {n} done</span>
              )}
            </div>
          );
        })}
      </div>
      <div className="db-axis mono">
        <span>{format(days[0], 'MMM d')}</span>
        {todayIdx > 3 && todayIdx < days.length - 4 && (
          <span className="db-axis-today" style={{ left: `${((todayIdx + 0.5) / days.length) * 100}%` }}>Today</span>
        )}
        <span>{format(days[days.length - 1], 'MMM d')}</span>
      </div>
    </div>
  );
}

/** Highlights under the chart: top month, best day, streak, pace, top finisher. */
function MonthInsights({ completed, month, ready }) {
  const ins = useMemo(() => {
    const byMonth = new Map();
    const byDay = new Map();
    const people = new Map();
    const lastMonth = subMonths(month, 1);
    const dom = getDate(month);
    let thisSoFar = 0;
    let lastSoFar = 0;
    completed.forEach(t => {
      if (!t.date_completed) return;
      const d = new Date(t.date_completed);
      const mk = format(d, 'yyyy-MM');
      const dk = format(d, 'yyyy-MM-dd');
      byMonth.set(mk, (byMonth.get(mk) || 0) + 1);
      byDay.set(dk, (byDay.get(dk) || 0) + 1);
      if (isSameMonth(d, month)) {
        thisSoFar += 1;
        (t.completed_by || '').split(',').map(n => n.trim()).filter(Boolean)
          .forEach(n => people.set(n, (people.get(n) || 0) + 1));
      } else if (isSameMonth(d, lastMonth) && getDate(d) <= dom) {
        lastSoFar += 1;
      }
    });
    const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0] || null;

    // Streak: consecutive days with a completion, ending today (or yesterday if nothing yet today).
    let streak = 0;
    let cur = startOfDay(new Date());
    if (!byDay.has(format(cur, 'yyyy-MM-dd'))) cur = subDays(cur, 1);
    while (byDay.has(format(cur, 'yyyy-MM-dd'))) { streak += 1; cur = subDays(cur, 1); }

    const topMonth = top(byMonth);
    const bestDay = top(byDay);
    const topPerson = top(people);
    const pace = lastSoFar ? Math.round(((thisSoFar - lastSoFar) / lastSoFar) * 100) : null;
    const avg = thisSoFar / dom;
    const projected = Math.round(avg * getDaysInMonth(month));
    return { topMonth, bestDay, topPerson, streak, pace, avg, projected, lastSoFar, thisSoFar };
  }, [completed, month]);

  const dash = <span className="t-3">–</span>;
  const rows = [
    {
      k: 'Top month',
      v: ins.topMonth ? <>{format(new Date(`${ins.topMonth[0]}-01T00:00:00`), 'MMM yyyy')} <span className="db-ins-n">{ins.topMonth[1]}</span></> : dash,
      allTime: true,
    },
    {
      k: 'Best day',
      v: ins.bestDay ? <>{format(new Date(`${ins.bestDay[0]}T00:00:00`), 'MMM d, yyyy')} <span className="db-ins-n">{ins.bestDay[1]}</span></> : dash,
      allTime: true,
    },
    {
      k: 'Streak',
      v: ins.streak ? `${ins.streak} day${ins.streak === 1 ? '' : 's'}` : dash,
      allTime: true,
    },
    { k: 'Daily average', v: ins.thisSoFar ? ins.avg.toFixed(1) : dash },
    { k: 'On pace for', v: ins.thisSoFar ? `${ins.projected} this month` : dash },
    {
      k: `vs ${format(subMonths(month, 1), 'MMMM')}`,
      v: ins.pace === null ? dash : (
        <span className={ins.pace >= 0 ? 't-ok' : 'db-ins-down'}>
          {ins.pace >= 0 ? '+' : ''}{ins.pace}% <span className="t-3">({ins.thisSoFar} vs {ins.lastSoFar})</span>
        </span>
      ),
      allTime: true,
    },
    {
      k: 'Top finisher',
      v: ins.topPerson ? <span className="truncate">{ins.topPerson[0]} <span className="db-ins-n">{ins.topPerson[1]}</span></span> : dash,
    },
  ];

  return (
    <dl className="db-ins">
      {rows.map((r, i) => (
        <div key={r.k} className="db-ins-row" style={{ animationDelay: `${100 + i * 25}ms` }}>
          <dt>{r.k}</dt>
          <dd>{r.allTime && !ready ? dash : r.v}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function Dashboard() {
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  const cached = loadCache(activeTeamId);
  const [tasks, setTasks] = useState(cached?.tasks || []);
  const [queue, setQueue] = useState(cached?.queue || []);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(!cached);
  const [fresh, setFresh] = useState(false); // full history loaded (cache only holds this month)
  const [search, setSearch] = useState('');
  const [groupBy, setGroupBy] = useState(() => localStorage.getItem('tf-dash-group') || 'status');
  const [statFilter, setStatFilter] = useState(null);
  const [busy, setBusy] = useState(null);
  const groupMenu = useMenu();
  const tableRef = useRef(null);
  const myName = fullName(profile);
  const navigate = useNavigate();
  const [gallery, setGallery] = useState(null); // { images, index }
  const viewImages = React.useCallback((images, index = 0) => setGallery({ images, index: Math.max(0, index) }), []);

  const { run: fetchData, refresh } = useRefresh(async (isStale) => {
    if (!activeTeamId) { setTasks([]); setQueue([]); setLoading(false); return; }
    const [{ data: all }, members, { data: q }] = await Promise.all([
      supabase.from('tasks').select('*').eq('team_id', activeTeamId).order('date_received', { ascending: false }),
      fetchTeamMembers(activeTeamId),
      supabase.from('queue').select('id, task_id, position').eq('team_id', activeTeamId).order('position'),
    ]);
    if (isStale()) return;
    setTasks(all || []);
    setQueue(q || []);
    setUsers(members || []);
    setLoading(false);
    setFresh(true);
    try {
      // Only the active tasks + this month's completions — enough to paint instantly next time.
      const keep = (all || []).filter(t => t.status !== 'completed' || (t.date_completed && isSameMonth(new Date(t.date_completed), new Date())));
      localStorage.setItem(CACHE, JSON.stringify({ team: activeTeamId, tasks: keep.slice(0, 400), queue: q || [] }));
    } catch { /* quota */ }
  });

  useEffect(() => {
    fetchData();
    const channel = supabase.channel(`dashboard-${Math.random().toString(36).slice(2, 7)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'queue' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, refresh)
      .subscribe();
    window.addEventListener(TASKS_CHANGED, refresh);
    window.addEventListener(QUEUE_CHANGED, refresh);
    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener(TASKS_CHANGED, refresh);
      window.removeEventListener(QUEUE_CHANGED, refresh);
    };
  }, [activeTeamId, fetchData, refresh]);

  const active = useMemo(() => tasks.filter(t => t.status !== 'completed'), [tasks]);
  const completed = useMemo(() => tasks.filter(t => t.status === 'completed'), [tasks]);
  const inProgress = useMemo(() => active.filter(t => t.status === 'in_progress'), [active]);
  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  const upNext = useMemo(() => queue
    .map(q => ({ q, t: byId.get(q.task_id) }))
    .filter(x => x.t && x.t.status !== 'completed' && x.t.status !== 'in_progress'), [queue, byId]);
  const month = new Date();
  const monthDone = completed.filter(t => t.date_completed && isSameMonth(new Date(t.date_completed), month));
  const doneToday = completed.filter(t => t.date_completed && isToday(new Date(t.date_completed))).length;

  const stats = [
    { key: 'critical', label: 'Critical', n: active.filter(t => t.status === 'critical' || t.roi === 'critical').length },
    { key: 'open', label: 'Open', n: active.filter(t => t.status === 'open').length },
    { key: 'in_progress', label: 'In progress', n: inProgress.length },
    { key: 'on_hold', label: 'On hold', n: active.filter(t => t.status === 'on_hold').length },
    { key: 'completed', label: 'Completed', n: completed.length, ok: true, to: '/completed' },
    { key: 'today', label: 'Done today', n: doneToday, to: '/completed' },
  ];

  // ── Focus actions ──
  const start = async (t) => {
    setBusy(t.id);
    const now = new Date().toISOString();
    setTasks(list => list.map(x => (x.id === t.id ? { ...x, status: 'in_progress' } : x)));
    await Promise.all([
      supabase.from('tasks').update({ status: 'in_progress', updated_at: now }).eq('id', t.id),
      supabase.from('queue').delete().eq('task_id', t.id),
    ]);
    setBusy(null);
    toast('Started — it’s in your focus');
    tasksChanged(); queueChanged();
  };
  const finish = async (t) => {
    setBusy(t.id);
    setTasks(list => list.map(x => (x.id === t.id ? { ...x, status: 'completed', date_completed: new Date().toISOString() } : x)));
    await completeTask({ task: t, completedBy: [myName || 'Someone'], userId: user?.id, teamId: activeTeamId, wasQueued: true });
    setBusy(null);
    toast('Nice — task completed');
  };
  const pause = async (t) => {
    setTasks(list => list.map(x => (x.id === t.id ? { ...x, status: 'open' } : x)));
    await supabase.from('tasks').update({ status: 'open', updated_at: new Date().toISOString() }).eq('id', t.id);
    tasksChanged();
  };
  const dequeue = async (q) => {
    setQueue(list => list.filter(x => x.id !== q.id));
    await supabase.from('queue').delete().eq('id', q.id);
    queueChanged();
  };

  // Drag to reorder "Up next".
  const [dragId, setDragId] = useState(null);
  const [drop, setDrop] = useState(null);
  const reorder = async (fromId, toId, after) => {
    const ids = upNext.map(x => x.q.id);
    const from = ids.indexOf(fromId);
    if (from < 0) return;
    ids.splice(from, 1);
    let to = ids.indexOf(toId);
    if (to < 0) return;
    if (after) to += 1;
    ids.splice(to, 0, fromId);
    const pos = new Map(ids.map((id, i) => [id, i + 1]));
    setQueue(list => [...list].map(q => (pos.has(q.id) ? { ...q, position: pos.get(q.id) } : q)).sort((a, b) => a.position - b.position));
    await Promise.all(ids.filter(id => !String(id).startsWith('tmp-')).map((id, i) => supabase.from('queue').update({ position: i + 1 }).eq('id', id)));
    queueChanged();
  };
  const dragProps = (q) => ({
    isDragging: dragId === q.id,
    dropClass: drop?.id === q.id ? (drop.after ? 'drop-after' : 'drop-before') : '',
    onDragStart: (e) => { setDragId(q.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', q.id); },
    onDragOver: (e) => {
      if (!dragId || dragId === q.id) return;
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      setDrop({ id: q.id, after: e.clientY > r.top + r.height / 2 });
    },
    onDrop: (e) => { e.preventDefault(); if (dragId && drop) reorder(dragId, drop.id, drop.after); setDragId(null); setDrop(null); },
    onDragEnd: () => { setDragId(null); setDrop(null); },
  });

  // ── All active tasks ──
  const shown = useMemo(() => {
    let list = active;
    if (statFilter === 'critical') list = list.filter(t => t.status === 'critical' || t.roi === 'critical');
    else if (statFilter) list = list.filter(t => t.status === statFilter);
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(t => [taskTitle(t), t.page, t.noticed_by, t.feedback].some(v => (v || '').toLowerCase().includes(q)));
    }
    return list;
  }, [active, statFilter, search]);

  const pickStat = (s) => {
    if (s.to) { navigate(s.to); return; }
    setStatFilter(f => (f === s.key ? null : s.key));
    setTimeout(() => tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  };
  const setGroup = (g) => { setGroupBy(g); try { localStorage.setItem('tf-dash-group', g); } catch { /* ignore */ } };

  const hasFocus = inProgress.length > 0 || upNext.length > 0;

  return (
    <LightboxCtx.Provider value={viewImages}>
    <div className="db">
      {gallery && (
        <Lightbox
          images={gallery.images}
          index={gallery.index}
          onIndex={(i) => setGallery(g => ({ ...g, index: i }))}
          onClose={() => setGallery(null)}
        />
      )}
      <TopBarPortal>
        <button type="button" className="btn btn-primary" onClick={() => openNewTask()}>
          <Icon name="plus" size={15} stroke={2.2} /><span className="hide-phone">New task</span><span className="show-phone">New</span>
        </button>
      </TopBarPortal>

      <div className="db-top">
        <section className="db-focus anim-rise">
          <div className="eyebrow">Current focus</div>
          {!hasFocus ? (
            <>
              <h1 className="db-headline">Nothing in focus yet.</h1>
              <p className="db-lede">Start a task or add one to your queue and it shows up here.</p>
            </>
          ) : (
            <>
              {inProgress.length > 0 ? (
                <div className="db-now stagger">
                  {inProgress.map(t => (
                    <div key={t.id} className="db-now-item" onContextMenu={(e) => openTaskMenu(e, t)}>
                      <span className="db-now-label"><span className="dot dot-in_progress dot-pulse" style={{ color: 'var(--st-inprogress)' }} />In progress</span>
                      <button type="button" className="db-headline db-headline-btn" onClick={() => openTask(t)}>{taskTitle(t)}</button>
                      <div className="db-now-foot">
                        <span className="db-now-hint t-3">Right-click for more</span>
                        <div className="db-now-actions">
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => pause(t)}>Pause</button>
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => finish(t)} disabled={busy === t.id}>
                            <Icon name="check" size={13} stroke={2.4} />Done
                          </button>
                        </div>
                      </div>
                      <FocusDetail t={t} onPatch={(patch) => setTasks(list => list.map(x => (x.id === t.id ? { ...x, ...patch } : x)))} />
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <h1 className="db-headline">Ready for the next one.</h1>
                  <p className="db-lede">Start whatever’s at the top of your queue.</p>
                </>
              )}
              {upNext.length > 0 && (
                <>
                  <div className="db-sub-head"><span className="eyebrow">Up next</span><span className="count">{upNext.length}</span></div>
                  <div className="db-flist stagger">
                    {upNext.map(({ q, t }, i) => (
                      <FocusRow
                        key={q.id} t={t} index={i + 1} drag={dragProps(q)}
                        actions={<>
                          <button type="button" className="btn btn-ghost btn-sm btn-icon db-x" onClick={() => dequeue(q)} title="Remove from queue" aria-label="Remove from queue">
                            <Icon name="x" size={13} />
                          </button>
                          <button type="button" className="btn" onClick={() => start(t)} disabled={busy === t.id}>Start</button>
                        </>}
                      />
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </section>

        <section className="db-month anim-rise" style={{ animationDelay: '60ms' }}>
          <div className="eyebrow">Completed in {format(month, 'MMMM')}</div>
          <div className="db-month-row">
            <span key={monthDone.length} className="db-big num">{monthDone.length}</span>
            <span className="db-alltime">{completed.length} all-time</span>
          </div>
          <MonthChart completed={monthDone} month={month} color={profile?.color} />
          <MonthInsights completed={completed} month={month} ready={fresh} />
          <div className="db-stats">
            {stats.map((s, i) => (
              <button
                key={s.key} type="button"
                className={`db-stat stat stat-btn ${statFilter === s.key ? 'is-on' : ''}`}
                onClick={() => pickStat(s)}
                style={{ animationDelay: `${120 + i * 30}ms` }}
              >
                <span key={s.n} className={`stat-num ${s.ok ? 't-ok' : ''}`}>{loading ? '–' : s.n}</span>
                <span className="stat-label">{s.label}</span>
              </button>
            ))}
          </div>
        </section>
      </div>

      <section className="db-all" ref={tableRef}>
        <div className="db-all-head">
          <h2 className="section-title">
            {statFilter ? `${stats.find(s => s.key === statFilter)?.label} tasks` : 'All active tasks'}
            {statFilter && (
              <button type="button" className="db-clear" onClick={() => setStatFilter(null)}>
                <Icon name="x" size={12} />Clear
              </button>
            )}
          </h2>
          <div className="toolbar">
            <SearchInput value={search} onChange={setSearch} placeholder="Search tasks" />
            <button ref={groupMenu.anchorRef} type="button" className="btn" onClick={groupMenu.toggle}>
              Group: {GROUPS.find(g => g.value === groupBy)?.label}
            </button>
            <Menu {...groupMenu.props} align="end" width={180}>
              {GROUPS.map(g => <MenuItem key={g.value} checked={groupBy === g.value} onClick={() => setGroup(g.value)}>{g.label}</MenuItem>)}
            </Menu>
          </div>
        </div>
        <TaskTable
          tasks={shown}
          users={users}
          groupBy={groupBy}
          loading={loading && !tasks.length}
          columns={['task', 'page', 'priority', 'noticed', 'posted']}
          empty={search ? 'No tasks match that search.' : 'No active tasks. Enjoy it.'}
        />
      </section>
    </div>
    </LightboxCtx.Provider>
  );
}
