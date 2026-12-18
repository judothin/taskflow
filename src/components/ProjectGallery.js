import React, { useCallback, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { taskTitle } from '../lib/taskText';
import { asSubtasks, subtaskProgress } from '../lib/subtasks';
import { openTask, openTaskMenu, openNewTask, openSections } from '../lib/events';
import { useProjectSections, sectionOf, sectionColor } from '../lib/sections';
import { useTaskOrder, inTaskOrder } from '../lib/taskOrder';
import { useCommentImages, taskImageOf } from '../lib/taskImages';
import { thumbUrl, thumbWidth, thumbFailed, useThumbsWorking } from '../lib/thumbs';
import { assigneesOf } from '../lib/assignees';
import { Avatar, Icon, shortDate } from '../ui';
import TaskDots from './TaskDots';

import { useMoveTask } from './ProjectBoard';
import { pointerDrag, noNativeDrag } from '../lib/sortable';
import './ProjectGallery.css';

// ============================================================
// A project's Gallery view, for projects that are mostly pictures (image
// acquisition, moodboards, shoots). Each section is a band down the page
// with its tasks as same-size photo tiles in a wrapping grid, so there's
// no sideways scrolling. Click a band's header to fold it (empty ones
// start folded); drag a tile onto another band to move it there.
// ============================================================

const TILE = 230; // roughly how wide a tile is drawn, for picking image sizes

/** Which sections you've folded, per project, in this browser. */
function useFolded(projectId) {
  const key = `tf-gallery-folded:${projectId}`;
  const [folded, setFolded] = useState(() => {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
  });
  const toggle = useCallback((sec, now) => {
    setFolded(f => {
      const next = { ...f, [sec]: !now };
      try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, [key]);
  return [folded, toggle];
}

function TileImage({ url }) {
  useThumbsWorking();
  const [failed, setFailed] = useState(false);
  const [gone, setGone] = useState(false);
  if (gone) return <span className="pg-noimg"><Icon name="image" size={22} /></span>;
  const src = failed ? url : thumbUrl(url, thumbWidth(TILE));
  return (
    <img
      src={src} alt="" loading="lazy" decoding="async" draggable={false}
      onError={() => {
        if (src !== url && !failed) { setFailed(true); thumbFailed(); return; }
        setGone(true);
      }}
    />
  );
}

function Tile({ t, img, users, onGrab, dragging }) {
  const { done, total } = subtaskProgress(asSubtasks(t.subtasks));
  const people = assigneesOf(t).map(id => users.find(u => u.id === id)).filter(Boolean);
  return (
    <div
      className={`pg-tile ${img ? '' : 'is-plain'} ${dragging ? 'is-dragging' : ''}`}
      data-task-id={t.id}
      role="button"
      tabIndex={0}
      data-drag-handle=""
      onPointerDown={(e) => onGrab(e, t)}
      onDragStart={noNativeDrag}
      onClick={() => openTask(t)}
      onKeyDown={(e) => { if (e.key === 'Enter') openTask(t); }}
      onContextMenu={(e) => openTaskMenu(e, t)}
      title={taskTitle(t)}
    >
      <span className="pg-img">{img ? <TileImage url={img} /> : <span className="pg-noimg"><Icon name="image" size={22} /></span>}</span>
      <span className="pg-info">
        <span className="pg-title">{taskTitle(t)}</span>
        <span className="pg-meta">
          {people.slice(0, 3).map(u => <Avatar key={u.id} person={u} size={18} />)}
          {t.due_date && <span className="pg-due"><Icon name="calendar" size={11} />{shortDate(t.due_date)}</span>}
          <span className="spacer" />
          {total > 0 && <span className="pg-subs mono">{done}/{total}</span>}
          <TaskDots />
        </span>
      </span>
    </div>
  );
}

export default function ProjectGallery({ tasks, users, loading, onPatch, projectId }) {
  const { sections, columns, canEdit } = useProjectSections(projectId);
  const { user } = useAuth();
  const orders = useTaskOrder(user?.id);
  const move = useMoveTask(tasks, onPatch);
  const [folded, toggleFold] = useFolded(projectId);
  const [dragId, setDragId] = useState(null);
  const [over, setOver] = useState(null);

  const bySec = useMemo(() => {
    const m = Object.fromEntries(columns.map(c => [c.key, []]));
    tasks.forEach(t => { if (t.status !== 'completed') m[sectionOf(t, sections)]?.push(t); });
    Object.values(m).forEach(list => list.sort((a, b) => new Date(b.date_received || 0) - new Date(a.date_received || 0)));
    Object.keys(m).forEach(k => { m[k] = inTaskOrder(m[k], orders[projectId]); });
    return m;
  }, [tasks, columns, sections, orders, projectId]);

  const open = useMemo(() => tasks.filter(t => t.status !== 'completed'), [tasks]);
  const commentImages = useCommentImages(open);

  // Press and move a tile (lib/sortable's pointerDrag), let go on a section.
  const sectionAt = (x, y) => document.elementsFromPoint(x, y)
    .map(n => n.closest?.('[data-pg-zone]')).find(Boolean)?.getAttribute('data-pg-zone') ?? null;
  const onGrab = (e, t) => pointerDrag(e, {
    el: e.currentTarget,
    onStart: () => setDragId(t.id),
    onMove: (x, y) => { const k = sectionAt(x, y); setOver(o => (o === k ? o : k)); },
    onEnd: (x, y, cancel) => {
      const k = cancel ? null : sectionAt(x, y);
      setDragId(null); setOver(null);
      if (k != null) move(t.id, k);
    },
  });
  const zone = (key) => ({ 'data-pg-zone': key });

  if (loading) {
    return (
      <div className="pg">
        {[0, 1].map(i => (
          <section key={i} className="pg-sec">
            <div className="pg-head"><span className="skel" style={{ width: 120, height: 14 }} /></div>
            <div className="pg-grid">{[0, 1, 2, 3, 4].map(j => <div key={j} className="skel pg-skel" />)}</div>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className={`pg ${dragId ? 'is-dragging' : ''}`}>
      {columns.map((c, ci) => {
        const list = bySec[c.key] || [];
        // Folded if you folded it; otherwise empty sections start folded.
        const isFolded = folded[c.key] ?? !list.length;
        const showOpen = !isFolded || over === c.key;
        return (
          <section
            key={c.key}
            className={`pg-sec ${showOpen ? '' : 'is-folded'} ${over === c.key ? 'is-over' : ''}`}
            style={{ '--c': sectionColor(c), animationDelay: `${Math.min(ci, 8) * 35}ms` }}
            {...zone(c.key)}
          >
            <header className="pg-head">
              <button type="button" className="pg-fold" onClick={() => toggleFold(c.key, isFolded)} aria-expanded={!isFolded}>
                <Icon name="chevronDown" size={14} className="pg-chev" />
                <span className="dot dot-sec" style={{ '--c': sectionColor(c) }} />
                <span className="pg-name">{c.label}</span>
                <span className="pg-count">{list.length}</span>
              </button>
              {c.key === 'review' && <span className="t-4 pg-hint">Drop a task here to send it for review</span>}
              <span className="spacer" />
              {c.key !== 'review' && (
                <>
                  <button type="button" className="btn btn-ghost btn-icon btn-sm pg-more" onClick={() => openSections(projectId, c.key)} title={canEdit ? `Edit ${c.label}` : 'Reorder sections'} aria-label={`Edit section ${c.label}`}>
                    <Icon name="more" size={14} />
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm pg-add" onClick={() => openNewTask({ status: c.key, project_id: projectId })}>
                    <Icon name="plus" size={14} />Add
                  </button>
                </>
              )}
            </header>
            {showOpen && (
              <div className="pg-grid">
                {list.map(t => (
                  <Tile
                    key={t.id} t={t} users={users} img={taskImageOf(t, commentImages)}
                    onGrab={onGrab} dragging={dragId === t.id}
                  />
                ))}
                {!list.length && <p className="pg-empty t-4">{over === c.key ? `Drop to move it to ${c.label}` : 'Nothing here yet.'}</p>}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
