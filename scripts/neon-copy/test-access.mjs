// Do the rules let each person see the same rows on Neon as on Supabase?
// For signed out, and for every user: count the rows they can see in each
// table, acting as them (role + JWT claims), on both sides. Read only:
// Neon keeps auth.uid() to itself outside real Data API requests, so on
// Neon the rules are re-made, inside the rolled-back transaction, to read
// the user from the same claims a stand-in function reads. That checks the
// rules' logic; the real request path needs a real sign-in.
// each check runs in a transaction that is rolled back.
//   node test-access.mjs
import fs from 'node:fs';
import { db } from './db.mjs';

const SHIM = "create function public._test_uid() returns uuid language sql stable as $f$ select nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '')::uuid $f$;\n"
  + fs.readFileSync(new URL('./neon-rules.sql', import.meta.url), 'utf8').replace(/auth\.uid\(\)/g, 'public._test_uid()');

const src = await db('src');
const dst = await db('dst');
const { rows: tables } = await src.query("select tablename from pg_tables where schemaname = 'public' order by 1");
const { rows: views } = await src.query("select viewname as tablename from pg_views where schemaname = 'public'");
const { rows: users } = await src.query('select id from auth.users order by created_at');
const all = [...tables, ...views].map(t => t.tablename);

async function visible(c, roleName, uid, neon) {
  const out = {};
  await c.query(neon ? 'begin' : 'begin read only');
  try {
    if (neon) await c.query(SHIM);
    await c.query(`set local role ${roleName}`);
    const claims = uid ? JSON.stringify({ sub: uid, role: 'authenticated' }) : JSON.stringify({ role: roleName });
    await c.query("select set_config('request.jwt.claims', $1, true)", [claims]);
    if (uid) await c.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
    const who = (await c.query(neon ? 'select public._test_uid()::text as u' : 'select auth.uid()::text as u')).rows[0].u;
    if ((who || null) !== (uid || null)) throw new Error(`auth.uid() gave ${who}, expected ${uid}`);
    for (const t of all) {
      await c.query('savepoint s');
      try { out[t] = (await c.query(`select count(*)::int as n from public."${t}"`)).rows[0].n; await c.query('release savepoint s'); }
      catch (e) { out[t] = `error: ${e.message}`; await c.query('rollback to savepoint s'); }
    }
  } finally { await c.query('rollback'); }
  return out;
}

let bad = 0;
const people = [['signed out', null], ...users.map((u, i) => [`user ${i + 1}`, u.id])];
for (const [label, uid] of people) {
  const a = await visible(src, uid ? 'authenticated' : 'anon', uid);
  let b;
  try { b = await visible(dst, uid ? 'authenticated' : 'anonymous', uid, true); }
  catch (e) { console.log(`${label}: Neon check failed: ${e.message}`); bad += 1; continue; }
  const diff = all.filter(t => a[t] !== b[t]);
  const seen = all.filter(t => typeof a[t] === 'number' && a[t] > 0).length;
  if (diff.length) { bad += diff.length; console.log(`✗ ${label}: ${diff.map(t => `${t} Supabase ${a[t]} / Neon ${b[t]}`).join('; ')}`); }
  else console.log(`  ${label}: same on both (sees rows in ${seen} of ${all.length} tables, ${a.tasks} tasks)`);
}
console.log(bad ? `\n${bad} difference(s).` : '\nEvery person sees exactly the same rows on Neon as on Supabase.');
await src.end(); await dst.end();
