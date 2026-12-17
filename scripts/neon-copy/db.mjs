// Shared: connect to Supabase (src) or Neon (dst) from ../../.env.neon.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
const here = path.dirname(fileURLToPath(import.meta.url));
export function env() {
  return Object.fromEntries(fs.readFileSync(path.resolve(here, '../../.env.neon'), 'utf8').split(/\r?\n/)
    .filter(x => /^[A-Z_]+=/.test(x)).map(x => [x.split('=')[0], x.slice(x.indexOf('=') + 1).trim()]));
}
export async function db(which) {
  const u = new URL(env()[which === 'src' ? 'SUPABASE_DB_URL' : 'NEON_DATABASE_URL']);
  u.searchParams.delete('sslmode'); u.searchParams.delete('channel_binding');
  const c = new pg.Client({ connectionString: u.toString(), ssl: { rejectUnauthorized: false } });
  await c.connect();
  return c;
}
