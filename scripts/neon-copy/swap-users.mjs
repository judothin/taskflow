// ============================================================
// Give each person their Neon Auth ID in place of their old Supabase one.
//
// When someone signs up on Neon Auth with the email they used on Supabase
// (and has confirmed it), every place in the database that holds their old
// ID — profile, team memberships, task owners, subtasks, comments, reviews,
// chats, settings, anything — is changed to their new ID, so all their work
// is theirs again. Found by looking for the old IDs in every column, not
// by a list, so nothing is missed.
//
//   node swap-users.mjs             who matches, and where old IDs are; changes nothing
//   node swap-users.mjs --go        swap everyone who has signed up (all or nothing)
//   node swap-users.mjs --rehearse  swap everyone to made-up IDs, check, then undo
//
// Most people won't need this: signing in on Neon with their Supabase
// password moves them over by itself (api/claim-account.js). This is for
// anyone who signed up fresh instead, and for rehearsing.
//
// Safe to run again as more people sign up: whoever is already swapped has
// no old ID left to find. Only confirmed emails are matched, so nobody can
// take over someone's work by signing up with their address.
// ============================================================
import crypto from 'node:crypto';
import fs from 'node:fs';
import { db } from './db.mjs';
import { swapIds, whereIds } from '../../api/_lib/swapIds.mjs';

const GO = process.argv.includes('--go');
const REHEARSE = process.argv.includes('--rehearse');
const q = (id) => `"${String(id).replace(/"/g, '""')}"`;

const c = await db('dst');
const rows = async (sql, p) => (await c.query(sql, p)).rows;

// Who is who: old (copied from Supabase) and new (Neon Auth), by email.
const old = await rows('select id::text as id, lower(email) as email from supabase_auth.users order by created_at');
const fresh = await rows('select id::text as id, lower(email) as email, "emailVerified" as verified from neon_auth."user"');
const map = [];
const status = old.map(u => {
  const n = fresh.find(f => f.email === u.email);
  if (REHEARSE) { map.push({ from: u.id, to: crypto.randomUUID() }); return [u.email, 'rehearsal ID']; }
  if (fresh.some(f => f.id === u.id)) return [u.email, 'already swapped'];
  if (!n) return [u.email, 'not signed up on Neon yet'];
  if (!n.verified) return [u.email, 'signed up, email not confirmed yet'];
  map.push({ from: u.id, to: n.id });
  return [u.email, 'ready to swap'];
});
const mask = (e) => (e ? e.replace(/^(.).*?(@.*)$/, '$1…$2') : '(no email)');
console.log('People:');
status.forEach(([e, s]) => console.log(`  ${mask(e).padEnd(40)} ${s}`));

// Every column, in public and the copied users, that holds an old ID.
const found = await whereIds(c, old.map(u => u.id));
console.log(`\nOld IDs are in ${found.length} columns:`);
found.forEach(f => console.log(`  ${`${f.schema === 'public' ? '' : `${f.schema}.`}${f.tbl}.${f.col}`.padEnd(40)} ${String(f.n).padStart(5)} rows  (${f.type})`));

if (!GO && !REHEARSE) { console.log(`\n${map.length} ready to swap. Nothing changed. Run with --go to swap them.`); await c.end(); process.exit(0); }
if (!map.length) { console.log('\nNobody is ready to swap. Nothing changed.'); await c.end(); process.exit(0); }

await c.query('begin');
try {
  // The swap and its checks (no old IDs left, same rows, file addresses
  // untouched) are shared with api/claim-account.js.
  const r = await swapIds(c, map);
  if (r.cleared) console.log(`Cleared ${r.cleared} fresh sign-up rows that the old ones replace.`);
  console.log(`\nSwapped ${map.length} ${map.length === 1 ? 'person' : 'people'}: ${r.changed} values changed in ${r.columns} columns, links put back (${r.links}), no old IDs left, same rows in every table, file addresses untouched.`);

  if (REHEARSE) {
    // Does each person, under their new ID, see exactly what they see on
    // Supabase under the old one? (Rules read the ID from a stand-in for
    // auth.uid(), as in test-access.mjs; undone with the rest.)
    await c.query("create function public._test_uid() returns uuid language sql stable as $f$ select nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '')::uuid $f$");
    await c.query(fs.readFileSync(new URL('./neon-rules.sql', import.meta.url), 'utf8').replace(/auth\.uid\(\)/g, 'public._test_uid()'));
    const src = await db('src');
    const pub = (await rows("select tablename from pg_tables where schemaname = 'public' order by 1")).map(r => r.tablename);
    const sees = async (client, uid) => {
      const o = {};
      await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: 'authenticated' })]);
      await client.query('set local role authenticated');
      for (const t of pub) o[t] = (await client.query(`select count(*)::int as n from public.${q(t)}`)).rows[0].n;
      await client.query('reset role');
      return o;
    };
    let same = 0;
    await src.query('begin read only');
    for (const m of map) {
      const a = await sees(src, m.from);
      const b = await sees(c, m.to);
      const diff = pub.filter(t => a[t] !== b[t]);
      if (diff.length) console.log(`  ✗ one person differs: ${diff.map(t => `${t} ${a[t]} vs ${b[t]}`).join(', ')}`); else same += 1;
    }
    await src.query('rollback'); await src.end();
    console.log(`${same} of ${map.length} people see exactly what they see on Supabase under their new ID.`);
    await c.query('rollback'); console.log('Rehearsal: all of it undone. Nothing changed.');
  }
  else { await c.query('commit'); console.log('Saved.'); }
} catch (e) {
  await c.query('rollback');
  console.error(`\nStopped, nothing changed: ${e.message}`);
  process.exitCode = 1;
} finally { await c.end(); }
