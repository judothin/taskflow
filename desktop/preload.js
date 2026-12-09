// The bridge the web app sees as window.taskflowDesktop. It only exists
// inside the desktop app, so the site checks for it before using it.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('taskflowDesktop', {
  platform: process.platform,
  // A native notification; clicking it brings TaskFlow up on `path`.
  notify: ({ title, body, path, tag }) => ipcRenderer.send('tf:notify', { title, body, path, tag }),
  // Unread count on the dock / taskbar.
  setBadge: (count) => ipcRenderer.send('tf:badge', Number(count) || 0),
  checkForUpdates: () => ipcRenderer.invoke('tf:check-updates'),
  getInfo: () => ipcRenderer.invoke('tf:info'),
  // The app asks the page to go somewhere (a clicked notification).
  onNavigate: (fn) => {
    const handler = (_e, path) => fn(path);
    ipcRenderer.on('tf:navigate', handler);
    return () => ipcRenderer.removeListener('tf:navigate', handler);
  },
});
