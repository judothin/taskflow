// TaskFlow desktop: the live site in its own window, with native
// notifications, a tray icon, and updates.
//
// Two kinds of update:
//  - The app's pages come straight from the web version (Vercel), so every
//    push shows up here too. A background check reloads the window when a
//    new deploy is live (quietly, while you're not looking at it).
//  - The app itself (this file, the installer) updates from GitHub releases,
//    built by .github/workflows/desktop.yml when desktop/ changes.

const {
  app, BrowserWindow, Menu, Notification, Tray, dialog, ipcMain, nativeImage, net, session, shell,
} = require('electron');
const path = require('path');
const fs = require('fs');
const { autoUpdater } = require('electron-updater');

const APP_URL = process.env.TASKFLOW_URL || 'https://palmer-taskflow.vercel.app';
const APP_ORIGIN = new URL(APP_URL).origin;
const ICON = path.join(__dirname, 'build', 'icon.png');
const isMac = process.platform === 'darwin';

let win = null;
let tray = null;
let quitting = false;

// One TaskFlow at a time: a second launch brings the first one up.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
}

// Windows needs this for notifications to show as TaskFlow.
if (process.platform === 'win32') app.setAppUserModelId('com.palmerindustries.taskflow');

// ── Window size and position, remembered ───────────────────────
const stateFile = () => path.join(app.getPath('userData'), 'window.json');
function loadState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return { width: 1400, height: 900 }; }
}
function saveState() {
  if (!win || win.isDestroyed() || win.isMinimized()) return;
  try { fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch { /* read-only */ }
}

function showWindow(pathname) {
  if (!win || win.isDestroyed()) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (pathname) win.webContents.send('tf:navigate', pathname);
}

function createWindow() {
  const state = loadState();
  win = new BrowserWindow({
    x: state.x, y: state.y, width: state.width || 1400, height: state.height || 900,
    minWidth: 380, minHeight: 500,
    title: 'TaskFlow',
    icon: ICON,
    backgroundColor: '#0d0d0f',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  if (state.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  ['resize', 'move'].forEach(ev => win.on(ev, saveState));

  // Closing hides to the tray, so notifications keep coming. Quit from the tray.
  win.on('close', (e) => {
    saveState();
    if (!quitting) { e.preventDefault(); win.hide(); }
  });

  // Links to other sites open in the browser; TaskFlow pages stay here.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(APP_ORIGIN)) { win.loadURL(url); return { action: 'deny' }; }
    if (/^https?:|^mailto:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(APP_ORIGIN) || url.startsWith('file:')) return;
    e.preventDefault();
    if (/^https?:|^mailto:/.test(url)) shell.openExternal(url);
  });

  // Offline: a small page that keeps retrying.
  win.webContents.on('did-fail-load', (_e, code, _desc, url, isMain) => {
    if (!isMain || code === -3) return; // -3: aborted by a newer navigation
    win.loadFile(path.join(__dirname, 'offline.html'), { query: { url: url || APP_URL } });
  });

  win.loadURL(APP_URL);
}

// ── Tray ───────────────────────────────────────────────────────
function buildTray() {
  const img = nativeImage.createFromPath(ICON).resize({ width: isMac ? 18 : 16, height: isMac ? 18 : 16 });
  tray = new Tray(img);
  tray.setToolTip('TaskFlow');
  const menu = () => Menu.buildFromTemplate([
    { label: 'Open TaskFlow', click: () => showWindow() },
    { label: 'Inbox', click: () => showWindow('/inbox') },
    { type: 'separator' },
    { label: 'Open at login', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, openAsHidden: true }) },
    { label: 'Check for updates', click: () => checkUpdates(true) },
    { label: `Version ${app.getVersion()}`, enabled: false },
    { type: 'separator' },
    { label: 'Quit TaskFlow', click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu());
  tray.on('click', () => showWindow());
  tray.on('right-click', () => tray.setContextMenu(menu()));
}

// ── Notifications from the page ────────────────────────────────
ipcMain.on('tf:notify', (_e, { title, body, path: to, tag } = {}) => {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: String(title || 'TaskFlow'), body: String(body || ''), icon: ICON, silent: false });
  n.on('click', () => showWindow(typeof to === 'string' && to.startsWith('/') ? to : '/inbox'));
  n.show();
  if (win && !win.isFocused()) win.flashFrame(true);
  void tag;
});

ipcMain.on('tf:badge', (_e, count) => {
  const c = Math.max(0, Math.min(99, Number(count) || 0));
  if (isMac || process.platform === 'linux') app.setBadgeCount(c);
  if (tray) tray.setToolTip(c ? `TaskFlow · ${c} unread` : 'TaskFlow');
});

ipcMain.handle('tf:info', () => ({ version: app.getVersion(), platform: process.platform }));
ipcMain.handle('tf:check-updates', () => checkUpdates(true));

// ── App updates (GitHub releases) ──────────────────────────────
let updateReady = false;
async function checkUpdates(byHand) {
  if (!app.isPackaged) {
    if (byHand) dialog.showMessageBox({ message: 'Updates are checked in the installed app, not in development.' });
    return { status: 'dev' };
  }
  try {
    const res = await autoUpdater.checkForUpdates();
    const latest = res?.updateInfo?.version;
    const newer = latest && latest !== app.getVersion();
    if (byHand && !newer) dialog.showMessageBox({ message: `TaskFlow is up to date (version ${app.getVersion()}).` });
    return { status: newer ? 'downloading' : 'current', version: latest };
  } catch (err) {
    if (byHand) dialog.showMessageBox({ type: 'warning', message: "Couldn't check for updates.", detail: String(err?.message || err) });
    return { status: 'error' };
  }
}
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.on('update-downloaded', async (info) => {
  if (updateReady) return;
  updateReady = true;
  const { response } = await dialog.showMessageBox({
    type: 'info',
    buttons: ['Restart now', 'Later'],
    defaultId: 0,
    message: `TaskFlow ${info.version} is ready`,
    detail: 'Restart to finish updating. It also installs the next time you quit.',
  });
  if (response === 0) { quitting = true; autoUpdater.quitAndInstall(); }
});

// ── New web deploys: reload when the site changes ──────────────
// The site's index.html names its build files; a different one means a new
// deploy. Reload straight away if the window is hidden, otherwise the next
// time it's not focused, so nothing typed is lost mid-sentence.
let liveMark = null;
let staleSince = null;
async function siteMark() {
  const res = await net.fetch(`${APP_URL}/?_=${Date.now()}`, { cache: 'no-store' });
  const html = await res.text();
  return (html.match(/\/static\/js\/main\.[\w]+\.js/) || [html.length])[0];
}
async function watchDeploys() {
  try {
    const mark = await siteMark();
    if (liveMark === null) liveMark = mark;
    else if (mark !== liveMark) { liveMark = mark; staleSince = Date.now(); }
  } catch { /* offline */ }
  if (staleSince && win && !win.isDestroyed() && (!win.isVisible() || !win.isFocused())) {
    staleSince = null;
    win.webContents.reloadIgnoringCache();
  }
}

// ── Start ──────────────────────────────────────────────────────
app.whenReady().then(() => {
  // Notifications are allowed without asking; nothing else is granted.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(['notifications', 'clipboard-sanitized-write', 'clipboard-read', 'fullscreen'].includes(permission));
  });
  if (!isMac) Menu.setApplicationMenu(null);
  createWindow();
  buildTray();
  checkUpdates(false);
  setInterval(() => checkUpdates(false), 30 * 60 * 1000);
  watchDeploys();
  setInterval(watchDeploys, 2 * 60 * 1000);
  if (win) win.on('blur', () => { if (staleSince) watchDeploys(); });
});

app.on('activate', () => showWindow());
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { /* stays in the tray */ });
