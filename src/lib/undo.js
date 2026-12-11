// ============================================================
// Ctrl+Z (⌘Z on a Mac) undoes your last action, on any page.
// ------------------------------------------------------------
// Rather than every feature writing its own undo, this sits on the one
// door all saves go through: the Supabase client (lib/supabase wraps it
// with withUndo). When you do something (a click or a key press), every
// insert, update and delete it causes in the next few seconds becomes one
// "action":
//   update → the rows' old values are read just before, and written back
//   delete → the rows are read just before, and put back
//   insert → the new rows are deleted
// If the action also showed a toast with its own Undo button, that undo is
// used instead (it knows best, e.g. a review decision made through an RPC),
// and the toast's message names the action.
//
// Ctrl+Z inside a text box is left to the text box (undo typing). Writes
// that happen on their own (polling, read receipts, syncing preferences)
// aren't actions you took, so they're never undone.
// ============================================================

// Same signals as lib/events, sent directly: importing it here would loop
// back through the UI to the Supabase client while it's still being made.
const fire = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));
const tasksChanged = () => fire('tasks-changed');
const queueChanged = () => fire('queue-changed');
const taskPatched = (id, patch) => fire('task-patched', { id, patch });

const HISTORY = 50;
const WINDOW_MS = 6000;   // writes this long after a click/key belong to it
const MAX_ROWS = 300;     // bigger than this isn't something to rewind by key
// Bookkeeping, not things you did.
const SKIP_TABLES = new Set(['user_preferences', 'chat_members', 'review_events']);
const FILTERS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'is', 'in', 'contains', 'containedBy', 'match', 'not', 'or', 'filter', 'overlaps', 'textSearch']);

const history = [];        // finished actions, newest last
let current = null;        // the action your latest click/key started
let rawFrom = null;        // the unwrapped client.from, for reads and undos

const toastEvent = (message, opts = {}) => window.dispatchEvent(new CustomEvent('tf-toast', { detail: { id: `u${Date.now()}${Math.random()}`, message, ...opts } }));

function startGesture(e) {
  if (!e.isTrusted) return;
  if (e.type === 'keydown' && ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
  current = { at: performance.now(), ops: [], toastUndo: null, label: null, ignore: false, done: false, pending: new Set() };
}

// A drag can take a while: its drop still belongs to the press that began it.
function extendGesture(e) {
  if (e.isTrusted && current && !current.ignore) current.at = performance.now();
}

/**
 * A change that isn't a database write (a per-person order kept by
 * lib/prefStore): record how to put it back, as part of the current action.
 */
export function recordUndo(undo) {
  const a = live();
  if (!a) return;
  a.ops.push({ table: 'local', kind: 'local', undo });
  commit(a);
}

function live() {
  return current && !current.ignore && performance.now() - current.at < WINDOW_MS ? current : null;
}

function commit(action) {
  if (action.done) return;
  action.done = true;
  history.push(action);
  if (history.length > HISTORY) history.shift();
}

/** The current click/key is itself an undo (e.g. a toast's Undo button): don't record what it does. */
export function ignoreThisAction() {
  if (current) current.ignore = true;
  const i = history.indexOf(current);
  if (i >= 0) history.splice(i, 1);
}

/**
 * A toast appeared: name the action after it, and prefer its own Undo.
 * Returns the action it belongs to, so pressing the toast's Undo can take
 * it off the history (and Ctrl+Z can close the toast).
 */
export function noteToast(message, action, toastId) {
  const a = live();
  if (!a) return null;
  if (!a.label && message) a.label = message;
  if (action && /undo/i.test(action.label || '') && action.onClick) {
    a.toastUndo = action.onClick;
    a.toastId = toastId;
    commit(a);
  }
  return a;
}

/** That action was undone some other way (its toast's button). */
export function forget(action) {
  const i = history.indexOf(action);
  if (i >= 0) history.splice(i, 1);
}

// "Undone: 2 tasks changed" when no toast named it.
function describe(action) {
  if (action.label) return action.label;
  const op = [...action.ops].reverse().find(o => o.kind !== 'local');
  if (!op) return action.ops.length ? 'Order changed' : '';
  const n = op.touched?.length || 1;
  const noun = { tasks: 'task', task_comments: 'comment', review_posts: 'review post', review_comments: 'review comment', context_entries: 'context post', queue: 'focus item', projects: 'project', chat_messages: 'message', submissions: 'submission' }[op.table] || 'item';
  const verb = { update: 'changed', delete: 'deleted', insert: 'added' }[op.kind];
  return `${n} ${noun}${n === 1 ? '' : 's'} ${verb}`;
}

const pick = (row, keys) => Object.fromEntries(keys.filter(k => k in row).map(k => [k, row[k]]));
const replay = (builder, chain) => chain.reduce((b, [m, args]) => (FILTERS.has(m) ? b[m](...args) : b), builder);

// Wrap one write so it records how to reverse itself.
function recordWrite(table, kind, payload, target, chain) {
  const run = () => target.then(r => r);
  const action = live();
  if (!action || SKIP_TABLES.has(table)) return run();
  // Ctrl+Z pressed before this lands waits for it (see undoLast).
  const p = recordWriteNow(table, kind, payload, target, chain, action, run);
  action.pending.add(p);
  const settle = () => action.pending.delete(p);
  p.then(settle, settle);
  return p;
}

function recordWriteNow(table, kind, payload, target, chain, action, run) {

  if (kind === 'insert') {
    // Ask for the new rows back (if the caller didn't) so they can be removed.
    const wantsRows = chain.some(([m]) => m === 'select');
    const q = wantsRows ? target : target.select('*');
    return q.then(res => {
      if (!res.error) {
        const rows = [].concat(res.data || []).filter(r => r && r.id != null);
        if (rows.length && rows.length <= MAX_ROWS) {
          action.ops.push({ table, undo: () => rawFrom(table).delete().in('id', rows.map(r => r.id)), touched: rows.map(r => r.id), kind });
          commit(action);
        }
      }
      return wantsRows ? res : { ...res, data: null };
    });
  }

  // update / delete: read what's there first.
  const snap = replay(rawFrom(table).select('*'), chain).limit(MAX_ROWS + 1);
  return snap.then(before => {
    const rows = before.data || [];
    return run().then(res => {
      if (res.error || !rows.length || rows.length > MAX_ROWS) return res;
      if (kind === 'update') {
        const keys = Object.keys(payload || {});
        const byId = rows.every(r => r.id != null);
        if (!byId && rows.length !== 1) return res;
        action.ops.push({
          table, kind, touched: rows.map(r => r.id),
          undo: () => Promise.all(rows.map(r => (byId
            ? rawFrom(table).update(pick(r, keys)).eq('id', r.id)
            : replay(rawFrom(table).update(pick(r, keys)), chain)))),
          patches: table === 'tasks' && byId ? rows.map(r => [r.id, pick(r, keys)]) : null,
        });
      } else {
        action.ops.push({ table, kind, touched: rows.map(r => r.id), undo: () => rawFrom(table).insert(rows) });
      }
      commit(action);
      return res;
    });
  });
}

// A stand-in for a query builder: passes everything through, remembers the
// filters, and records the write when it's finally awaited.
function wrapBuilder(table, kind, payload, target) {
  const chain = [];
  const proxy = new Proxy(target, {
    get(t, prop) {
      if (prop === 'then') {
        return (resolve, reject) => recordWrite(table, kind, payload, t, chain).then(resolve, reject);
      }
      const v = t[prop];
      if (typeof v !== 'function') return v;
      return (...args) => {
        chain.push([prop, args]);
        const out = v.apply(t, args);
        return out === t ? proxy : out;
      };
    },
  });
  return proxy;
}

/** Wraps a Supabase client so its writes can be undone with Ctrl+Z. */
export function withUndo(client) {
  if (typeof window === 'undefined') return client;
  rawFrom = client.from.bind(client);
  client.from = (table) => {
    const qb = rawFrom(table);
    return new Proxy(qb, {
      get(t, prop) {
        if (prop === 'update' || prop === 'delete' || prop === 'insert') {
          return (...args) => wrapBuilder(table, prop, args[0], t[prop](...args));
        }
        const v = t[prop];
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
  };
  return client;
}

// Ctrl+Z belongs to a text box only once you've typed in it: a focused box
// you haven't touched (a checkbox you just ticked, "Add a subtask" right after
// adding one) has nothing of its own to undo.
const NOT_TEXT = /^(checkbox|radio|button|submit|reset|range|color|file|image)$/;
const isTextField = (el) => !!el && (el.isContentEditable || el.tagName === 'TEXTAREA'
  || (el.tagName === 'INPUT' && !NOT_TEXT.test(el.type)));
let typedIn = null;
const typing = (el) => isTextField(el) && typedIn === el;

// Instant: the screen and the toast change the moment you press Ctrl+Z;
// the database catches up in the background. If that fails, you're told
// and the page reloads its data so it shows what's really saved.
async function undoLast(pressedAfter) {
  // Pressed before your last action finished saving: wait for it, so it's
  // that action that's undone and not the one before.
  if (pressedAfter && !pressedAfter.ignore && pressedAfter.pending.size) {
    await Promise.allSettled([...pressedAfter.pending]);
  }
  const action = history.pop();
  if (!action) { toastEvent('Nothing to undo', { icon: 'undo' }); return; }

  // 1) Show it undone now.
  if (!action.toastUndo) {
    action.ops.forEach(op => op.patches?.forEach(([id, patch]) => taskPatched(id, patch)));
  }
  if (action.toastId != null) window.dispatchEvent(new CustomEvent('tf-toast-dismiss', { detail: action.toastId }));
  const what = describe(action);
  toastEvent(what ? `Undone: ${what}` : 'Undone', { icon: 'undo', duration: 1800 });

  // 2) Save it.
  const save = async () => {
    if (action.toastUndo) { await action.toastUndo(); return; }
    // Newest first, so a chain of changes unwinds in order.
    for (const op of [...action.ops].reverse()) {
      const out = await op.undo();
      const errs = [].concat(out).map(o => o?.error).filter(Boolean);
      if (errs.length) throw errs[0];
    }
  };
  // Task edits are already on screen; anything else (focus list, comments,
  // posts, deleted or added rows) the page reloads once it's saved.
  const onScreen = !action.toastUndo && action.ops.every(op => op.kind === 'local' || op.patches);
  save().then(() => {
    if (!onScreen) { tasksChanged(); queueChanged(); }
    window.dispatchEvent(new CustomEvent('tf-undone'));
  }).catch((e) => {
    tasksChanged();
    queueChanged();
    toastEvent(e?.message ? `Couldn’t undo: ${e.message}` : 'Couldn’t undo that', { icon: 'alert' });
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', startGesture, true);
  window.addEventListener('drop', extendGesture, true);
  window.addEventListener('dragend', extendGesture, true);
  window.addEventListener('input', (e) => { if (e.isTrusted && isTextField(e.target)) typedIn = e.target; }, true);
  window.addEventListener('focusin', (e) => { if (e.target !== typedIn) typedIn = null; }, true);
  window.addEventListener('keydown', (e) => {
    const z = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyZ';
    if (z && !typing(e.target)) {
      e.preventDefault();
      const before = current;
      startGesture(e);
      if (current) current.ignore = true; // what undo writes isn't a new action
      undoLast(before);
      return;
    }
    // Enter sends what was typed (a new subtask, a comment): after that,
    // Ctrl+Z means the thing it made, not the typing.
    if (e.key === 'Enter' && !e.shiftKey && typedIn === e.target && e.target.tagName === 'INPUT') typedIn = null;
    startGesture(e);
  }, true);
}
