// ============================================================
// Import a project from Asana's CSV export (Project → Export → CSV).
//
// What comes across: the project's sections (in place of Kordelo's
// defaults), each task with its notes, owner (matched to a teammate by
// email, else by name), dates, priority and completion, and its subtasks
// (with their own owners, due dates and done state; deeper levels are
// folded into the top task). Asana's CSV has no comments or attachments.
//
//   const plan = planAsanaImport(csvText, members);   // preview, no writes
//   await runAsanaImport(plan, { teamId, user, profileName, projectId? | newProject })
// ============================================================
import { supabase } from './supabase';
import { newSubtaskId } from './subtasks';
import { newSectionKey, SECTION_COLORS, MAX_SECTIONS, MAX_LABEL, saveSections } from './sections';
import { createProject } from './projects';
import { saveFields, newFieldId, newOptionId, FIELD_COLORS, MAX_FIELDS, MAX_OPTIONS } from './customFields';
import { uploadCommentFile } from './taskComments';
import { FILES_URL, copyFromUrl } from './files';

// ── CSV (RFC 4180: quoted fields, "" escapes, line breaks inside quotes) ──
export function parseCsv(text) {
  const s = String(text || '').replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some(f => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(f => f !== '')) rows.push(row);
  return rows;
}

const norm = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '').trim()) ? String(v).trim().slice(0, 10) : null);
// A day as a moment: midday, so it lands on that day in any time zone.
const at = (d) => (d ? `${d}T12:00:00.000Z` : null);
const ROI = { urgent: 'critical', critical: 'critical', highest: 'critical', high: 'high', medium: 'medium', normal: 'medium', low: 'low', lowest: 'low' };
const DONE_SECTION = /^(done|complete|completed|finished|closed)$/i;
// "In Review", "For review", "Ready for review", "Needs review", "Review"…
const REVIEW_SECTION = /\breview(ing)?\b/i;

const escapeHtml = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const linkify = (t) => t.replace(/(https?:\/\/[^\s<]+)/g, (u) => `<a href="${u}" target="_blank" rel="noreferrer">${u.length > 80 ? `${u.slice(0, 77)}…` : u}</a>`);
/** Plain text (Asana notes) as the description's HTML. */
function textToHtml(text) {
  const t = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!t) return '';
  return t.split(/\n{2,}/).map(p => `<p>${linkify(escapeHtml(p.trim())).replace(/\n/g, '<br>')}</p>`).join('');
}

/** A teammate for an Asana person: by email, else by full name. */
function personMatcher(members) {
  const byEmail = new Map();
  const byName = new Map();
  (members || []).forEach(m => {
    if (m.email) byEmail.set(norm(m.email), m);
    const full = norm(`${m.first_name || ''} ${m.last_name || ''}`);
    if (full) byName.set(full, m);
  });
  return (name, email) => byEmail.get(norm(email)) || byName.get(norm(name)) || null;
}

/**
 * Read an Asana CSV into what would be imported. Throws with a readable
 * message if it isn't one.
 */
export function planAsanaImport(csvText, members) {
  const rows = parseCsv(csvText);
  if (rows.length < 2) throw new Error('That file has no tasks in it.');
  const head = rows[0].map(h => h.trim());
  const col = (name) => head.findIndex(h => h.toLowerCase() === name.toLowerCase());
  const C = {
    id: col('Task ID'), created: col('Created At'), completed: col('Completed At'), name: col('Name'),
    section: col('Section/Column'), assignee: col('Assignee'), email: col('Assignee Email'),
    start: col('Start Date'), due: col('Due Date'), tags: col('Tags'), notes: col('Notes'),
    projects: col('Projects'), parent: col('Parent task'), priority: col('Priority'),
  };
  if (C.name < 0 || C.id < 0) throw new Error('That doesn’t look like an Asana CSV export (no Task ID / Name columns).');
  const get = (r, i) => (i >= 0 ? (r[i] ?? '').trim() : '');

  const items = rows.slice(1).map((r, index) => ({
    index,
    asanaId: get(r, C.id),
    name: get(r, C.name) || 'Untitled task',
    created: day(get(r, C.created)),
    completed: day(get(r, C.completed)),
    section: get(r, C.section),
    assignee: get(r, C.assignee),
    email: get(r, C.email),
    start: day(get(r, C.start)),
    due: day(get(r, C.due)),
    tags: get(r, C.tags),
    notes: (r[C.notes] ?? '').trim(),
    projects: get(r, C.projects),
    parent: get(r, C.parent),
    priority: get(r, C.priority),
  }));
  return planFromItems(items, members);
}

/**
 * The import, from Asana tasks in one flat list (from the CSV or the API).
 * Each item: { index, asanaId, name, created, completed, section, assignee,
 * email, start, due, tags, notes, projects, parent, parentId?, priority,
 * comments?, files? }. opts.projectName / opts.sectionOrder come from the
 * API, which knows them for certain.
 */
export function planFromItems(items, members, opts = {}) {
  // The project: the name most of its tasks list.
  const tally = new Map();
  items.forEach(it => String(it.projects || '').split(',').map(p => p.trim()).filter(Boolean)
    .forEach(p => tally.set(p, (tally.get(p) || 0) + 1)));
  const projectName = opts.projectName || [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'Imported from Asana';

  // Top-level tasks are the ones in the project; the rest are subtasks. A
  // subtask's parent is the one it names by id (API), else the nearest task
  // above it with that name (CSV); deeper subtasks fold into their top task.
  const isTop = (it) => !!it.projects || (!it.parent && !it.parentId);
  const byId = new Map(items.map(it => [it.asanaId, it]));
  const byName = new Map();
  items.forEach(it => { const k = norm(it.name); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(it); });
  const parentOf = (it) => {
    if (it.parentId) return byId.get(it.parentId) || null;
    const list = byName.get(norm(it.parent)) || [];
    if (!list.length) return null;
    const above = list.filter(p => p.index < it.index && p !== it);
    return above.length ? above[above.length - 1] : list.find(p => p !== it) || null;
  };
  const topOf = (it) => {
    let cur = it;
    for (let hops = 0; hops < 20; hops += 1) {
      if (isTop(cur)) return cur;
      const p = parentOf(cur);
      if (!p) return null;
      cur = p;
    }
    return null;
  };
  const tops = [];
  const subsOf = new Map();
  items.forEach(it => {
    if (isTop(it)) { tops.push(it); return; }
    const top = topOf(it);
    if (!top) { tops.push(it); return; } // its parent isn't in the file
    if (!subsOf.has(top)) subsOf.set(top, []);
    subsOf.get(top).push(it);
  });

  // Sections, in the order they first appear (a Done column becomes Completed).
  const labels = [];
  const keep = (l) => l && !DONE_SECTION.test(l) && !REVIEW_SECTION.test(l) && !labels.includes(l);
  (opts.sectionOrder || []).forEach(name => { const l = String(name || '').slice(0, MAX_LABEL); if (keep(l)) labels.push(l); });
  tops.forEach(t => {
    const l = t.section.slice(0, MAX_LABEL);
    if (l && !DONE_SECTION.test(l) && !REVIEW_SECTION.test(l) && !labels.includes(l)) labels.push(l);
  });
  if (!labels.length) labels.push('To do');
  const extra = labels.slice(MAX_SECTIONS);
  const sections = labels.slice(0, MAX_SECTIONS).map((label, i) => ({ key: newSectionKey() + i, label, color: SECTION_COLORS[i % SECTION_COLORS.length] }));
  const keyFor = (label) => sections.find(s => s.label === label.slice(0, MAX_LABEL))?.key || sections[0].key;

  const match = personMatcher(members);
  // Each Asana person once, with the teammate they match (changeable in the preview).
  const people = new Map(); // key → { key, name, email, member, count }
  const who = (it) => {
    if (!it.assignee && !it.email) return null;
    const k = norm(it.email || it.assignee);
    if (!people.has(k)) people.set(k, { key: k, name: it.assignee || it.email, email: it.email, member: match(it.assignee, it.email), count: 0, comments: 0 });
    people.get(k).count += 1;
    return k;
  };
  // Whoever wrote a comment or added a file in Asana, so it can be theirs here.
  const author = (name, email) => {
    if ((!name || name === 'Someone') && !email) return null;
    const k = norm(email || name);
    if (!people.has(k)) people.set(k, { key: k, name: name || email, email, member: match(name, email), count: 0, comments: 0 });
    people.get(k).comments += 1;
    return k;
  };

  // Asana's custom fields (API only) become the project's fields: a
  // dropdown keeps its options and colours, a person is matched like an
  // assignee. Each task's values go by the new field ids.
  const ASANA_COLOR = { none: FIELD_COLORS[0], blue: '#3b82f6', 'blue-green': '#06b6d4', aqua: '#06b6d4', green: '#10b981', 'yellow-green': '#84cc16', yellow: '#eab308', 'yellow-orange': '#f97316', orange: '#f97316', red: '#ef4444', 'hot-pink': '#ec4899', pink: '#ec4899', magenta: '#ec4899', purple: '#8b5cf6', indigo: '#8b5cf6', 'cool-gray': '#64748b' };
  const TYPE = { enum: 'select', number: 'number', date: 'date', people: 'person' };
  const fieldDefs = new Map(); // gid → field
  tops.forEach(t => (t.fields || []).forEach(f => {
    if (!fieldDefs.has(f.gid) && fieldDefs.size < MAX_FIELDS) {
      fieldDefs.set(f.gid, { id: newFieldId() + fieldDefs.size, name: f.name.slice(0, 40), type: TYPE[f.kind] || 'text', ...(f.kind === 'enum' ? { options: [] } : {}) });
    }
    const def = fieldDefs.get(f.gid);
    if (def?.type === 'select' && f.value?.label && !def.options.some(o => o.label === f.value.label) && def.options.length < MAX_OPTIONS) {
      def.options.push({ id: newOptionId() + def.options.length, label: f.value.label.slice(0, 40), color: ASANA_COLOR[f.value.color] || FIELD_COLORS[(def.options.length + 1) % FIELD_COLORS.length] });
    }
  }));
  const valuesOf = (t) => {
    const out = {};
    (t.fields || []).forEach(f => {
      const def = fieldDefs.get(f.gid);
      if (!def || f.value === null || f.value === undefined || f.value === '') return;
      if (def.type === 'select') { const o = def.options.find(x => x.label === f.value.label?.slice(0, 40)); if (o) out[def.id] = o.id; }
      else if (def.type === 'person') { const k = who({ assignee: f.value.name, email: f.value.email }); if (k) out[def.id] = { person: k }; }
      else if (def.type === 'number') out[def.id] = f.value;
      else out[def.id] = String(f.value).slice(0, 2000);
    });
    return out;
  };

  const tasks = tops.map(t => {
    const owner = who(t);
    const subs = (subsOf.get(t) || []).map(s => {
      const sub = { id: newSubtaskId(), text: s.name, done: !!s.completed, who: who(s) };
      if (s.completed) sub.done_at = at(s.completed);
      if (s.due) sub.due_date = s.due;
      return { sub, notes: s.notes, name: s.name };
    });
    // Notes on subtasks and tags have nowhere of their own: they go in the description.
    let html = textToHtml(t.notes);
    const subNotes = subs.filter(s => s.notes);
    if (subNotes.length) {
      html += subNotes.map(s => `<p><strong>${escapeHtml(s.name)}</strong></p>${textToHtml(s.notes)}`).join('');
    }
    if (t.tags) html += `<p>Tags: ${escapeHtml(t.tags)}</p>`;
    const done = !!t.completed || DONE_SECTION.test(t.section);
    const review = !done && REVIEW_SECTION.test(t.section);
    // Comments and files (API only): the task's own, then its subtasks', marked with which.
    const fromSubs = (subsOf.get(t) || []);
    const comments = [...(t.comments || []), ...fromSubs.flatMap(s => (s.comments || []).map(c => ({ ...c, sub: s.name })))]
      .sort((a, b) => String(a.at).localeCompare(String(b.at)))
      .map(c => ({ ...c, who: author(c.author, c.authorEmail) }));
    const files = [...(t.files || []), ...fromSubs.flatMap(s => (s.files || []).map(f => ({ ...f, sub: s.name })))]
      .sort((a, b) => String(a.at).localeCompare(String(b.at)))
      .map(f => ({ ...f, who: author(f.by, f.byEmail) }));
    return {
      asanaId: t.asanaId,
      comments,
      files,
      title: t.name.slice(0, 500),
      feedback: html,
      status: done ? 'completed' : review ? 'review' : keyFor(t.section || labels[0]),
      roi: ROI[norm(t.priority)] || 'medium',
      owner,
      due_date: t.due,
      due_start: t.start && t.due ? t.start : null,
      created: t.created,
      completed: done ? (t.completed || t.created) : null,
      completedBy: done ? (t.assignee || null) : null,
      subtasks: subs.map(s => s.sub),
      custom: valuesOf(t),
      section: done ? 'Completed' : review ? 'Review' : (sections.find(s => s.key === keyFor(t.section || labels[0]))?.label),
    };
  });

  return {
    projectName,
    sections,
    fields: [...fieldDefs.values()],
    droppedSections: extra,
    tasks,
    counts: {
      tasks: tasks.length,
      open: tasks.filter(t => t.status !== 'completed').length,
      completed: tasks.filter(t => t.status === 'completed').length,
      review: tasks.filter(t => t.status === 'review').length,
      subtasks: tasks.reduce((n, t) => n + t.subtasks.length, 0),
      comments: tasks.reduce((n, t) => n + t.comments.length, 0),
      files: tasks.reduce((n, t) => n + t.files.length, 0),
      bySection: Object.fromEntries(sections.map(s => [s.key, tasks.filter(t => t.status === s.key).length])),
    },
    people: [...people.values()].sort((a, b) => (b.count + b.comments) - (a.count + a.comments)),
  };
}

/**
 * Write it: a new project (or the given empty one) with the Asana sections
 * in place of the defaults, then its tasks. onProgress(done, total).
 */
/** Asana person → teammate id: as picked in the preview, else the match found. */
function idForPeople(plan, people = {}) {
  return (key) => {
    if (!key) return null;
    if (key in people) return people[key] || null;
    return (plan.people || []).find(p => p.key === key)?.member?.id || null;
  };
}

export async function runAsanaImport(plan, { teamId, user, profileName, projectId, newProject, people = {}, fileUrl, onProgress, onStage }) {
  const idFor = idForPeople(plan, people);
  let project = null;
  if (projectId) {
    const { data, error } = await supabase.from('projects').select('*').eq('id', projectId).single();
    if (error) throw error;
    project = data;
  } else {
    const { project: made, error } = await createProject({ teamId, ...newProject });
    if (error) throw error;
    project = made;
  }
  // Asana's sections replace the defaults.
  const secErr = await saveSections(project, plan.sections);
  if (secErr) throw new Error(secErr);
  // And its custom fields. Without the custom-fields migration they're left
  // behind (the tasks still come across).
  let withFields = !!(plan.fields || []).length;
  if (withFields) {
    const fieldErr = await saveFields(project, plan.fields);
    if (fieldErr) withFields = false;
  }

  const me = profileName || 'Asana import';
  const now = new Date().toISOString();
  plan.tasks.forEach(t => { t.id = t.id || uuid(); });
  const rows = plan.tasks.map(t => {
    const owner = idFor(t.owner);
    const subtasks = t.subtasks.map(({ who: k, ...sub }) => ({ ...sub, assignee_ids: idFor(k) ? [idFor(k)] : [] }));
    return {
    id: t.id,
    team_id: teamId,
    project_id: project.id,
    title: t.title,
    feedback: t.feedback,
    page: '',
    noticed_by: me,
    status: t.status,
    roi: t.roi,
    complexity: 'medium',
    assignee_ids: owner ? [owner] : [],
    assignee_id: owner,
    due_date: t.due_date,
    ...(t.due_start ? { due_start: t.due_start } : {}),
    subtasks,
    ...(withFields && Object.keys(t.custom || {}).length ? {
      custom: Object.fromEntries(Object.entries(t.custom).map(([id, v]) => [id, v && v.person !== undefined ? idFor(v.person) : v]).filter(([, v]) => v !== null && v !== undefined)),
    } : {}),
    attachments: [],
    created_by: user.id,
    date_received: at(t.created) || now,
    created_at: at(t.created) || now,
    date_completed: t.completed ? at(t.completed) : null,
    completed_by: t.completed ? (t.completedBy || me) : null,
    updated_at: now,
    source: 'asana',
  };
  });

  // In batches; without `source` if that column isn't there yet.
  let withSource = true;
  let done = 0;
  for (let i = 0; i < rows.length; i += 50) {
    let batch = rows.slice(i, i + 50);
    if (!withSource) batch = batch.map(({ source, ...r }) => r);
    let { error } = await supabase.from('tasks').insert(batch);
    if (error && withSource && /source/i.test(error.message)) {
      withSource = false;
      ({ error } = await supabase.from('tasks').insert(batch.map(({ source, ...r }) => r)));
    }
    if (error && /due_start/i.test(error.message)) {
      ({ error } = await supabase.from('tasks').insert(batch.map(({ source, due_start, ...r }) => (withSource ? { ...r, source } : r))));
    }
    if (error) throw new Error(`Imported ${done} of ${rows.length} tasks, then: ${error.message}`);
    done += batch.length;
    onProgress?.(done, rows.length);
  }
  // Then each task's Asana comments and files.
  onStage?.('extras');
  const extras = await addAsanaExtras(plan.tasks, { teamId, onProgress, idFor, fileUrl });
  return { project, imported: done, ...extras };
}

const uuid = () => (window.crypto?.randomUUID ? window.crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16); }));

const longDay = (iso) => {
  try { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; }
};

/**
 * A file from Asana, copied into Kordelo; else null (it's linked instead).
 * Asana's storage won't let a browser download from another site, so our
 * file server copies it (fetch.php); straight from the browser is the
 * fallback, for setups without one.
 */
async function copyFile(taskId, f, fileUrl) {
  // A fresh link if we can get one (the one read earlier may have expired).
  let download = f.download;
  if (download && f.gid && fileUrl) {
    try { download = (await fileUrl(f.gid)) || download; } catch { /* use the old one */ }
  }
  if (!download) return null;
  const name = f.name || 'file';
  if (FILES_URL) {
    try {
      const ext = (name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
      const path = `comments/${taskId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const r = await copyFromUrl(download, path);
      const type = r.type || 'application/octet-stream';
      const image = /^image\//.test(type);
      return {
        url: r.url, name, size: r.size, type,
        kind: image ? 'image' : /^video\//.test(type) ? 'video' : 'file',
        ...(image && r.w ? { w: r.w, h: r.h } : {}),
      };
    } catch { /* try the browser */ }
  }
  try {
    const res = await fetch(download);
    if (!res.ok) return null;
    const blob = await res.blob();
    const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
    return await uploadCommentFile(taskId, file);
  } catch { return null; }
}

/**
 * Asana comments and files onto tasks that already exist here (each plan
 * task needs .id), at their original times; files go in as their own
 * comments (a link instead if Asana won't hand the file over). Marked
 * source 'asana' so nobody is notified.
 *
 * A comment whose Asana author matches a teammate (idFor) is posted as
 * them (needs supabase-asana-comment-authors-migration.sql). Otherwise, or
 * before that's run, it's posted as you, starting with who wrote it.
 */
export async function addAsanaExtras(tasks, { teamId, onProgress, idFor = () => null, fileUrl = null }) {
  const todo = tasks.filter(t => t.id && ((t.comments || []).length || (t.files || []).length));
  let comments = 0;
  let files = 0;
  let linked = 0;
  let withSource = true;
  let asAuthors = true; // until the database says it can't
  const { data: me } = await supabase.auth.getUser();
  const myId = me?.user?.id || null;
  for (let i = 0; i < todo.length; i += 1) {
    const t = todo[i];
    const rows = (t.comments || []).map(c => {
      const plain = `${c.author || 'Someone'}${c.sub ? ` on “${c.sub}”` : ''} · ${longDay(c.at)} in Asana
${c.text}`.slice(0, 10000);
      const uid = idFor(c.who);
      return {
        task_id: t.id,
        team_id: teamId,
        // Posted as its author: just what they wrote (and on which subtask).
        ...(uid ? { user_id: uid, body: `${c.sub ? `On “${c.sub}”: ` : ''}${c.text}`.slice(0, 10000), _plain: plain } : { body: plain }),
        mentions: [],
        attachments: [],
        created_at: c.at || new Date().toISOString(),
        source: 'asana',
      };
    });
    for (const f of (t.files || [])) {
      const copied = await copyFile(t.id, f, fileUrl);
      if (copied) files += 1; else linked += 1;
      const plain = copied
        ? `${f.by ? `${f.by} attached` : 'Attached'}${f.sub ? ` on “${f.sub}”` : ''} in Asana`
        : `${f.by ? `${f.by} attached` : 'Attached'} ${f.name || 'a file'}${f.sub ? ` on “${f.sub}”` : ''} in Asana
${f.link || ''}`.trim();
      const uid = idFor(f.who);
      const own = copied
        ? (f.sub ? `On “${f.sub}”` : '')
        : `${f.name || 'A file'}${f.sub ? ` on “${f.sub}”` : ''}
${f.link || ''}`.trim();
      rows.push({
        task_id: t.id,
        team_id: teamId,
        ...(uid ? { user_id: uid, body: own, _plain: plain } : { body: plain }),
        mentions: [],
        attachments: copied ? [copied] : [],
        created_at: f.at || new Date().toISOString(),
        source: 'asana',
      });
    }
    if (rows.length) {
      // Your own comments need nothing special; others' need the migration.
      const shape = (list) => list.map(({ _plain, ...r }) => {
        let row = r;
        if (r.user_id && r.user_id !== myId && (!asAuthors || !withSource)) {
          const { user_id, ...rest } = r;
          row = { ...rest, body: _plain };
        }
        if (!withSource) { const { source, ...rest } = row; row = rest; }
        return row;
      });
      let { error } = await supabase.from('task_comments').insert(shape(rows));
      if (error && withSource && /source/i.test(error.message)) {
        withSource = false;
        ({ error } = await supabase.from('task_comments').insert(shape(rows)));
      }
      if (error && asAuthors && /row-level security|policy/i.test(error.message)) {
        asAuthors = false;
        ({ error } = await supabase.from('task_comments').insert(shape(rows)));
      }
      if (error) throw new Error(`Comments on “${t.title}”: ${error.message}`);
      comments += (t.comments || []).length;
    }
    onProgress?.(i + 1, todo.length);
  }
  return { comments, files, linked, asAuthors };
}

/**
 * Comments and files only, onto a project already imported from Asana:
 * each Asana task is matched to the task here with the same title. Tasks
 * that already have Asana comments are skipped, so running it twice is safe.
 */
export async function mergeAsanaExtras(plan, { teamId, projectId, onProgress, people = {}, fileUrl }) {
  const { data: here, error } = await supabase.from('tasks').select('id, title').eq('project_id', projectId);
  if (error) throw error;
  const byTitle = new Map();
  (here || []).forEach(t => { const k = norm(t.title); if (k && !byTitle.has(k)) byTitle.set(k, t.id); });
  const matched = plan.tasks
    .map(t => ({ ...t, id: byTitle.get(norm(t.title)) || null }))
    .filter(t => t.id && ((t.comments || []).length || (t.files || []).length));
  // Already done (needs the source column): leave those alone.
  let done = new Set();
  if (matched.length) {
    const { data: had, error: e2 } = await supabase.from('task_comments').select('task_id')
      .in('task_id', matched.map(t => t.id)).eq('source', 'asana');
    if (!e2) done = new Set((had || []).map(r => r.task_id));
  }
  const fresh = matched.filter(t => !done.has(t.id));
  const res = await addAsanaExtras(fresh, { teamId, onProgress, idFor: idForPeople(plan, people), fileUrl });
  return {
    ...res,
    matched: matched.length,
    skipped: matched.length - fresh.length,
    unmatched: plan.tasks.filter(t => !byTitle.get(norm(t.title))).length,
  };
}
