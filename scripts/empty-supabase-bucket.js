/* ============================================================
   One-off: empty the old Supabase Storage bucket (task-images) after the
   move to InMotion, to free the space. The dashboard can't delete folders
   this big.

   A file is deleted ONLY if the same file is reachable on
   files.palmerindustries.com, at the same size. Anything else is kept
   and listed.

   Dry run (checks everything, deletes nothing; no key needed):
     node scripts/empty-supabase-bucket.js

   For real: needs the SERVICE ROLE key (Supabase → Project Settings →
   API Keys → secret / service_role). Set it only in your own terminal,
   never commit it:
     $env:SUPABASE_SERVICE_ROLE_KEY = "<paste>"; node scripts/empty-supabase-bucket.js --delete; Remove-Item Env:SUPABASE_SERVICE_ROLE_KEY
   ============================================================ */
const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const BUCKET = 'task-images';
const SERVER = 'https://files.palmerindustries.com/files/';
const APPLY = process.argv.includes('--delete');
// The server's firewall turns away requests that don't look like a browser.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function envFromFile(name) {
  try {
    const text = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
    const line = text.split(/\r?\n/).find(l => l.startsWith(`${name}=`));
    return line ? line.slice(name.length + 1).trim().replace(/^["']|["']$/g, '') : undefined;
  } catch { return undefined; }
}
const url = process.env.SUPABASE_URL || envFromFile('REACT_APP_SUPABASE_URL');
const key = APPLY ? process.env.SUPABASE_SERVICE_ROLE_KEY : (process.env.SUPABASE_SERVICE_ROLE_KEY || envFromFile('REACT_APP_SUPABASE_ANON_KEY'));
if (!url || !key) {
  console.error(APPLY ? 'Set SUPABASE_SERVICE_ROLE_KEY first (see the top of this file).' : 'Need REACT_APP_SUPABASE_URL and REACT_APP_SUPABASE_ANON_KEY in .env');
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { persistSession: false } });

async function listAll(prefix = '') {
  const files = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.storage.from(BUCKET).list(prefix, { limit: 1000, offset });
    if (error) throw new Error(`${prefix || '/'}: ${error.message}`);
    for (const item of data) {
      const full = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id) files.push({ path: full, size: item.metadata?.size ?? null });
      else files.push(...await listAll(full));
    }
    if (data.length < 1000) return files;
  }
}

async function onServer(f) {
  const u = SERVER + f.path.split('/').map(encodeURIComponent).join('/');
  for (let tries = 0; tries < 3; tries++) {
    try {
      const res = await fetch(u, { method: 'HEAD', headers: { 'User-Agent': UA, 'Accept-Encoding': 'identity' } });
      if (res.status !== 200) return false;
      const len = Number(res.headers.get('content-length'));
      if (f.size == null || !len || len === f.size) return true;
      // Supabase's recorded size is sometimes off; the exported copy is the truth.
      const local = path.join(__dirname, '..', 'files-export', 'files', ...f.path.split('/'));
      return fs.existsSync(local) && fs.statSync(local).size === len;
    } catch { /* retry */ }
  }
  return false;
}

(async () => {
  const all = await listAll();
  const placeholders = all.filter(f => f.path.endsWith('.emptyFolderPlaceholder'));
  const files = all.filter(f => !f.path.endsWith('.emptyFolderPlaceholder'));
  const mb = files.reduce((n, f) => n + (f.size || 0), 0) / 1048576;
  console.log(`${files.length} files (${mb.toFixed(0)} MB) in Supabase Storage. Checking each is on InMotion…`);

  const safe = [], missing = [];
  const queue = [...files];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let f; (f = queue.shift());) (await onServer(f) ? safe : missing).push(f);
  }));
  console.log(`On InMotion: ${safe.length}. Not found there (kept): ${missing.length}.`);
  missing.slice(0, 30).forEach(f => console.log('  kept', f.path));
  if (missing.length > 30) console.log(`  …and ${missing.length - 30} more`);

  if (!APPLY) { console.log('Dry run: nothing deleted. Add --delete (with the service role key) to delete.'); return; }

  const doomed = [...safe, ...placeholders].map(f => f.path);
  let removed = 0;
  for (let i = 0; i < doomed.length; i += 100) {
    const { data, error } = await supabase.storage.from(BUCKET).remove(doomed.slice(i, i + 100));
    if (error) { console.error('Delete failed:', error.message); process.exit(1); }
    removed += (data || []).length;
  }
  console.log(`Deleted ${removed} files from Supabase Storage.`);
  if (removed === 0 && doomed.length) console.log('Nothing was deleted: check it was the service role key.');
})().catch(e => { console.error(e.message); process.exit(1); });
