// The desktop app (desktop/ in this repo) loads this site and adds
// window.taskflowDesktop. Everything here is a no-op in a browser.
export const desktopApp = () => (typeof window !== 'undefined' && window.taskflowDesktop) || null;
export const inDesktopApp = () => !!desktopApp();

// Downloads: the newest GitHub release, built by .github/workflows/desktop.yml.
const RELEASES = 'https://github.com/judothin/taskflow/releases';
export const DESKTOP_DOWNLOADS = {
  windows: `${RELEASES}/latest/download/TaskFlow-Setup.exe`,
  mac: `${RELEASES}/latest/download/TaskFlow.dmg`,
  releases: RELEASES,
};

// A native notification while the app isn't the window you're in.
// `path` is where clicking it takes you.
export function desktopNotify({ title, body, path }) {
  const app = desktopApp();
  if (!app || document.hasFocus()) return false;
  try { app.notify({ title, body, path }); return true; } catch { return false; }
}
