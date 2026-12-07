import React, { useEffect, useMemo, useRef, useState } from 'react';
import useDraft from '../lib/useDraft';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { Sheet, SheetLabel, Icon, toast } from '../ui';
import './ContextSheet.css';

// Fired after any context save/delete so an open Context page refreshes
// without waiting on realtime. detail: { id } of the entry that changed.
export const CONTEXT_CHANGED = 'context-changed';

// ── Tags ─────────────────────────────────────────────────────────
// Free-text, team-wide labels ("Dev only", "Live", "Plugin"). They live on
// each entry as context_entries.tags = [{ name, color }]; the team's palette
// is simply every distinct tag across its entries.
export const TAG_COLORS = ['yellow', 'blue', 'green', 'red', 'purple', 'pink', 'gray'];

export const tagKey = (t) => (t?.name || '').trim().toLowerCase();

export function tagsOf(entry) {
  const raw = entry?.tags;
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  raw.forEach(t => {
    const name = typeof t?.name === 'string' ? t.name.trim() : '';
    if (!name || seen.has(name.toLowerCase())) return;
    seen.add(name.toLowerCase());
    out.push({ name, color: TAG_COLORS.includes(t.color) ? t.color : 'gray' });
  });
  return out;
}

export function teamTagsFrom(entries = []) {
  const m = new Map();
  entries.forEach(e => tagsOf(e).forEach(t => { if (!m.has(tagKey(t))) m.set(tagKey(t), t); }));
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function Tag({ tag, className = '' }) {
  return <span className={`tag tag-${tag.color || 'gray'} ${className}`}>{tag.name}</span>;
}

// PostgREST answers PGRST204 ("could not find the 'tags' column … in the
// schema cache") until supabase sql/context.sql has run; Postgres itself says
// 42703. Either way: save without tags rather than lose the entry.
export function isMissingTagsColumn(err) {
  const msg = err?.message || '';
  return /tags/i.test(msg) && (err.code === 'PGRST204' || err.code === '42703' || /column|schema cache/i.test(msg));
}

/**
 * Insert (entry null) or update a context entry. If the tags column hasn't
 * been migrated yet, it saves without tags. Returns { row, error, tagsDropped }
 * and tells any open Context page it changed.
 */
export async function saveContextEntry({ entry, subject, description, tags, teamId, userId }) {
  const editing = !!entry?.id;
  const base = {
    subject: subject.trim(),
    description: description.trim(),
    updated_at: new Date().toISOString(),
  };
  const run = (payload) => (editing
    ? supabase.from('context_entries').update(payload).eq('id', entry.id).select().maybeSingle()
    : supabase.from('context_entries').insert({ ...payload, team_id: teamId, created_by: userId }).select().maybeSingle());

  let { data, error } = await run({ ...base, tags });
  let tagsDropped = false;
  if (error && isMissingTagsColumn(error)) {
    ({ data, error } = await run(base));
    tagsDropped = true;
  }
  if (error) return { error };
  const row = data || { ...entry, ...base };
  window.dispatchEvent(new CustomEvent(CONTEXT_CHANGED, { detail: { id: row.id } }));
  return { row, tagsDropped };
}

/**
 * Add / edit a context entry in a side sheet. Used for edits on the Context
 * page and by the app-wide
 * "Save context" (QuickContext), so both look and save the same way.
 *
 *   <ContextSheet entry={entry|null} teamTags={tags?}
 *                 onClose={…} onSaved={(row) => …} onView={(row) => …} />
 *
 * `teamTags` are loaded here when the caller doesn't pass them.
 * `onView`, when given, adds a "View" action to the saved toast.
 */

export default function ContextSheet({ entry = null, teamTags: tagsProp, onClose, onSaved, onView }) {
  const { user } = useAuth();
  const { activeTeamId } = useTeam();
  const editing = !!entry?.id;

  // Kept as a draft until it saves (lib/useDraft); an edit's draft is tied to
  // the entry's updated_at.
  const [d, setD, draft] = useDraft(
    entry?.id ? `context:${entry.id}` : 'context:new',
    () => ({
      subject: entry?.subject || '',
      description: entry?.description || '',
      tags: tagsOf(entry),
    }),
    { version: entry?.id ? (entry.updated_at || null) : null },
  );
  const field = (k) => (v) => setD(prev => ({ ...prev, [k]: typeof v === 'function' ? v(prev[k]) : v }));
  const { subject, description, tags } = d;
  const setSubject = field('subject');
  const setDescription = field('description');
  const setTags = field('tags');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [shake, setShake] = useState(0);

  const [loadedTags, setLoadedTags] = useState(null);
  const [tagsSupported, setTagsSupported] = useState(true);
  const [created, setCreated] = useState([]); // tags made in this sheet

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState('yellow');
  const newInput = useRef(null);
  const bodyRef = useRef(null);

  // Only fetch what the caller didn't hand us.
  useEffect(() => {
    if (!activeTeamId || tagsProp) return undefined;
    let alive = true;
    (async () => {
      const t = await supabase.from('context_entries').select('tags').eq('team_id', activeTeamId);
      if (!alive) return;
      if (t.error) { setLoadedTags([]); if (isMissingTagsColumn(t.error)) setTagsSupported(false); }
      else setLoadedTags(teamTagsFrom(t.data || []));
    })();
    return () => { alive = false; };
  }, [activeTeamId, tagsProp]);

  const teamTags = useMemo(() => tagsProp || loadedTags || [], [tagsProp, loadedTags]);

  // Palette = the team's tags + whatever this entry already has + new ones.
  const palette = useMemo(() => {
    const m = new Map();
    [...teamTags, ...tagsOf(entry), ...created].forEach(t => { if (!m.has(tagKey(t))) m.set(tagKey(t), t); });
    return [...m.values()];
  }, [teamTags, entry, created]);


  const hasTag = (t) => tags.some(x => tagKey(x) === tagKey(t));
  const toggleTag = (t) => setTags(list => (hasTag(t) ? list.filter(x => tagKey(x) !== tagKey(t)) : [...list, t]));

  const addTag = () => {
    const name = newName.trim().slice(0, 32);
    if (!name) return;
    const existing = palette.find(t => tagKey(t) === name.toLowerCase());
    const tag = existing || { name, color: newColor };
    if (!existing) setCreated(c => [...c, tag]);
    if (!hasTag(tag)) setTags(list => [...list, tag]);
    setNewName('');
    setCreating(false);
  };

  const save = async () => {
    if (saving) return;
    if (!subject.trim()) { setError('Give it a subject so you can find it again.'); setShake(s => s + 1); return; }
    setSaving(true);
    setError('');
    const { row, error: err, tagsDropped } = await saveContextEntry({
      entry, subject, description, tags, teamId: activeTeamId, userId: user?.id,
    });
    setSaving(false);
    if (err) { setError(err.message); setShake(s => s + 1); return; }

    draft.clear();
    if (tagsDropped && tags.length) {
      toast('Saved without tags. Tags need the context migration first.', { icon: 'alert', duration: 6000 });
    } else {
      toast(editing ? 'Post updated' : 'Posted to the board', onView && row.id ? { action: { label: 'View', onClick: () => onView(row) } } : {});
    }
    onSaved?.(row);
    onClose?.();
  };

  const note = tags.length ? `${tags.length} tag${tags.length === 1 ? '' : 's'}` : 'No tags';

  const aside = (
    <>
      <section className="cs-section">
        <SheetLabel sub="Team-wide labels, e.g. Dev only or Live">Tags</SheetLabel>
        {!tagsSupported && (
          <p className="notice cs-tags-note"><Icon name="info" size={15} />Tags will save once the context migration has run.</p>
        )}
        <div className="chip-row cs-tags">
          {palette.map(t => {
            const on = hasTag(t);
            const isNew = created.some(c => tagKey(c) === tagKey(t));
            return (
              <button
                key={tagKey(t)}
                type="button"
                className={`chip-toggle cs-tag ${on ? 'is-on' : ''} ${isNew ? 'cs-tag-new' : ''}`}
                aria-pressed={on}
                onClick={() => toggleTag(t)}
              >
                <span className={`cs-swatch-dot tag-${t.color}`} aria-hidden="true" />
                {t.name}
                {on && <Icon name="check" size={13} className="cs-tag-check" />}
              </button>
            );
          })}
          {!creating && (
            <button
              type="button"
              className="chip-toggle is-dashed cs-tag"
              onClick={() => { setCreating(true); setTimeout(() => newInput.current?.focus(), 0); }}
            >
              <Icon name="plus" size={13} />New tag
            </button>
          )}
        </div>

        {creating && (
          <div className="cs-newtag anim-pop">
            <div className="cs-newtag-row">
              <input
                ref={newInput}
                className="input input-sm"
                placeholder="Tag name"
                value={newName}
                maxLength={32}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); addTag(); }
                  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setCreating(false); setNewName(''); }
                }}
              />
              <span className="cs-newtag-preview">
                <Tag key={newColor} tag={{ name: newName.trim() || 'Preview', color: newColor }} className="anim-pop" />
              </span>
            </div>
            <div className="cs-newtag-row">
              <div className="cs-swatches" role="radiogroup" aria-label="Tag colour">
                {TAG_COLORS.map(c => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={newColor === c}
                    aria-label={c}
                    title={c}
                    className={`cs-swatch tag-${c} ${newColor === c ? 'is-on' : ''}`}
                    onClick={() => setNewColor(c)}
                  />
                ))}
              </div>
              <span className="spacer" />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setCreating(false); setNewName(''); }}>Cancel</button>
              <button type="button" className="btn btn-primary btn-sm" onClick={addTag} disabled={!newName.trim()}>Add tag</button>
            </div>
          </div>
        )}
      </section>
    </>
  );

  return (
    <Sheet
      eyebrow={editing ? 'Edit post' : 'New post'}
      onClose={onClose}
      onSubmit={save}
      mainClassName="cs-main"
      aside={aside}
      footer={(
        <>
          <span key={note} className="sheet-foot-note cs-note">{note}</span>
          <span className="spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !subject.trim()}>
            {saving ? <span className="spinner" /> : (editing ? 'Save changes' : 'Post')}
            {!saving && <span className="kbd">⌘↵</span>}
          </button>
        </>
      )}
    >
      <input
        className="title-input"
        autoFocus
        placeholder="Title, e.g. Captcha on contact forms"
        value={subject}
        maxLength={200}
        onChange={(e) => { setSubject(e.target.value); if (error) setError(''); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); bodyRef.current?.focus(); } }}
      />
      <p className="cs-hint">Write what you'd want to read back later.</p>
      <textarea
        ref={bodyRef}
        className="body-input cs-body"
        placeholder={'It\'s an Elementor add-on called X, configured under Settings → Forms. The site key lives in wp-config.'}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      {error && <p key={shake} className="notice notice-error wiggle cs-error"><Icon name="alert" size={15} />{error}</p>}
    </Sheet>
  );
}
