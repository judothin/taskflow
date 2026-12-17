// ============================================================
// Give people their Neon Auth ID in place of their Supabase one, in every
// place the database holds it. Shared by scripts/neon-copy/swap-users.mjs
// (everyone at once, by hand) and api/claim-account.js (one person, at
// their first sign-in on Neon).
//
// IDs are found by looking in every column, not from a list, so nothing is
// missed: profile, team memberships, task owners and creators, subtasks,
// comments and likes, reviews, chats, settings… Except in a file's address
// (…/avatars/<id>.jpg, …/backgrounds/<id>/…): the file stays where it is.
//
// The caller opens the transaction and commits it; swapIds checks its own
// work and throws if anything is off, so a rollback leaves everything as it
// was. Needs the database owner (it lifts links and pauses triggers).
// ============================================================
const q = (id) => `"${String(id).replace(/"/g, '""')}"`;

/** Every column that could hold an ID: uuid, text, json, and arrays of them. */
export async function idColumns(client) {
  return (await client.query(`
    select n.nspname as schema, c.relname as tbl, a.attname as col, format_type(a.atttypid, a.atttypmod) as type
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'supabase_auth') and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
      and a.attgenerated = '' and format_type(a.atttypid, null) ~ '^(uuid|text|character varying|json|jsonb)(\\[\\])?$'`)).rows;
}

/** The columns where any of ids appears, with how many rows. */
export async function whereIds(client, ids, cols) {
  const found = [];
  if (!ids.length) return found;
  const pattern = ids.join('|');
  for (const k of cols || await idColumns(client)) {
    const { rows: [{ n }] } = await client.query(`select count(*)::int as n from ${q(k.schema)}.${q(k.tbl)} where ${q(k.col)}::text ~ $1`, [pattern]);
    if (n) found.push({ ...k, n });
  }
  return found;
}

/**
 * Swap each { from, to } in map. Inside the caller's transaction.
 * Returns { changed, columns, links, cleared }.
 */
export async function swapIds(client, map) {
  if (!map.length) return { changed: 0, columns: 0, links: 0, cleared: 0 };
  const rows = async (sql, p) => (await client.query(sql, p)).rows;
  const cols = await idColumns(client);
  const found = await whereIds(client, map.map(m => m.from), cols);
  const tables = [...new Set(cols.map(k => `${q(k.schema)}.${q(k.tbl)}`))];
  const count = async () => { const o = {}; for (const t of tables) o[t] = (await rows(`select count(*)::int as n from ${t}`))[0].n; return o; };
  const filePattern = `/(${map.map(m => m.from).join('|')})`;
  const fileRefs = async () => { let n = 0; for (const f of found) n += (await rows(`select count(*)::int as n from ${q(f.schema)}.${q(f.tbl)} where ${q(f.col)}::text ~ $1`, [filePattern]))[0].n; return n; };
  const before = await count();
  const filesBefore = await fileRefs();

  // Old ID → new ID as text anywhere in a value (IDs are unique enough that
  // nothing else looks like one), except right after a "/".
  await client.query('create temp table if not exists swap_map (old_id text primary key, new_id text not null) on commit drop');
  await client.query('delete from swap_map');
  for (const m of map) await client.query('insert into swap_map values ($1, $2)', [m.from, m.to]);
  await client.query(`create or replace function pg_temp.swap(s text) returns text language plpgsql as $f$
    declare m record; begin
      if s is null then return null; end if;
      for m in select old_id, new_id from swap_map loop s := regexp_replace(s, '(?<!/)' || m.old_id, m.new_id, 'g'); end loop;
      return s; end $f$`);

  // Links between tables are lifted while IDs change on both ends, then put
  // back (and so checked) after. Triggers stay off meanwhile: this isn't
  // anyone editing.
  const fks = await rows(`select conrelid::regclass::text as tbl, conname, pg_get_constraintdef(oid) as def
    from pg_constraint where contype = 'f' and connamespace in ('public'::regnamespace, 'supabase_auth'::regnamespace)`);
  for (const f of fks) await client.query(`alter table ${f.tbl} drop constraint ${q(f.conname)}`);

  // Signing up on Neon may have made a fresh, empty profile (level,
  // settings…) under the new ID. Where the person's old row exists, the
  // fresh one goes so the old one can take the ID. One-column keys only, and
  // only now the links are lifted, so nothing else goes with it.
  const keyed = await rows(`select n.nspname as schema, c.relname as tbl, a.attname as col
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
    where k.contype in ('p', 'u') and array_length(k.conkey, 1) = 1 and n.nspname in ('public', 'supabase_auth')`);
  let cleared = 0;
  for (const k of keyed) {
    if (!found.some(f => f.schema === k.schema && f.tbl === k.tbl && f.col === k.col)) continue;
    for (const m of map) {
      const r = await client.query(`delete from ${q(k.schema)}.${q(k.tbl)} where ${q(k.col)}::text = $1
        and exists (select 1 from ${q(k.schema)}.${q(k.tbl)} where ${q(k.col)}::text = $2)`, [m.to, m.from]);
      cleared += r.rowCount;
    }
  }
  const touched = [...new Set(found.map(f => `${q(f.schema)}.${q(f.tbl)}`))];
  for (const t of touched) await client.query(`alter table ${t} disable trigger user`);

  const swapPattern = `(^|[^/])(${map.map(m => m.from).join('|')})`;
  let changed = 0;
  for (const f of found) {
    const res = await client.query(`update ${q(f.schema)}.${q(f.tbl)} set ${q(f.col)} = pg_temp.swap(${q(f.col)}::text)::${f.type}
      where ${q(f.col)}::text ~ $1`, [swapPattern]);
    changed += res.rowCount;
  }

  // A direct message's key has its two people smallest ID first, so the
  // chat is found again; swapped IDs can change which is smaller.
  await client.query(`update public.chats set dm_key = 'dm:' || split_part(dm_key, ':', 2) || ':'
      || least(split_part(dm_key, ':', 3)::uuid, split_part(dm_key, ':', 4)::uuid) || ':'
      || greatest(split_part(dm_key, ':', 3)::uuid, split_part(dm_key, ':', 4)::uuid)
    where dm_key like 'dm:%:%:%'`);
  for (const t of touched) await client.query(`alter table ${t} enable trigger user`);
  for (const f of fks) await client.query(`alter table ${f.tbl} add constraint ${q(f.conname)} ${f.def}`);

  // Checks: none of the old IDs left (outside file addresses), file
  // addresses as they were, and no table gained or lost a row other than
  // the fresh duplicates cleared above.
  let left = 0;
  for (const k of cols) left += (await rows(`select count(*)::int as n from ${q(k.schema)}.${q(k.tbl)} where ${q(k.col)}::text ~ $1`, [swapPattern]))[0].n;
  const after = await count();
  const lost = Object.keys(before).reduce((n, t) => n + (before[t] - after[t]), 0);
  if (left) throw new Error(`check failed: ${left} old IDs left`);
  if (lost !== cleared || Object.keys(before).some(t => after[t] > before[t])) throw new Error('check failed: row counts changed');
  if (await fileRefs() !== filesBefore) throw new Error('check failed: file addresses changed');
  return { changed, columns: found.length, links: fks.length, cleared };
}
