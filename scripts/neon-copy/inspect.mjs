// Read-only look at both databases, for planning the rules move.
import { db } from './db.mjs';

const n = await db('dst');
const r = async (q) => (await n.query(q)).rows;
console.log('neon extensions', await r("select name, default_version, installed_version from pg_available_extensions where name in ('pg_session_jwt','pgcrypto','uuid-ossp','pg_graphql','pgjwt')"));
console.log('neon roles', (await r("select rolname from pg_roles where rolname not like 'pg_%' order by 1")).map(x => x.rolname));
console.log('neon auth functions', (await r("select p.proname from pg_proc p where p.pronamespace = 'auth'::regnamespace")).map(x => x.proname));
await n.end();

const s = await db('src');
const q = async (x) => (await s.query(x)).rows;
console.log('functions use', (await q(String.raw`select distinct m[1] f from pg_proc p, regexp_matches(pg_get_functiondef(p.oid), '((?:auth|storage|extensions|realtime)\.[a-z_]+)', 'g') m where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'`)).map(x => x.f));
console.log('policies use', (await q(String.raw`select distinct m[1] f from pg_policies, regexp_matches(coalesce(qual,'') || ' ' || coalesce(with_check,''), '((?:auth\.)?[a-z_]+)\(', 'g') m where schemaname = 'public'`)).map(x => x.f));
console.log('policy roles', await q("select roles::text, count(*)::int from pg_policies where schemaname = 'public' group by 1"));
console.log('triggers', await q("select c.relname, t.tgname, p.proname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal"));
console.log('tables without RLS', (await q("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity")).map(x => x.relname));
console.log('function languages', await q("select l.lanname, count(*)::int from pg_proc p join pg_language l on l.oid = p.prolang where pronamespace = 'public'::regnamespace group by 1"));
console.log('realtime publication', (await q("select tablename from pg_publication_tables where pubname = 'supabase_realtime'")).map(x => x.tablename));
await s.end();
