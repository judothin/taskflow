// ============================================================
// Copy Kordelo's database from Supabase to a Neon branch.
//
//   cd scripts/neon-copy && npm install
//   node copy.mjs            look only: lists what would be copied, changes nothing
//   node copy.mjs --go       copy into Neon (stops if Neon already has these tables)
//   node copy.mjs --go --replace   drop Kordelo's tables in Neon first, then copy
//   node copy.mjs --check    compare row counts, Supabase vs Neon
//
// Reads both connection strings from .env.neon in the project root:
//   SUPABASE_DB_URL=postgresql://...   (Supabase → Connect → Session pooler)
//   NEON_DATABASE_URL=postgresql://... (Neon → your branch → Connect)
//
// What comes across: every table in the public schema (columns, primary
// keys, unique and foreign keys, checks, indexes, enum types) with all its
// rows, and the users (auth.users: id, email, name details, dates) so
// everything that points at a person still lines up. Not copied: passwords
// (people sign in again), Supabase's row-level security policies,
// triggers and functions, which depend on Supabase's auth.
// Supabase is only ever read.
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.resolve(here, '../../.env.neon');
const args = new Set(process.argv.slice(2));
const GO = args.has('--go');
const REPLACE = args.has('--replace');
const CHECK = args.has('--check');

function readEnv() {
  if (!fs.existsSync(envFile)) throw new Error(`No ${envFile}. Make it with SUPABASE_DB_URL=... and NEON_DATABASE_URL=...`);
  const env = {};
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  for (const k of ['SUPABASE_DB_URL', 'NEON_DATABASE_URL']) if (!env[k]) throw new Error(`${k} is missing from .env.neon`);
  return env;
}

// Where a connection string points, without its password.
const where = (url) => { try { const u = new URL(url); return `${u.hostname}/${u.pathname.slice(1) || 'postgres'} as ${u.username}`; } catch { return '(unreadable connection string)'; } };
const q = (id) => `"${String(id).replace(/"/g, '""')}"`;

async function connect(url, raw) {
  const clean = url.replace(/([?&])sslmode=[^&]*&?/, '$1').replace(/[?&]$/, '');
  const c = new pg.Client({
    connectionString: clean,
    ssl: { rejectUnauthorized: false },
    // Values stay as Postgres text, so json, arrays, dates and bytea go
    // back in exactly as they came out.
    ...(raw ? { types: { getTypeParser: () => (v) => v } } : {}),
  });
  await c.connect();
  return c;
}

// ── Reading Supabase's layout ───────────────────────────────
async function readLayout(src) {
  const { rows: tables } = await src.query(`
    select c.oid, c.relname as name
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r','p') order by c.relname`);
  const { rows: cols } = await src.query(`
    select a.attrelid as oid, a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
      a.attnotnull as notnull, pg_get_expr(d.adbin, d.adrelid) as def, a.attidentity as ident, a.attgenerated as gen
    from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where a.attrelid in (select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','p'))
      and a.attnum > 0 and not a.attisdropped order by a.attrelid, a.attnum`);
  const { rows: cons } = await src.query(`
    select conrelid as oid, conname as name, contype as type, pg_get_constraintdef(oid) as def, confrelid
    from pg_constraint where connamespace = 'public'::regnamespace and contype in ('p','u','f','c') order by conrelid, contype`);
  const { rows: idx } = await src.query(`
    select i.indrelid as oid, pg_get_indexdef(i.indexrelid) as def
    from pg_index i join pg_class c on c.oid = i.indexrelid
    where c.relnamespace = 'public'::regnamespace
      and not exists (select 1 from pg_constraint k where k.conindid = i.indexrelid)`);
  const { rows: enums } = await src.query(`
    select t.typname as name, array_agg(e.enumlabel order by e.enumsortorder)::text as labels
    from pg_type t join pg_enum e on e.enumtypid = t.oid
    where t.typnamespace = 'public'::regnamespace group by t.typname`);
  const { rows: views } = await src.query(`select viewname from pg_views where schemaname = 'public'`);
  const { rows: funcs } = await src.query(`select count(*)::int as n from pg_proc where pronamespace = 'public'::regnamespace`);
  const { rows: pols } = await src.query(`select count(*)::int as n from pg_policies where schemaname = 'public'`);
  const { rows: userCols } = await src.query(`
    select column_name from information_schema.columns where table_schema = 'auth' and table_name = 'users'`);
  const byOid = (list) => { const m = new Map(); list.forEach(r => { if (!m.has(String(r.oid))) m.set(String(r.oid), []); m.get(String(r.oid)).push(r); }); return m; };
  const C = byOid(cols); const K = byOid(cons); const I = byOid(idx);
  const names = new Map(tables.map(t => [String(t.oid), t.name]));
  return {
    tables: tables.map(t => ({
      name: t.name,
      cols: C.get(String(t.oid)) || [],
      cons: K.get(String(t.oid)) || [],
      idx: (I.get(String(t.oid)) || []).map(r => r.def),
      deps: [...new Set((K.get(String(t.oid)) || []).filter(k => k.type === 'f' && names.has(String(k.confrelid))).map(k => names.get(String(k.confrelid))))],
    })),
    enums, views: views.map(v => v.viewname), funcs: funcs[0].n, policies: pols[0].n,
    userCols: new Set(userCols.map(r => r.column_name)),
  };
}

// A default Neon can run: Supabase's auth and extension-schema calls are
// dropped or made plain.
const notes = [];
function fixDefault(table, col, def) {
  if (!def) return null;
  if (/\bauth\./.test(def)) { notes.push(`${table}.${col}: dropped default ${def} (Supabase auth)`); return null; }
  return def.replace(/\bextensions\./g, '');
}

function tableSql(t) {
  const lines = t.cols.map(c => {
    let s = `  ${q(c.name)} ${c.type}`;
    if (c.gen === 's') return `${s} generated always as (${c.def}) stored`;
    if (c.ident) s += ' generated by default as identity';
    else { const d = fixDefault(t.name, c.name, c.def); if (d) s += ` default ${d}`; }
    // Raw text from Postgres: true is 't'.
    if (c.notnull === 't' || c.notnull === true) s += ' not null';
    return s;
  });
  t.cons.filter(k => k.type === 'p').forEach(k => lines.push(`  constraint ${q(k.name)} ${k.def}`));
  return `create table public.${q(t.name)} (\n${lines.join(',\n')}\n);`;
}

// Parents before children; tables in a loop still go (their foreign keys
// are added after all the rows are in, so order is only for neatness).
function inOrder(tables) {
  const by = new Map(tables.map(t => [t.name, t]));
  const out = []; const seen = new Set();
  const visit = (t, stack = new Set()) => {
    if (seen.has(t.name) || stack.has(t.name)) return;
    stack.add(t.name);
    t.deps.forEach(d => by.get(d) && d !== t.name && visit(by.get(d), stack));
    seen.add(t.name); out.push(t);
  };
  tables.forEach(t => visit(t));
  return out;
}

// ── Users ───────────────────────────────────────────────────
const USER_COLS = ['id', 'email', 'phone', 'raw_user_meta_data', 'raw_app_meta_data', 'email_confirmed_at', 'last_sign_in_at', 'created_at', 'updated_at', 'banned_until', 'deleted_at'];
const USERS_SQL = `
create schema if not exists supabase_auth;
create table if not exists supabase_auth.users (
  id uuid primary key,
  email text,
  phone text,
  raw_user_meta_data jsonb,
  raw_app_meta_data jsonb,
  email_confirmed_at timestamptz,
  last_sign_in_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  banned_until timestamptz,
  deleted_at timestamptz
);`;

// ── Copying rows ────────────────────────────────────────────
async function copyRows(src, dst, schema, table, colNames, label, toSchema = schema) {
  const { rows: [{ n }] } = await src.query(`select count(*)::int as n from ${schema}.${q(table)}`);
  if (!n) { console.log(`  ${label}: 0 rows`); return 0; }
  const list = colNames.map(q).join(', ');
  const per = Math.max(1, Math.min(500, Math.floor(30000 / colNames.length)));
  let done = 0;
  await src.query('begin isolation level repeatable read read only');
  try {
    await src.query(`declare cur no scroll cursor for select ${list} from ${schema}.${q(table)}`);
    for (;;) {
      const { rows } = await src.query(`fetch ${per} from cur`);
      if (!rows.length) break;
      const params = []; const tuples = [];
      rows.forEach(r => {
        tuples.push(`(${colNames.map(c => { params.push(r[c]); return `$${params.length}`; }).join(', ')})`);
      });
      await dst.query(`insert into ${toSchema}.${q(table)} (${list}) overriding system value values ${tuples.join(', ')}`, params);
      done += rows.length;
      process.stdout.write(`\r  ${label}: ${done} / ${n}`);
    }
    await src.query('close cur');
  } finally { await src.query('commit'); }
  process.stdout.write('\n');
  return done;
}

async function counts(c, layout, isSrc) {
  const out = {};
  for (const t of layout.tables) {
    try { const { rows } = await c.query(`select count(*)::int as n from public.${q(t.name)}`); out[t.name] = rows[0].n; } catch { out[t.name] = null; }
  }
  try { const { rows } = await c.query(isSrc ? 'select count(*)::int as n from auth.users' : 'select count(*)::int as n from supabase_auth.users'); out['auth.users'] = rows[0].n; } catch { out['auth.users'] = null; }
  return out;
}

// ── Main ────────────────────────────────────────────────────
async function main() {
  const env = readEnv();
  console.log(`From (Supabase, read only): ${where(env.SUPABASE_DB_URL)}`);
  console.log(`To   (Neon):                ${where(env.NEON_DATABASE_URL)}\n`);
  const src = await connect(env.SUPABASE_DB_URL, true);
  const dst = await connect(env.NEON_DATABASE_URL, true);
  try {
    const layout = await readLayout(src);
    const order = inOrder(layout.tables);
    const srcCounts = await counts(src, layout, true);

    if (CHECK || !GO) {
      const dstCounts = CHECK ? await counts(dst, layout) : {};
      const rows = [['auth.users', srcCounts['auth.users']], ...order.map(t => [t.name, srcCounts[t.name]])];
      console.log(CHECK ? 'Table                               Supabase      Neon' : 'Would copy:');
      let bad = 0;
      rows.forEach(([name, n]) => {
        if (CHECK) {
          const m = dstCounts[name];
          if (m !== n) bad += 1;
          console.log(`${m === n ? '  ' : '✗ '}${name.padEnd(34)}${String(n ?? '-').padStart(8)}${String(m ?? 'missing').padStart(10)}`);
        } else console.log(`  ${name.padEnd(34)}${String(n).padStart(8)} rows`);
      });
      if (CHECK) { console.log(bad ? `\n${bad} table(s) differ.` : '\nEverything matches.'); return; }
      console.log(`\nAlso: ${layout.enums.length} enum type(s). Not copied: ${layout.views.length} view(s)${layout.views.length ? ` (${layout.views.join(', ')})` : ''}, ${layout.funcs} function(s), ${layout.policies} row-level security policies, and passwords.`);
      console.log('\nNothing was changed. Run with --go to copy.');
      return;
    }

    // Neon must be empty of these tables, unless told to replace them.
    const { rows: there } = await dst.query(`select tablename from pg_tables where schemaname = 'public' and tablename = any($1)`, [order.map(t => t.name)]);
    const { rows: [{ users }] } = await dst.query(`select (to_regclass('supabase_auth.users') is not null)::int as users`);
    if ((there.length || users === '1') && !REPLACE) {
      console.log(`Neon already has ${there.length} of these tables${users === '1' ? ' and auth.users' : ''}. Nothing changed.\nRun with --go --replace to drop them there and copy again.`);
      return;
    }

    await dst.query('begin');
    try {
      if (REPLACE) {
        for (const t of there) await dst.query(`drop table if exists public.${q(t.tablename)} cascade`);
        await dst.query('drop table if exists supabase_auth.users cascade');
        for (const e of layout.enums) await dst.query(`drop type if exists public.${q(e.name)} cascade`);
      }
      console.log('Making tables…');
      await dst.query('create extension if not exists pgcrypto');
      await dst.query('create extension if not exists "uuid-ossp"');
      await dst.query(USERS_SQL);
      for (const e of layout.enums) {
        const labels = e.labels.replace(/^\{|\}$/g, '').split(',').map(l => `'${l.replace(/^"|"$/g, '').replace(/'/g, "''")}'`);
        await dst.query(`create type public.${q(e.name)} as enum (${labels.join(', ')})`);
      }
      for (const t of order) await dst.query(tableSql(t));

      console.log('Copying rows…');
      const userCols = USER_COLS.filter(c => layout.userCols.has(c));
      await copyRows(src, dst, 'auth', 'users', userCols, 'auth.users', 'supabase_auth');
      for (const t of order) {
        const colNames = t.cols.filter(c => c.gen !== 's').map(c => c.name);
        await copyRows(src, dst, 'public', t.name, colNames, t.name);
      }

      console.log('Adding keys, checks and indexes…');
      const later = [];
      for (const t of order) {
        // Links to users point at the copied users (supabase_auth), not Neon's auth.
        for (const k of t.cons.filter(x => x.type !== 'p')) later.push([`${t.name}.${k.name}`, `alter table public.${q(t.name)} add constraint ${q(k.name)} ${k.def.replace(/REFERENCES auth\.users\b/g, 'REFERENCES supabase_auth.users')}`]);
        for (const d of t.idx) later.push([`${t.name} index`, d.replace(/^CREATE (UNIQUE )?INDEX /, 'CREATE $1INDEX IF NOT EXISTS ')]);
      }
      for (const [label, sql] of later) {
        await dst.query('savepoint s');
        try { await dst.query(sql); await dst.query('release savepoint s'); } catch (e) { await dst.query('rollback to savepoint s'); notes.push(`${label}: skipped (${e.message})`); }
      }

      // Counters pick up after the highest copied value.
      const { rows: seqs } = await dst.query(`
        select n.nspname as s, c.relname as t, a.attname as col, pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) as seq
        from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and a.attnum > 0 and not a.attisdropped
          and pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) is not null`);
      for (const s of seqs) {
        await dst.query(`select setval($1, coalesce((select max(${q(s.col)}) from ${q(s.s)}.${q(s.t)}), 0) + 1, false)`, [s.seq]);
      }
      await dst.query('commit');
    } catch (e) {
      await dst.query('rollback');
      throw new Error(`Stopped, and Neon was put back as it was: ${e.message}`);
    }

    console.log('\nDone. Checking counts…');
    const dstCounts = await counts(dst, layout);
    const off = Object.keys(srcCounts).filter(k => srcCounts[k] !== dstCounts[k]);
    console.log(off.length ? `Differ: ${off.map(k => `${k} ${srcCounts[k]} vs ${dstCounts[k]}`).join(', ')}` : `All ${Object.keys(srcCounts).length} tables match.`);
    if (notes.length) console.log(`\nNotes:\n${notes.map(n => `  - ${n}`).join('\n')}`);
  } finally {
    await src.end(); await dst.end();
  }
}

main().catch(e => { console.error(`\n${e.message}`); process.exit(1); });
