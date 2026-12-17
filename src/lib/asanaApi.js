// ============================================================
// Read a project straight from Asana's API, with a personal access token
// the person pastes in (Asana → My settings → Apps → Developer apps). The
// token is only held in memory for the import, never saved.
//
//   const me = await asanaMe(token);                     // { name, workspaces }
//   const projects = await asanaProjects(token, workspaceGid);
//   const { items, projectName, sectionOrder } = await readAsanaProject(token, gid, onProgress)
//   planFromItems(items, members, { projectName, sectionOrder })   // lib/asanaImport
// ============================================================

const BASE = 'https://app.asana.com/api/1.0';
const wait = (ms) => new Promise(r => setTimeout(r, ms));

async function call(token, path, params = {}) {
  const url = new URL(BASE + path);
  Object.entries(params).forEach(([k, v]) => { if (v != null) url.searchParams.set(k, v); });
  for (let attempt = 0; attempt < 6; attempt += 1) {
    let res;
    try {
      res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
    } catch {
      throw new Error('Couldn’t reach Asana. Check your connection and try again.');
    }
    // Asana limits how fast you can ask: wait as long as it says, then retry.
    if (res.status === 429) { await wait((Number(res.headers.get('Retry-After')) || 10) * 1000); continue; }
    if (res.status === 401) throw new Error('Asana didn’t accept that token. Check it was copied in full, or make a new one.');
    if (res.status === 403) throw new Error('That token can’t see this project in Asana.');
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.errors?.[0]?.message || `Asana said ${res.status}.`);
    return body;
  }
  throw new Error('Asana is busy. Wait a minute and try again.');
}

/** Every page of a list. */
async function all(token, path, params = {}) {
  const out = [];
  let offset;
  do {
    const body = await call(token, path, { ...params, limit: 100, offset });
    out.push(...(body.data || []));
    offset = body.next_page?.offset;
  } while (offset);
  return out;
}

/** Run fn over items, a few at a time. */
async function pool(items, size, fn) {
  let i = 0;
  const run = async () => { while (i < items.length) { const k = i; i += 1; await fn(items[k], k); } };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, run));
}

/**
 * A file's download link, asked for just before it's copied: the links read
 * with the project expire after a few minutes. Null if Asana has none.
 */
export async function asanaFileUrl(token, attachmentGid) {
  const { data } = await call(token, `/attachments/${attachmentGid}`, { opt_fields: 'download_url,host' });
  return data?.host === 'asana' ? data.download_url || null : null;
}

export async function asanaMe(token) {
  const { data } = await call(token, '/users/me', { opt_fields: 'name,email,workspaces.name' });
  return data;
}

export async function asanaProjects(token, workspaceGid) {
  const list = await all(token, '/projects', { workspace: workspaceGid, archived: false, opt_fields: 'name' });
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

const TASK_FIELDS = [
  'name', 'notes', 'completed', 'completed_at', 'created_at', 'due_on', 'start_on',
  'assignee.name', 'assignee.email', 'memberships.section.name', 'memberships.project.gid',
  'tags.name', 'num_subtasks', 'custom_fields.name', 'custom_fields.display_value',
  'custom_fields.gid', 'custom_fields.resource_subtype', 'custom_fields.enum_value.name', 'custom_fields.enum_value.color',
  'custom_fields.number_value', 'custom_fields.date_value.date', 'custom_fields.text_value',
  'custom_fields.people_value.name', 'custom_fields.people_value.email',
].join(',');

// A task's custom fields (but Priority, which has its own place), each as
// { gid, name, kind, value }: kind is Asana's (enum, number, date, people,
// text, …); an enum's value is { label, color }, a person's { name, email }.
function customFieldsOf(t) {
  return (t.custom_fields || [])
    .filter(f => f && f.gid && f.name && !/priority/i.test(f.name))
    .map(f => {
      const kind = f.resource_subtype || 'text';
      let value = null;
      if (kind === 'enum') value = f.enum_value ? { label: f.enum_value.name, color: f.enum_value.color } : null;
      else if (kind === 'number') value = typeof f.number_value === 'number' ? f.number_value : null;
      else if (kind === 'date') value = f.date_value?.date || null;
      else if (kind === 'people') value = f.people_value?.[0] ? { name: f.people_value[0].name, email: f.people_value[0].email } : null;
      else if (kind === 'text') value = f.text_value || null;
      else value = f.display_value || null;
      return { gid: f.gid, name: f.name, kind, value };
    });
}

const day = (iso) => (iso ? String(iso).slice(0, 10) : null);

/**
 * One project: its sections in order, its tasks and every level of
 * subtasks, each with its comments and files. onProgress(text, done?, total?).
 */
export async function readAsanaProject(token, projectGid, onProgress) {
  const [{ data: project }, sections] = await Promise.all([
    call(token, `/projects/${projectGid}`, { opt_fields: 'name' }),
    all(token, `/projects/${projectGid}/sections`, { opt_fields: 'name' }),
  ]);
  onProgress?.('Reading tasks…');
  const tops = await all(token, '/tasks', { project: projectGid, opt_fields: TASK_FIELDS });

  // Subtasks, level by level.
  const items = [];
  const add = (t, parentId) => {
    const priority = (t.custom_fields || []).find(f => /priority/i.test(f.name || ''))?.display_value || '';
    const section = (t.memberships || []).find(m => m.project?.gid === projectGid)?.section?.name || '';
    items.push({
      index: items.length,
      asanaId: t.gid,
      name: t.name || 'Untitled task',
      created: day(t.created_at),
      completed: t.completed ? day(t.completed_at || t.created_at) : null,
      section: parentId ? '' : section,
      assignee: t.assignee?.name || '',
      email: t.assignee?.email || '',
      start: t.start_on || null,
      due: t.due_on || null,
      tags: (t.tags || []).map(x => x.name).filter(Boolean).join(', '),
      notes: t.notes || '',
      projects: parentId ? '' : project.name,
      parent: '',
      parentId: parentId || null,
      priority,
      fields: customFieldsOf(t),
      comments: [],
      files: [],
      _subs: t.num_subtasks || 0,
    });
  };
  tops.forEach(t => add(t, null));
  let level = items.filter(it => it._subs > 0);
  for (let depth = 0; level.length && depth < 5; depth += 1) {
    const next = [];
    await pool(level, 4, async (it) => {
      const subs = await all(token, `/tasks/${it.asanaId}/subtasks`, { opt_fields: TASK_FIELDS });
      subs.forEach(s => { add(s, it.asanaId); if (s.num_subtasks) next.push(items[items.length - 1]); });
    });
    level = next;
  }

  // Comments and files on every task and subtask.
  let read = 0;
  await pool(items, 4, async (it) => {
    const [stories, attachments] = await Promise.all([
      all(token, `/tasks/${it.asanaId}/stories`, { opt_fields: 'resource_subtype,text,created_at,created_by.name,created_by.email' }),
      all(token, '/attachments', { parent: it.asanaId, opt_fields: 'name,download_url,permanent_url,view_url,host,created_at' }),
    ]);
    it.comments = stories
      .filter(s => s.resource_subtype === 'comment_added' && (s.text || '').trim())
      .map(s => ({ at: s.created_at, author: s.created_by?.name || 'Someone', authorEmail: s.created_by?.email || '', text: s.text.trim() }));
    // Who attached what isn't on the file itself; Asana's activity says it.
    const attachedBy = stories.filter(s => s.resource_subtype === 'attachment_added');
    it.files = attachments.map(a => ({
      gid: a.gid,
      name: a.name,
      at: a.created_at,
      download: a.host === 'asana' ? a.download_url : null,
      link: a.permanent_url || a.view_url || a.download_url || '',
      ...(() => {
        const s = attachedBy.find(x => (x.text || '').includes(a.name));
        return { by: s?.created_by?.name || '', byEmail: s?.created_by?.email || '' };
      })(),
    }));
    read += 1;
    onProgress?.('Reading comments and files', read, items.length);
  });

  // Asana's placeholder first section only comes across if something is in it.
  const used = new Set(items.map(it => it.section).filter(Boolean));
  const sectionOrder = sections.map(s => s.name).filter(n => !/^untitled section$/i.test(n) || used.has(n));
  return { projectName: project.name, sectionOrder, items };
}
