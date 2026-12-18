import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toggleFold, withClass } from '../lib/fold';
import { useSearchParams } from 'react-router-dom';
import { formatDistanceToNowStrict, differenceInDays } from 'date-fns';
import { supabase } from '../lib/supabase';
import { useTeam } from '../context/TeamContext';
import { TopBarPortal } from '../context/HeaderActionsContext';
import { fetchTeamMembers } from '../lib/teams';
import useIsPhone from '../lib/useIsPhone';
import { searchRank } from '../lib/fuzzySearch';
import { openContextMenu, copyText } from '../lib/events';
import {
  Avatar, Icon, Menu, MenuItem, MenuSep, useMenu, ConfirmDialog, Empty, SearchInput, toast, shortDate, fullName,
} from '../ui';
import ContextSheet, { CONTEXT_CHANGED, Tag, tagsOf, tagKey, teamTagsFrom } from '../components/ContextSheet';
import ContextComposer from '../components/ContextComposer';
import { GalleryDialog, GalleryCard, InspoBoard, isGallery } from '../components/InspoGallery';
import './Context.css';
import { peek, fetchInto } from '../lib/instant';
import { cachedTeamMembers } from '../lib/teams';

// Context — the team's board. Each entry is a post: who wrote it, when, a
// title, the notes themselves and team-wide tags. Newest activity first.

export { ContextSheet };

const LONG = 320; // characters before a post folds behind "Show more"
const COL_MIN = 300; // narrowest a board column gets
const COL_GAP = 16;

function when(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return differenceInDays(new Date(), d) >= 7 ? shortDate(iso) : formatDistanceToNowStrict(d, { addSuffix: true });
}

function Post({ entry, author, flash, onEdit, onDelete, onTag, activeTags, onOpenGallery }) {
  const menu = useMenu();
  const [open, setOpen] = useState(false);
  const bodyRef = useRef(null);
  const fold = () => toggleFold(bodyRef.current, open, setOpen, { closed: withClass('is-folded') });
  const tags = tagsOf(entry);
  const gallery = isGallery(entry);
  const text = entry.description || '';
  const long = text.length > LONG || text.split(/\n+/).filter(s => s.trim()).length > 5;
  const paragraphs = text.split(/\n+/).filter(s => s.trim());
  const edited = entry.updated_at && entry.created_at
    && new Date(entry.updated_at) - new Date(entry.created_at) > 60 * 1000;
  const name = author ? fullName(author) : 'Someone';

  const copyLink = () => copyText(`${window.location.origin}/context?id=${entry.id}`, 'Link copied');

  const onMenu = (e) => openContextMenu(e, {
    title: entry.subject,
    sub: `${name} · ${when(entry.created_at || entry.updated_at)}`,
    items: [
      gallery && { icon: 'image', label: 'Open gallery', onClick: onOpenGallery },
      { icon: 'edit', label: 'Edit', onClick: onEdit },
      long && { icon: open ? 'chevronUp' : 'chevronDown', label: open ? 'Show less' : 'Show more', onClick: fold },
      '-',
      { icon: 'link', label: 'Copy link', onClick: copyLink },
      { icon: 'copy', label: 'Copy text', onClick: () => copyText(`${entry.subject}\n\n${text}`.trim()) },
      ...tags.map(t => ({
        icon: 'tag',
        label: activeTags.includes(tagKey(t)) ? `Stop filtering by ${t.name}` : `Only show ${t.name}`,
        onClick: () => onTag(tagKey(t)),
      })),
      '-',
      { icon: 'trash', label: 'Delete', danger: true, onClick: onDelete },
    ],
  });

  return (
    <article id={`ctx-${entry.id}`} className={`ctxb-post ${flash ? 'is-flash' : ''}`} onContextMenu={onMenu}>
      <header className="ctxb-post-head">
        <Avatar person={author || null} name={name} size={36} />
        <div className="ctxb-byline">
          <span className="ctxb-author truncate">{name}</span>
          <span className="ctxb-when" title={new Date(entry.created_at || entry.updated_at).toLocaleString()}>
            {when(entry.created_at || entry.updated_at)}
            {edited && <span className="t-4"> · edited {when(entry.updated_at)}</span>}
          </span>
        </div>
        <button
          type="button"
          ref={menu.anchorRef}
          className="btn btn-ghost btn-sm btn-icon ctxb-more"
          onClick={menu.toggle}
          aria-label="Post actions"
          aria-haspopup="menu"
          aria-expanded={menu.open}
        >
          <Icon name="more" size={16} />
        </button>
        <Menu {...menu.props} align="end">
          <MenuItem icon="edit" onClick={onEdit}>Edit</MenuItem>
          <MenuItem icon="link" onClick={copyLink}>Copy link</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" danger onClick={onDelete}>Delete</MenuItem>
        </Menu>
      </header>

      <h2 className="ctxb-title">{entry.subject}</h2>
      {gallery && <GalleryCard entry={entry} onOpen={onOpenGallery} />}

      {paragraphs.length > 0 && (
        <div ref={bodyRef} className={`ctxb-body ${long && !open ? 'is-folded' : ''}`}>
          {paragraphs.map((p, i) => <p key={i}>{p}</p>)}
        </div>
      )}
      {long && (
        <button type="button" className="btn-link ctxb-toggle" onClick={fold}>
          {open ? 'Show less' : 'Show more'}
        </button>
      )}

      {tags.length > 0 && (
        <div className="ctxb-tags">
          {tags.map(t => (
            <button
              key={tagKey(t)}
              type="button"
              className={`ctxb-tag ${activeTags.includes(tagKey(t)) ? 'is-on' : ''}`}
              onClick={() => onTag(tagKey(t))}
              title={`Show posts tagged ${t.name}`}
            >
              <Tag tag={t} />
            </button>
          ))}
        </div>
      )}
    </article>
  );
}

/** Spread posts across as many columns as fit, left to right, like a board. */
function Board({ children }) {
  const ref = useRef(null);
  const [cols, setCols] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => setCols(Math.max(1, Math.min(4, Math.floor((el.clientWidth + COL_GAP) / (COL_MIN + COL_GAP)))));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const items = React.Children.toArray(children);
  const columns = Array.from({ length: cols }, (_, c) => items.filter((_, i) => i % cols === c));
  return (
    <div ref={ref} className="ctxb-board">
      {columns.map((col, i) => <div key={i} className="ctxb-board-col stagger">{col}</div>)}
    </div>
  );
}

export const contextKey = (teamId) => teamId && `context:${teamId}`;
export async function fetchContextEntries(teamId) {
  const { data, error } = await supabase.from('context_entries').select('*')
    .eq('team_id', teamId).order('updated_at', { ascending: false });
  if (error) throw new Error(error.message);
  return data || [];
}

export default function Context() {
  const { activeTeamId } = useTeam();
  const isPhone = useIsPhone();
  const [params, setParams] = useSearchParams();

  const [entries, setEntries] = useState(() => peek(contextKey(activeTeamId)) || []);
  const [members, setMembers] = useState(() => cachedTeamMembers(activeTeamId));
  const [loading, setLoading] = useState(() => !peek(contextKey(activeTeamId)));
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [activeTags, setActiveTags] = useState([]);
  const [sheet, setSheet] = useState(null); // null | { entry }
  const [gallerySheet, setGallerySheet] = useState(null); // null | { entry: entry|null }
  const [boardId, setBoardId] = useState(null); // gallery open as a board
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [flashId, setFlashId] = useState(null);
  const searchRef = useRef(null);
  const composerRef = useRef(null);

  const load = useCallback(async () => {
    if (!activeTeamId) { setEntries([]); setLoading(false); return; }
    let error = null;
    const [data, people] = await Promise.all([
      fetchInto(contextKey(activeTeamId), () => fetchContextEntries(activeTeamId)).catch((e) => { error = e; return null; }),
      fetchTeamMembers(activeTeamId),
    ]);
    setLoadError(error ? error.message : '');
    if (!error) setEntries(data || []);
    setMembers(people || []);
    setLoading(false);
  }, [activeTeamId]);

  useEffect(() => {
    const had = peek(contextKey(activeTeamId));
    if (had) { setEntries(had); setLoading(false); } else setLoading(true);
    load();
  }, [load, activeTeamId]);

  // Saves from the sheet here or from the app-wide quick add.
  useEffect(() => {
    const handler = (e) => { load(); if (e.detail?.id) setFlashId(e.detail.id); };
    window.addEventListener(CONTEXT_CHANGED, handler);
    return () => window.removeEventListener(CONTEXT_CHANGED, handler);
  }, [load]);

  // A shared link or "View" from the quick-add toast lands here with ?id=.
  const urlId = params.get('id');
  useEffect(() => {
    if (!urlId || loading) return;
    setFlashId(urlId);
    const p = new URLSearchParams(params); p.delete('id'); setParams(p, { replace: true });
  }, [urlId, loading, params, setParams]);

  // Scroll the highlighted post into view, then let the highlight fade.
  useEffect(() => {
    if (!flashId || loading) return undefined;
    const t1 = setTimeout(() => document.getElementById(`ctx-${flashId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
    const t2 = setTimeout(() => setFlashId(null), 2400);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [flashId, loading, entries]);

  const byId = useMemo(() => new Map(members.map(m => [m.id, m])), [members]);
  const boardEntry = boardId ? entries.find(e => e.id === boardId) : null;
  const teamTags = useMemo(() => teamTagsFrom(entries), [entries]);
  const tagCounts = useMemo(() => {
    const m = new Map();
    entries.forEach(e => tagsOf(e).forEach(t => m.set(tagKey(t), (m.get(tagKey(t)) || 0) + 1)));
    return m;
  }, [entries]);

  // Drop filters for tags that no longer exist on any entry.
  useEffect(() => {
    setActiveTags(list => {
      const next = list.filter(k => tagCounts.has(k));
      return next.length === list.length ? list : next;
    });
  }, [tagCounts]);

  const filtered = useMemo(() => {
    const byTag = activeTags.length
      ? entries.filter(e => tagsOf(e).some(t => activeTags.includes(tagKey(t))))
      : entries;
    return searchRank(byTag, search, e => [
      { text: e.subject, weight: 3 },
      { text: tagsOf(e).map(t => t.name).join(' '), weight: 2 },
      { text: e.description, weight: 1 },
      { text: byId.get(e.created_by) ? fullName(byId.get(e.created_by)) : '', weight: 1 },
    ]);
  }, [entries, activeTags, search, byId]);

  const toggleTagFilter = (k) => setActiveTags(list => (list.includes(k) ? list.filter(x => x !== k) : [...list, k]));

  const remove = async () => {
    const entry = confirmDelete;
    if (!entry) return;
    setDeleting(true);
    const { error } = await supabase.from('context_entries').delete().eq('id', entry.id);
    setDeleting(false);
    setConfirmDelete(null);
    if (error) { toast(error.message, { icon: 'alert' }); return; }
    setEntries(list => list.filter(e => e.id !== entry.id));
    toast('Post deleted', {
      action: {
        label: 'Undo',
        onClick: async () => {
          const { error: err } = await supabase.from('context_entries').insert(entry);
          if (err) { toast(err.message, { icon: 'alert' }); return; }
          setFlashId(entry.id);
          load();
        },
      },
    });
  };

  const topBar = (
    <TopBarPortal>
      {!isPhone && (
        <SearchInput inputRef={searchRef} value={search} onChange={setSearch} placeholder="Search the board" className="ctx-topsearch" />
      )}
      <button type="button" className="btn" onClick={() => setGallerySheet({ entry: null })} disabled={!activeTeamId}>
        <Icon name="image" size={15} />{isPhone ? 'Gallery' : 'New gallery'}
      </button>
      <button type="button" className="btn btn-primary" onClick={() => composerRef.current?.open()} disabled={!activeTeamId}>
        <Icon name="plus" size={15} />{isPhone ? 'Post' : 'New post'}
      </button>
    </TopBarPortal>
  );

  if (!activeTeamId) {
    return (
      <div className="ctxb">
        {topBar}
        <Empty icon="users" title="No team yet">Join or create a team to use the board.</Empty>
      </div>
    );
  }

  const filtering = !!(search || activeTags.length);

  return (
    <div className="ctxb">
      {topBar}

      <div className="ctxb-col">
        <header className="ctxb-head anim-rise">
          <div className="eyebrow">Team board</div>
          <h1 className="page-title">Context</h1>
          <p className="ctxb-sub">
            {loading ? 'Loading…' : (
              <><span key={entries.length} className="bump">{entries.length}</span> post{entries.length === 1 ? '' : 's'}. How things are built, where they live, and why.</>
            )}
          </p>
          {isPhone && (
            <SearchInput value={search} onChange={setSearch} placeholder="Search the board" className="ctxb-phone-search" />
          )}
        </header>

        <ContextComposer ref={composerRef} teamTags={teamTags} onPosted={(row) => { if (row?.id) setFlashId(row.id); }} />

        {teamTags.length > 0 && (
          <div className="ctxb-filters anim-rise" role="group" aria-label="Filter by tag">
            {teamTags.map(t => {
              const k = tagKey(t);
              const on = activeTags.includes(k);
              return (
                <button
                  key={k}
                  type="button"
                  className={`chip-toggle ctx-filter ${on ? 'is-on' : ''}`}
                  aria-pressed={on}
                  onClick={() => toggleTagFilter(k)}
                >
                  <span className={`ctx-swatch tag-${t.color}`} aria-hidden="true" />
                  {t.name}
                  <span className="ctx-filter-n mono">{tagCounts.get(k) || 0}</span>
                </button>
              );
            })}
            {activeTags.length > 0 && (
              <button type="button" className="btn btn-ghost btn-sm ctx-filter-clear" onClick={() => setActiveTags([])}>Clear</button>
            )}
          </div>
        )}

        {loadError && <p className="notice notice-error ctxb-error"><Icon name="alert" size={15} />{loadError}</p>}

        {loading ? (
          <div className="ctxb-board ctxb-board-skel">
            {[0, 1, 2].map(i => (
              <div key={i} className="ctxb-post">
                <div className="ctxb-post-head">
                  <span className="skel" style={{ width: 36, height: 36, borderRadius: '50%' }} />
                  <span className="skel skel-line" style={{ width: 140 }} />
                </div>
                <span className="skel" style={{ width: '55%', height: 22, display: 'block', marginTop: 16 }} />
                <span className="skel skel-line" style={{ width: '90%', display: 'block', marginTop: 14 }} />
                <span className="skel skel-line" style={{ width: '70%', display: 'block', marginTop: 10 }} />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="anim-fade ctxb-empty">
            {filtering ? (
              <Empty
                icon="search"
                title="Nothing matches"
                action={<button type="button" className="btn btn-sm" onClick={() => { setSearch(''); setActiveTags([]); }}>Clear filters</button>}
              >
                {search ? <>No posts match “{search}”.</> : 'No posts have those tags.'}
              </Empty>
            ) : (
              <Empty
                icon="book"
                title="The board is empty"
                action={<button type="button" className="btn btn-primary btn-sm" onClick={() => composerRef.current?.open()}><Icon name="plus" size={13} />Write the first post</button>}
              >
                Where something lives, which plugin controls what, why a decision was made.
              </Empty>
            )}
          </div>
        ) : (
          <Board>
            {filtered.map(e => (
              <Post
                key={e.id}
                entry={e}
                author={byId.get(e.created_by)}
                flash={flashId === e.id}
                activeTags={activeTags}
                onTag={toggleTagFilter}
                onEdit={() => (isGallery(e) ? setGallerySheet({ entry: e }) : setSheet({ entry: e }))}
                onOpenGallery={() => setBoardId(e.id)}
                onDelete={() => setConfirmDelete(e)}
              />
            ))}
          </Board>
        )}
      </div>

      {sheet && (
        <ContextSheet
          key={sheet.entry?.id || 'new'}
          entry={sheet.entry}
          teamTags={teamTags}
          onClose={() => setSheet(null)}
          onSaved={(row) => { if (row?.id) setFlashId(row.id); }}
        />
      )}

      {gallerySheet && (
        <GalleryDialog
          key={gallerySheet.entry?.id || 'new'}
          entry={gallerySheet.entry}
          onClose={() => setGallerySheet(null)}
          onSaved={(row) => { if (row?.id) setFlashId(row.id); }}
        />
      )}

      {boardEntry && <InspoBoard key={boardEntry.id} entry={boardEntry} onClose={() => setBoardId(null)} />}

      {confirmDelete && (
        <ConfirmDialog
          title="Delete this post?"
          text={`“${confirmDelete.subject}” will be removed for the whole team.`}
          confirmLabel="Delete"
          danger
          busy={deleting}
          onConfirm={remove}
          onClose={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}
