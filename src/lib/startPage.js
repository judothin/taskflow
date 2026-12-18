// Where Kordelo opens: a new tab, signing in, or the bare "/" address.
// Chosen in Settings → Account; kept on this device.
const KEY = 'tf-start-page';
export const DEFAULT_START = '/dashboard';

export const START_PAGES = [
  { path: '/dashboard', label: 'Home', desc: 'The project you were last in', icon: 'home' },
  { path: '/inbox', label: 'Inbox', icon: 'inbox' },
  { path: '/review', label: 'Ready for review', icon: 'eye' },
  { path: '/context', label: 'Context', icon: 'book' },
  { path: '/submissions', label: 'Submissions', icon: 'upload' },
  { path: '/organization', label: 'Organization', icon: 'users' },
];

const safe = (p) => (typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') ? p : null);

// Pages that no longer exist (Messages was removed) fall back to the default.
const GONE = ['/messages'];

export function getStartPage() {
  try {
    const p = safe(localStorage.getItem(KEY));
    return p && !GONE.some(g => p === g || p.startsWith(`${g}/`)) ? p : DEFAULT_START;
  } catch { return DEFAULT_START; }
}

export function setStartPage(path) {
  try {
    if (!path || path === DEFAULT_START) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, path);
  } catch { /* storage off */ }
}
