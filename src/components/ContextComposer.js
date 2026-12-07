import React, { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import useDraft from '../lib/useDraft';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { Avatar, Icon, toast, fullName } from '../ui';
import { Tag, tagKey, TAG_COLORS, saveContextEntry } from './ContextSheet';

/**
 * The "Share something the team should know…" box at the top of the Context
 * board. It is one box the whole time: the top line is the post's title,
 * and clicking it unfolds the notes, tags and Post button underneath.
 * Clicking anywhere else folds it back up; whatever was typed stays as a
 * draft (lib/useDraft) until it's posted or discarded.
 *
 *   <ContextComposer ref={r} teamTags={tags} onPosted={(row) => …} />
 *   r.current.open() — unfold and focus it (the top-bar "New post" button)
 */
const ContextComposer = forwardRef(function ContextComposer({ teamTags = [], onPosted }, ref) {
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  const [open, setOpen] = useState(false);
  const [d, setD, draft] = useDraft('context:new', () => ({ subject: '', description: '', tags: [] }));
  const { subject, description, tags } = d;
  const set = (k) => (v) => setD(prev => ({ ...prev, [k]: typeof v === 'function' ? v(prev[k]) : v }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [newTag, setNewTag] = useState('');
  const [created, setCreated] = useState([]);
  const wrapRef = useRef(null);
  const titleRef = useRef(null);
  const bodyRef = useRef(null);

  const openUp = () => {
    setOpen(true);
    setTimeout(() => titleRef.current?.focus(), 20);
  };

  useImperativeHandle(ref, () => ({
    open: () => {
      wrapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      openUp();
    },
  }));

  // Click anywhere outside folds it up. A tag being typed is kept as a tag.
  // Menus and dialogs are portalled outside the box, so clicks there don't count.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrapRef.current?.contains(e.target)) return;
      if (e.target.closest?.('.menu, .dialog, .toast, .sheet')) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [open]);

  // The notes box grows with what's typed.
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(96, el.scrollHeight)}px`;
  }, [description, open]);

  const palette = useMemo(() => {
    const m = new Map();
    [...teamTags, ...created, ...tags].forEach(t => { if (!m.has(tagKey(t))) m.set(tagKey(t), t); });
    return [...m.values()];
  }, [teamTags, created, tags]);
  const hasTag = (t) => tags.some(x => tagKey(x) === tagKey(t));
  const toggleTag = (t) => set('tags')(list => (hasTag(t) ? list.filter(x => tagKey(x) !== tagKey(t)) : [...list, t]));

  const addTag = () => {
    const name = newTag.trim().slice(0, 32);
    if (!name) return;
    const existing = palette.find(t => tagKey(t) === name.toLowerCase());
    const tag = existing || { name, color: TAG_COLORS[palette.length % TAG_COLORS.length] };
    if (!existing) setCreated(c => [...c, tag]);
    if (!hasTag(tag)) set('tags')(list => [...list, tag]);
    setNewTag('');
  };

  const empty = !subject.trim() && !description.trim() && !tags.length;
  const discard = () => { draft.discard(); setOpen(false); setError(''); setNewTag(''); };

  const post = async () => {
    if (saving) return;
    if (!subject.trim()) { setError('Give it a title so people can find it.'); titleRef.current?.focus(); return; }
    setSaving(true);
    setError('');
    const { row, error: err, tagsDropped } = await saveContextEntry({
      entry: null, subject, description, tags, teamId: activeTeamId, userId: user?.id,
    });
    setSaving(false);
    if (err) { setError(err.message); return; }
    draft.discard();
    setOpen(false);
    setNewTag('');
    toast(tagsDropped && tags.length ? 'Posted without tags. Tags need the context migration first.' : 'Posted to the board');
    onPosted?.(row);
  };

  const onKeyDown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); post(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); e.target.blur?.(); }
  };

  return (
    <div
      ref={wrapRef}
      className={`ctxb-composer anim-rise ${open ? 'is-open' : ''} ${!open && !empty ? 'has-draft' : ''}`}
      onKeyDown={onKeyDown}
      onClick={() => { if (!open) openUp(); }}
    >
      <div className="ctxb-compose-head">
        <Avatar person={profile || null} name={fullName(profile) || 'You'} size={36} />
        <input
          ref={titleRef}
          className="ctxb-compose-title"
          placeholder={open ? 'Title, e.g. Captcha on contact forms' : 'Share something the team should know…'}
          value={subject}
          maxLength={200}
          onFocus={() => { if (!open) setOpen(true); }}
          onChange={(e) => { set('subject')(e.target.value); if (error) setError(''); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); bodyRef.current?.focus(); } }}
        />
        {!open && !empty && <span className="ctxb-compose-draft">Draft</span>}
        <button
          type="button"
          className="btn btn-primary btn-sm ctxb-compose-quick"
          tabIndex={open ? -1 : 0}
          aria-hidden={open}
          onClick={(e) => { e.stopPropagation(); openUp(); }}
        >
          Post
        </button>
      </div>

      {/* Folds open with a grid-row transition (0fr → 1fr), so the height
          animates to whatever the content needs. */}
      <div className="ctxb-compose-more" aria-hidden={!open} inert={open ? undefined : ''}>
        <div className="ctxb-compose-inner">
          <textarea
            ref={bodyRef}
            className="ctxb-compose-body"
            placeholder="What should the team know? Where it lives, how it works, why it was done this way…"
            value={description}
            onChange={(e) => set('description')(e.target.value)}
          />

          <div className="ctxb-compose-tags">
            {palette.map(t => {
              const on = hasTag(t);
              return (
                <button key={tagKey(t)} type="button" className={`ctxb-compose-tag ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => toggleTag(t)}>
                  <Tag tag={t} />
                  {on && <Icon name="check" size={12} stroke={2.8} />}
                </button>
              );
            })}
            <span className="ctxb-compose-newtag">
              <Icon name="tag" size={13} />
              <input
                placeholder="Add tag"
                value={newTag}
                maxLength={32}
                onChange={(e) => setNewTag(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); addTag(); } }}
                onBlur={addTag}
              />
            </span>
          </div>

          {error && <p className="notice notice-error ctxb-compose-error"><Icon name="alert" size={15} />{error}</p>}

          <div className="ctxb-compose-foot">
            <span className="t-4 ctxb-compose-hint">Ctrl + Enter to post · Esc or click away to fold it up (your text stays)</span>
            <span className="spacer" />
            <button type="button" className="btn btn-ghost" onClick={(e) => { e.stopPropagation(); if (empty) setOpen(false); else discard(); }} disabled={saving}>
              {empty ? 'Close' : 'Discard'}
            </button>
            <button type="button" className="btn btn-primary" onClick={post} disabled={saving || !subject.trim()}>
              {saving ? <span className="spinner" /> : 'Post'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

export default ContextComposer;
