// ============================================================
// Keyboard shortcuts you can rebind in Settings → Shortcuts.
// ------------------------------------------------------------
// Same model as the dev-comments plugin: each action has one combo, stored
// as modifiers in a fixed order plus the physical key (KeyboardEvent.code),
// e.g. "Alt+Shift+KeyT", so it survives keyboard layouts. '' turns an
// action off. On a Mac, ⌘ also fires anything bound to Ctrl.
//
// A combo with no Ctrl/Alt/⌘ (like "KeyN" or "Slash") is a single-key
// shortcut: it only fires when you're not typing and nothing is open over
// the page. Combos with Ctrl/Alt/⌘ fire anywhere.
//
// Saved in this browser (localStorage). GlobalShortcuts runs them.
// ============================================================

export const HOTKEY_ACTIONS = [
  { id: 'search', label: 'Search', desc: 'Find tasks, pages, people and actions', group: 'Actions' },
  { id: 'newTask', label: 'New task', desc: 'The full new-task form', group: 'Actions' },
  { id: 'quickLog', label: 'Quick log', desc: 'Type it, press Enter, it goes straight to Completed', group: 'Actions' },
  { id: 'newPost', label: 'New context post', desc: 'Save something the team should know', group: 'Actions' },
  { id: 'noteScan', label: 'Scan notebook notes', desc: 'Turn a photo of notes into tasks', group: 'Actions' },
  { id: 'notifications', label: 'Notifications', desc: 'Open your notifications', group: 'Actions' },
  { id: 'goDashboard', label: 'Go to my project', to: '/dashboard', group: 'Go to' },
  { id: 'goCompleted', label: 'Go to Completed tasks', to: '/completed', group: 'Go to' },
  { id: 'goReview', label: 'Go to Ready for review', to: '/review', group: 'Go to' },
  { id: 'goContext', label: 'Go to Context', to: '/context', group: 'Go to' },
  { id: 'goSubmissions', label: 'Go to Submissions', to: '/submissions', group: 'Go to' },
  { id: 'goSettings', label: 'Go to Settings', to: '/settings', group: 'Go to' },
];

export const HOTKEY_DEFAULTS = {
  search: 'Slash',
  newTask: 'KeyN',
  quickLog: 'KeyQ',
  newPost: 'KeyP',
  noteScan: '',
  notifications: '',
  goDashboard: 'Alt+Digit1',
  goCompleted: 'Alt+Digit2',
  goReview: 'Alt+Digit3',
  goContext: 'Alt+Digit4',
  goSubmissions: 'Alt+Digit5',
  goSettings: 'Alt+Comma',
};

export const HOTKEY_RE = /^(Ctrl\+)?(Alt\+)?(Shift\+)?(Meta\+)?(Key[A-Z]|Digit[0-9]|F[1-9]|F1[0-2]|Slash|Period|Comma|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Backquote|Minus|Equal|Space|Enter)$/;

// The browser (or text editing) gets these first, so they can't be bound.
export const HOTKEY_RESERVED = new Set([
  'Ctrl+KeyT', 'Ctrl+KeyW', 'Ctrl+KeyN', 'Ctrl+Shift+KeyT', 'Ctrl+Shift+KeyN', 'Ctrl+Shift+KeyW', 'Ctrl+KeyC', 'Ctrl+KeyV',
  'Ctrl+KeyX', 'Ctrl+KeyA', 'Ctrl+KeyZ', 'Ctrl+KeyY', 'Ctrl+KeyF', 'Ctrl+KeyR', 'Ctrl+KeyL', 'Ctrl+KeyP', 'Ctrl+KeyS',
  'Ctrl+KeyB', 'Ctrl+KeyI', 'Ctrl+KeyU', 'Ctrl+KeyE', 'Ctrl+Shift+KeyI', 'Ctrl+Shift+KeyJ', 'Ctrl+Shift+KeyC', 'Ctrl+Enter',
  'F5', 'F11', 'F12', 'Ctrl+F5', 'Space', 'Enter', 'Shift+Enter', 'Shift+Space', 'Alt+Space', 'Alt+F4',
]);

export const MODIFIER_KEYS = ['Control', 'Alt', 'Shift', 'Meta', 'AltGraph', 'OS', 'CapsLock', 'Fn'];
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform || '');
export const HOTKEYS_CHANGED = 'tf-hotkeys-changed';

const STORE = 'tf-hotkeys';
let cache = null;

export function getHotkeys() {
  if (cache) return cache;
  let own = {};
  try { own = JSON.parse(localStorage.getItem(STORE)) || {}; } catch { own = {}; }
  const m = {};
  HOTKEY_ACTIONS.forEach(({ id }) => {
    const v = own[id];
    m[id] = typeof v === 'string' && (v === '' || HOTKEY_RE.test(v)) ? v : HOTKEY_DEFAULTS[id];
  });
  cache = m;
  return m;
}

export function saveHotkeys(map) {
  cache = { ...map };
  try { localStorage.setItem(STORE, JSON.stringify(cache)); } catch { /* private mode: lasts this visit */ }
  window.dispatchEvent(new CustomEvent(HOTKEYS_CHANGED));
}

/** Bind one action. Anything else on the same combo is turned off; its label is returned. */
export function setHotkey(id, combo) {
  const m = { ...getHotkeys() };
  let moved = '';
  if (combo) {
    HOTKEY_ACTIONS.forEach(a => {
      if (a.id !== id && m[a.id] === combo) { m[a.id] = ''; moved = a.label; }
    });
  }
  m[id] = combo;
  saveHotkeys(m);
  return moved;
}

export const resetHotkeys = () => saveHotkeys({ ...HOTKEY_DEFAULTS });

/** The combo a keydown makes, e.g. "Alt+Shift+KeyT"; '' for a lone modifier. */
export function comboOf(e, macCtrl = false) {
  if (!e.code || MODIFIER_KEYS.includes(e.key)) return '';
  const ctrl = e.ctrlKey || (macCtrl && e.metaKey);
  const meta = e.metaKey && !macCtrl;
  return (ctrl ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + (meta ? 'Meta+' : '') + e.code;
}

/** True when the combo has no Ctrl/Alt/⌘, so it must not fire while typing. */
export const isSingleKey = (combo) => !/(Ctrl|Alt|Meta)\+/.test(combo);

const NAMES = {
  Slash: '/', Period: '.', Comma: ',', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Backquote: '`', Minus: '-', Equal: '=', Space: 'Space', Enter: 'Enter',
};

/** ['Ctrl', 'Shift', 'K'] — the keys of a combo, as they're printed on the keyboard. */
export function comboKeys(combo) {
  if (!combo) return [];
  return combo.split('+').map(p => {
    if (p === 'Ctrl') return IS_MAC ? '⌃' : 'Ctrl';
    if (p === 'Meta') return IS_MAC ? '⌘' : 'Win';
    if (p === 'Alt') return IS_MAC ? '⌥' : 'Alt';
    if (p === 'Shift') return IS_MAC ? '⇧' : 'Shift';
    if (/^Key/.test(p)) return p.slice(3);
    if (/^Digit/.test(p)) return p.slice(5);
    return NAMES[p] || p;
  });
}

/** "Alt+1", or '' when the action is off: for kbd hints in menus. */
export const hotkeyLabel = (id) => comboKeys(getHotkeys()[id]).join(IS_MAC ? '' : '+');

/** Why a combo can't be used, or '' when it's fine. */
export function comboProblem(combo) {
  if (!HOTKEY_RE.test(combo)) return 'That key can’t be used. Try a letter, a number, a symbol or an F-key.';
  if (HOTKEY_RESERVED.has(combo)) return 'Your browser (or text editing) already uses that one. Pick another.';
  return '';
}

// While Settings is recording a new combo, shortcuts don't run.
let recording = false;
export const setRecording = (on) => { recording = !!on; };
export const isRecording = () => recording;
