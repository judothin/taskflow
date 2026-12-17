// Live updates on Neon, in place of Supabase's realtime channels.
//
// The database notes every change to the watched tables in live_changes
// (IDs only; see scripts/neon-copy/live.mjs). One poll of that table, shared
// by every open view, hands each change to the listeners that match it, with
// the changed row read back through the normal access rules, so a listener
// gets the same { eventType, new, old } as from Supabase.
//
// Polls every few seconds while Ellva is in front, every half minute in
// the background, and not at all with nothing listening.
import { isIdle, onIdleChange } from './idle';

const FRONT_MS = 3000;
const BACK_MS = 30000;
const BATCH = 500;

const listeners = new Set(); // { table, event, filter: [col, value] | null, cb }
let client = null;
let last = null; // the newest note seen
let timer = 0;
let busy = false;

// "team_id=eq.<id>" → ['team_id', '<id>']
const parseFilter = (f) => {
  const m = /^(\w+)=eq\.(.+)$/.exec(f || '');
  return m ? [m[1], m[2]] : null;
};

const matches = (l, n) => l.table === n.tbl
  && (l.event === '*' || l.event === n.op)
  && (!l.filter || String(n.keys?.[l.filter[0]] ?? '') === l.filter[1]);

async function rowsFor(table, ids) {
  if (!ids.length) return new Map();
  const { data } = await client.from(table).select('*').in('id', ids);
  return new Map((data || []).map(r => [r.id, r]));
}

async function poll() {
  if (busy || !listeners.size) return;
  busy = true;
  try {
    if (last == null) {
      const { data } = await client.from('live_changes').select('id').order('id', { ascending: false }).limit(1);
      last = data?.[0]?.id ?? 0;
      return;
    }
    const { data, error } = await client.from('live_changes').select('id, tbl, op, keys')
      .gt('id', last).order('id').limit(BATCH);
    if (error || !data?.length) return;
    last = data[data.length - 1].id;
    const wanted = data.filter(n => [...listeners].some(l => matches(l, n)));
    // The rows that were added or changed, read under your access rules:
    // a change to a row you can't see reaches nobody.
    const byTable = {};
    wanted.forEach(n => { if (n.op !== 'DELETE' && n.keys?.id) (byTable[n.tbl] ||= new Set()).add(n.keys.id); });
    const rows = {};
    await Promise.all(Object.entries(byTable).map(async ([t, ids]) => { rows[t] = await rowsFor(t, [...ids]); }));
    for (const n of wanted) {
      let row = n.keys || {};
      if (n.op !== 'DELETE' && n.keys?.id) {
        row = rows[n.tbl]?.get(n.keys.id);
        if (!row) continue;
      }
      const payload = {
        schema: 'public', table: n.tbl, eventType: n.op, commit_timestamp: new Date().toISOString(),
        new: n.op === 'DELETE' ? {} : row, old: n.op === 'DELETE' ? row : {}, errors: null,
      };
      [...listeners].filter(l => matches(l, n)).forEach(l => { try { l.cb(payload); } catch (e) { console.error(e); } });
    }
    if (data.length === BATCH) setTimeout(poll, 0); // more waiting
  } catch { /* try again next time */ } finally {
    busy = false;
  }
}

function schedule() {
  clearTimeout(timer);
  if (!listeners.size) return;
  timer = setTimeout(async () => { await poll(); schedule(); }, isIdle() ? BACK_MS : FRONT_MS);
}

// Back in front: catch up straight away.
onIdleChange((idle) => { if (!idle && listeners.size) { poll().then(schedule); } });

/** A channel shaped like Supabase's. Only postgres_changes listeners are live. */
export function liveChannel(db, name) {
  client = db;
  const mine = [];
  const ch = {
    topic: name,
    on(type, opts, cb) {
      if (type === 'postgres_changes' && opts?.table && typeof cb === 'function') {
        mine.push({ table: opts.table, event: opts.event || '*', filter: parseFilter(opts.filter), cb });
      }
      return ch;
    },
    subscribe(cb) {
      const first = !listeners.size;
      mine.forEach(l => listeners.add(l));
      if (first) { last = null; poll().then(schedule); }
      if (typeof cb === 'function') setTimeout(() => cb(mine.length ? 'SUBSCRIBED' : 'CLOSED'), 0);
      return ch;
    },
    unsubscribe() { mine.forEach(l => listeners.delete(l)); if (!listeners.size) clearTimeout(timer); return Promise.resolve('ok'); },
    // Typing, online dots and broadcasts aren't on Neon (yet).
    send: () => Promise.resolve('ok'),
    track: () => Promise.resolve('ok'),
    untrack: () => Promise.resolve('ok'),
    presenceState: () => ({}),
  };
  return ch;
}
