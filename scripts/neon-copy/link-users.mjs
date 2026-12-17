// ============================================================
// Point every link to a user at Neon Auth's users (neon_auth."user") in
// place of the users copied from Supabase (supabase_auth.users), so people
// who sign up on Neon can have a profile, join teams and so on.
//
//   node link-users.mjs        show what would change; changes nothing
//   node link-users.mjs --go   change them (all or nothing)
//
// The links are added NOT VALID: they hold for every new or changed row,
// but rows still under a Supabase ID (people who haven't signed up on Neon
// yet, until swap-users.mjs gives them their Neon ID) are left alone.
// Order: copy.mjs → rules.mjs --apply → this → people sign up → swap-users.mjs.
// ============================================================
import { db } from './db.mjs';

const GO = process.argv.includes('--go');
const c = await db('dst');
const fks = (await c.query(`select conrelid::regclass::text as tbl, conname, pg_get_constraintdef(oid) as def
  from pg_constraint where contype = 'f' and confrelid = 'supabase_auth.users'::regclass order by 1, 2`)).rows;
const next = fks.map(f => ({ ...f, to: `${f.def.replace(/REFERENCES supabase_auth\.users\(id\)/, 'REFERENCES neon_auth."user"(id)')} NOT VALID` }));
next.forEach(f => console.log(`  ${f.tbl}.${f.conname}\n     ${f.to}`));
if (!fks.length) { console.log('No links point at supabase_auth.users. Nothing to do.'); await c.end(); process.exit(0); }
if (!GO) { console.log(`\n${fks.length} links would move. Nothing changed. Run with --go.`); await c.end(); process.exit(0); }
try {
  await c.query('begin');
  for (const f of next) {
    await c.query(`alter table ${f.tbl} drop constraint "${f.conname}"`);
    await c.query(`alter table ${f.tbl} add constraint "${f.conname}" ${f.to}`);
  }
  await c.query('commit');
  console.log(`\nMoved ${fks.length} links to neon_auth."user".`);
} catch (e) {
  await c.query('rollback');
  console.error(`Stopped, nothing changed: ${e.message}`);
  process.exitCode = 1;
} finally { await c.end(); }
