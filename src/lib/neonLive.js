// Live updates on Neon, in place of Supabase's realtime channels.
//
// The database notes every change to the watched tables in live_changes
// (IDs only; see scripts/neon-copy/live.mjs). One poll of that table, shared
// by every open view, hands each change to the listeners that match it, with
// the changed row read back through the normal access rules, so a listener
// gets the same { eventType, new, old } as from Supabase.
//
// Broadcasts and presence (typing, online dots, the scan notice) ride the
// same poll: send() and track() write a small row to live_signals, which
// the database lets only the right people read (scripts/neon-copy/
// signals.mjs), and every open Kordelo picks it up on its next poll.
//
// Polls every few seconds while Kordelo is in front, every half minute in
// the background, and not at all with nothing listening.
import { isIdle, onIdleChange } from './idle';

const FRONT_MS = 3000;
const BACK_MS = 30000;
const BATCH = 500;

const listeners = new Set(); // { table, event, filter: [col, value] | null, cb }
const signalSubs = new Set(); // channels listening for broadcasts or presence
let lastSignal = null; // the newest signal seen
const PRESENCE_MS = 20000; // how often an open Kordelo says it's still here
const PRESENCE_TTL = 65000; // gone after this long without a word
// This page, so a channel can skip its own broadcasts (self: false).
const TAB = Math.random().toString(36).slice(2, 10);
const listening = () => listeners.size > 0 || signalSubs.size > 0;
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
  if (busy || !listening()) return;
  busy = true;
  try {
    await Promise.all([pollChanges(), pollSignals()]);
  } finally {
    busy = false;
  }
}

async function pollChanges() {
  if (!listeners.size) return;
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
  } catch { /* try again next time */ }
}

async function pollSignals() {
  if (!signalSubs.size) return;
  try {
    let q = client.from('live_signals').select('id, at, topic, event, payload, sender').order('id').limit(BATCH);
    // First look: just who's around (the last minute or so), no old broadcasts.
    const first = lastSignal == null;
    q = first ? q.gt('at', new Date(Date.now() - PRESENCE_TTL).toISOString()) : q.gt('id', lastSignal);
    const { data, error } = await q;
    if (error) return;
    if (data?.length) lastSignal = data[data.length - 1].id;
    else if (first) lastSignal = 0;
    (data || []).forEach(sig => {
      if (first && !sig.event.startsWith('__')) return;
      signalSubs.forEach(ch => ch._signal(sig));
    });
    signalSubs.forEach(ch => ch._expire());
  } catch { /* try again next time */ }
}

function schedule() {
  clearTimeout(timer);
  timer = 0;
  if (!listening()) return;
  timer = setTimeout(async () => { await poll(); schedule(); }, isIdle() ? BACK_MS : FRONT_MS);
}

// Back in front: catch up straight away.
onIdleChange((idle) => { if (!idle && listening()) { poll().then(schedule); } });

function start() {
  if (timer || busy) return;
  poll().then(schedule);
}

/**
 * A channel shaped like Supabase's: postgres_changes, broadcast and
 * presence listeners, send(), track() and presenceState().
 */
export function liveChannel(db, name, opts = {}) {
  client = db;
  const mine = [];
  const casts = []; // { event, cb }
  const presence = { sync: [], join: [], leave: [] };
  const self = !!opts?.config?.broadcast?.self;
  const key = opts?.config?.presence?.key || TAB;
  const here = new Map(); // presence key → { meta, seen }
  let tracked = null; // what we said about ourselves
  let beat = 0;
  let closed = false; // removed: a late subscribe callback or track() does nothing

  const fire = (kind, arg) => presence[kind].forEach(cb => { try { cb(arg); } catch (e) { console.error(e); } });
  const say = (event, payload) => client.from('live_signals')
    .insert({ topic: name, event, payload: { ...payload, __tab: TAB } })
    .then(() => 'ok', () => 'error');

  const ch = {
    topic: name,
    on(type, o, cb) {
      if (typeof cb !== 'function') return ch;
      if (type === 'postgres_changes' && o?.table) {
        mine.push({ table: o.table, event: o.event || '*', filter: parseFilter(o.filter), cb });
      } else if (type === 'broadcast') {
        casts.push({ event: o?.event || '*', cb });
      } else if (type === 'presence' && presence[o?.event]) {
        presence[o.event].push(cb);
      }
      return ch;
    },
    subscribe(cb) {
      mine.forEach(l => listeners.add(l));
      if (casts.length || presence.sync.length || presence.join.length || presence.leave.length) signalSubs.add(ch);
      start();
      if (typeof cb === 'function') setTimeout(() => { if (!closed) cb('SUBSCRIBED'); }, 0);
      return ch;
    },
    unsubscribe() {
      closed = true;
      mine.forEach(l => listeners.delete(l));
      signalSubs.delete(ch);
      if (tracked) { say('__leave', { key }); tracked = null; }
      clearInterval(beat);
      if (!listening()) { clearTimeout(timer); timer = 0; last = null; lastSignal = null; }
      return Promise.resolve('ok');
    },
    send(msg) {
      if (msg?.type !== 'broadcast' || !msg.event) return Promise.resolve('error');
      return say(msg.event, msg.payload || {});
    },
    track(meta = {}) {
      if (closed) return Promise.resolve('error');
      tracked = meta;
      // Show yourself straight away, then keep saying you're here.
      ch._signal({ topic: name, event: '__presence', payload: { key, meta, __tab: TAB } });
      say('__presence', { key, meta });
      clearInterval(beat);
      beat = setInterval(() => { if (tracked) say('__presence', { key, meta: tracked }); }, PRESENCE_MS);
      return Promise.resolve('ok');
    },
    untrack() {
      if (!tracked) return Promise.resolve('ok');
      tracked = null;
      clearInterval(beat);
      ch._signal({ topic: name, event: '__leave', payload: { key, __tab: TAB } });
      return say('__leave', { key });
    },
    presenceState() {
      const out = {};
      here.forEach((v, k) => { out[k] = [v.meta]; });
      return out;
    },
    // From the poll: one signal on any topic.
    _signal(sig) {
      if (sig.topic !== name) return;
      const p = sig.payload || {};
      if (sig.event === '__presence' && p.key) {
        const had = here.has(p.key);
        here.set(p.key, { meta: p.meta || {}, seen: Date.now() });
        if (!had) { fire('join', { key: p.key, newPresences: [p.meta || {}] }); fire('sync'); }
        return;
      }
      if (sig.event === '__leave' && p.key) {
        if (p.key === key && p.__tab !== TAB) return; // another tab of yours left; this one's still here
        if (here.delete(p.key)) { fire('leave', { key: p.key }); fire('sync'); }
        return;
      }
      if (!self && p.__tab === TAB) return;
      const { __tab, ...payload } = p;
      casts.filter(c => c.event === '*' || c.event === sig.event).forEach(c => {
        try { c.cb({ type: 'broadcast', event: sig.event, payload }); } catch (e) { console.error(e); }
      });
    },
    // From the poll: drop anyone who's gone quiet.
    _expire() {
      const now = Date.now();
      let gone = false;
      here.forEach((v, k) => {
        if (k === key && tracked) return;
        if (now - v.seen > PRESENCE_TTL) { here.delete(k); gone = true; fire('leave', { key: k }); }
      });
      if (gone) fire('sync');
    },
  };
  return ch;
}
