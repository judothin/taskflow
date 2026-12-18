// ============================================================
// Every uploaded file (task images, comment and chat files, backgrounds,
// avatars, logos, review screenshots, submissions) goes through here.
//
// With REACT_APP_FILES_URL set (e.g. https://files.palmerindustries.com),
// files live on our own server: inmotion/taskflow-files/ in this repo.
// Without it they go to Supabase Storage, as before. Files already in
// Supabase keep working either way, and can still be deleted.
// ============================================================
import { supabase, ON_NEON } from './supabase';

const BUCKET = 'task-images';
const SUPABASE_MARK = `/storage/v1/object/public/${BUCKET}/`;
export const FILES_URL = (process.env.REACT_APP_FILES_URL || '').replace(/\/+$/, '');
const SERVER_MARK = FILES_URL ? `${FILES_URL}/files/` : null;

const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

/** Where one of our uploaded files lives, from its URL: { where, path }, or null. */
export function fileRefOf(url) {
  const s = String(url || '').split(/[?#]/)[0];
  if (SERVER_MARK && s.startsWith(SERVER_MARK)) return { where: 'server', path: decodeURIComponent(s.slice(SERVER_MARK.length)) };
  const i = s.indexOf(SUPABASE_MARK);
  if (i >= 0) return { where: 'supabase', path: decodeURIComponent(s.slice(i + SUPABASE_MARK.length)) };
  return null;
}

// On Neon the file server checks a signed token (a JWT) against Neon
// Auth's keys. The client's session may only hold its plain session id, so
// when it isn't a JWT, ask Neon Auth for one (it signs it for this session).
const NEON_AUTH_URL = (process.env.REACT_APP_NEON_AUTH_URL || '').replace(/\/+$/, '');
const isJwt = (t) => typeof t === 'string' && t.split('.').length === 3;
async function neonJwt() {
  try {
    const r = await fetch(`${NEON_AUTH_URL}/token`, { credentials: 'include' });
    const j = r.ok ? await r.json() : null;
    return isJwt(j?.token) ? j.token : null;
  } catch { return null; }
}

async function authHeader() {
  const { data } = await supabase.auth.getSession();
  let token = data?.session?.access_token;
  if (ON_NEON && token && !isJwt(token)) token = (await neonJwt()) || token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function serverCall(script, init) {
  let res;
  try {
    res = await fetch(`${FILES_URL}/${script}`, { method: 'POST', ...init, headers: { ...(init.headers || {}), ...(await authHeader()) } });
  } catch {
    throw new Error('Couldn’t reach the file server. Check your connection and try again.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `The file server said ${res.status}`);
  return body;
}

/**
 * Store `file` at `path` (e.g. "comments/<task id>/123-ab12cd.png") and
 * resolve to its public URL. `upsert` replaces a file already there.
 */
export async function uploadFile(path, file, { contentType, upsert = false } = {}) {
  if (!FILES_URL) {
    const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
      contentType: contentType || file.type || 'application/octet-stream', upsert,
    });
    if (error) throw new Error(error.message);
    return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  }
  const form = new FormData();
  form.append('path', path);
  if (upsert) form.append('upsert', '1');
  const blob = contentType && file.type !== contentType ? new Blob([file], { type: contentType }) : file;
  form.append('file', blob, path.split('/').pop());
  const { url } = await serverCall('upload.php', { body: form });
  return url;
}

/**
 * Have the file server copy a file from elsewhere (Asana's storage, which
 * browsers can't download from) to `path`. Resolves to { url, size, type,
 * w?, h? }. Needs fetch.php on the server (inmotion/README.md).
 */
export async function copyFromUrl(url, path) {
  if (!FILES_URL) throw new Error('No file server set up.');
  return serverCall('fetch.php', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, path }),
  });
}

/** Delete uploaded files by URL (ours only; anything else is ignored). Resolves to how many went. */
export async function removeFiles(urls) {
  const refs = [...new Set((urls || []).filter(Boolean))].map(fileRefOf).filter(Boolean);
  let removed = 0;
  for (const part of chunks(refs.filter(r => r.where === 'supabase').map(r => r.path), 100)) {
    const { data } = await supabase.storage.from(BUCKET).remove(part);
    removed += (data || []).length;
  }
  if (FILES_URL) {
    for (const part of chunks(refs.filter(r => r.where === 'server').map(r => r.path), 100)) {
      const { removed: gone } = await serverCall('delete.php', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: part }),
      });
      removed += (gone || []).length;
    }
  }
  return removed;
}

// ── Attachments (task comments, the inspiration gallery) ──

export const MAX_FILE = 50 * 1024 * 1024;

function imageSize(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { resolve({ w: img.naturalWidth, h: img.naturalHeight }); URL.revokeObjectURL(url); };
    img.onerror = () => { resolve({}); URL.revokeObjectURL(url); };
    img.src = url;
  });
}

/** Upload one file into the shared bucket under `folder`; returns an attachment. */
export async function uploadFileTo(folder, file) {
  if (file.size > MAX_FILE) throw new Error(`${file.name} is over 50 MB`);
  const isImage = /^image\//.test(file.type);
  const ext = (file.name?.split('.').pop() || file.type.split('/')[1] || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext || 'bin'}`;
  const [url, size] = await Promise.all([
    uploadFile(path, file),
    isImage ? imageSize(file) : Promise.resolve({}),
  ]);
  return {
    url,
    name: file.name || `file.${ext}`,
    size: file.size,
    type: file.type,
    kind: isImage ? 'image' : /^video\//.test(file.type) ? 'video' : 'file',
    ...size,
  };
}
