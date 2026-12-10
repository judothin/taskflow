/* ============================================================
   One-off: copy every file in Supabase Storage (bucket task-images) to
   files-export/files/ on this computer, in the same folders, ready to
   upload to the InMotion server (see inmotion/README.md).

   Only reads. Nothing in Supabase is changed or deleted. Run it again to
   pick up anything new: files already downloaded are skipped.

     node scripts/export-supabase-files.js          (count only)
     node scripts/export-supabase-files.js --download

   Uses the public URL and anon key from .env, nothing secret.
   ============================================================ */
const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const BUCKET = 'task-images';
const OUT = path.join(__dirname, '..', 'files-export', 'files');
const DOWNLOAD = process.argv.includes('--download');

function envFromFile(name) {
  try {
    const text = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
    const line = text.split(/\r?\n/).find(l => l.startsWith(`${name}=`));
    return line ? line.slice(name.length + 1).trim().replace(/^["']|["']$/g, '') : undefined;
  } catch { return undefined; }
}
const url = process.env.SUPABASE_URL || envFromFile('REACT_APP_SUPABASE_URL');
const key = process.env.SUPABASE_ANON_KEY || envFromFile('REACT_APP_SUPABASE_ANON_KEY');
if (!url || !key) { console.error('Need REACT_APP_SUPABASE_URL and REACT_APP_SUPABASE_ANON_KEY in .env'); process.exit(1); }
const supabase = createClient(url, key, { auth: { persistSession: false } });

// Storage lists one folder at a time; folders come back without an id.
async function listAll(prefix = '') {
  const files = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.storage.from(BUCKET).list(prefix, { limit: 1000, offset });
    if (error) throw new Error(`${prefix || '/'}: ${error.message}`);
    for (const item of data) {
      const full = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id) files.push({ path: full, size: item.metadata?.size || 0 });
      else files.push(...await listAll(full));
    }
    if (data.length < 1000) return files;
  }
}

(async () => {
  const files = (await listAll()).filter(f => !f.path.endsWith('.emptyFolderPlaceholder'));
  const mb = files.reduce((n, f) => n + f.size, 0) / 1048576;
  console.log(`${files.length} files, ${mb.toFixed(0)} MB in Supabase Storage`);
  if (!DOWNLOAD) { console.log('Count only. Add --download to copy them.'); return; }

  let done = 0, skipped = 0;
  const failed = [];
  const queue = [...files];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let f; (f = queue.shift());) {
      const dest = path.join(OUT, ...f.path.split('/'));
      if (fs.existsSync(dest) && fs.statSync(dest).size === f.size) { skipped++; continue; }
      const { data } = supabase.storage.from(BUCKET).getPublicUrl(f.path);
      try {
        const res = await fetch(data.publicUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
        done++;
        if (done % 25 === 0) console.log(`  ${done + skipped}/${files.length}`);
      } catch (e) { failed.push(`${f.path}: ${e.message}`); }
    }
  }));
  console.log(`Downloaded ${done}, already had ${skipped}, failed ${failed.length}.`);
  failed.forEach(l => console.log('  failed', l));
  console.log(`Saved in ${OUT}`);
  if (failed.length) process.exitCode = 1;
})().catch(e => { console.error(e.message); process.exit(1); });
