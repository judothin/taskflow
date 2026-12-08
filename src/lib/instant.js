// ── Instant page data ─────────────────────────────────────────
// Pages open with what they showed last time, straight away, and refresh
// quietly behind — no skeletons or half-filled screens when you switch.
//
//   peek(key)                 the last value, or undefined (memory, then localStorage)
//   keep(key, value, opts)    remember a value (opts.persist: false = memory only)
//   fetchInto(key, fetcher)   run fetcher once (calls at the same time share it), keep the result
//
// Keys carry the team (and user, where it matters), so switching
// organization never shows another one's data. The shell prefetches the
// main pages in the background (lib/pagePrefetch) so the first visit is
// instant too.

const mem = new Map();
const inflight = new Map();
const LS = 'tf-i:';
const MAX_PERSIST = 1_500_000; // chars; bigger lists stay in memory only

export function peek(key) {
  if (!key) return undefined;
  if (mem.has(key)) return mem.get(key);
  try {
    const raw = localStorage.getItem(LS + key);
    if (raw != null) {
      const value = JSON.parse(raw);
      mem.set(key, value);
      return value;
    }
  } catch { /* ignore */ }
  return undefined;
}

export function keep(key, value, { persist = true } = {}) {
  if (!key) return;
  mem.set(key, value);
  if (!persist) return;
  try {
    const s = JSON.stringify(value);
    if (s.length < MAX_PERSIST) localStorage.setItem(LS + key, s);
    else localStorage.removeItem(LS + key);
  } catch { /* quota */ }
}

export function fetchInto(key, fetcher, opts) {
  if (!key) return Promise.resolve(undefined);
  if (inflight.has(key)) return inflight.get(key);
  const p = Promise.resolve()
    .then(fetcher)
    .then((value) => { keep(key, value, opts); return value; })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Forget everything (sign out). */
export function clearInstant() {
  mem.clear();
  try {
    Object.keys(localStorage).filter(k => k.startsWith(LS) || k.startsWith('tf-notif-items:')).forEach(k => localStorage.removeItem(k));
  } catch { /* ignore */ }
}
