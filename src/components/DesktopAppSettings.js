import React, { useEffect, useState } from 'react';
import { SettingRow } from './SettingsControls';
import { DESKTOP_DOWNLOADS, desktopApp } from '../lib/desktop';
import { Icon } from '../ui';

const isMacBrowser = () => /Mac/i.test(navigator.platform || navigator.userAgent || '');

// Settings → Desktop app: download it, or (inside it) its version and updates.
export default function DesktopAppSettings() {
  const app = desktopApp();
  const [info, setInfo] = useState(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => { app?.getInfo().then(setInfo).catch(() => {}); }, [app]);

  if (app) {
    const check = async () => {
      setChecking(true);
      try { await app.checkForUpdates(); } finally { setChecking(false); }
    };
    return (
      <div className="st-rows stagger">
        <SettingRow label="You're in the desktop app" desc="Pages update on their own whenever TaskFlow does. The app itself updates in the background and asks before restarting.">
          <span className="st-value">Version {info?.version || '…'}</span>
        </SettingRow>
        <SettingRow label="Updates" desc="Checked every half hour. Check now if you know there's a new one.">
          <button type="button" className="btn" onClick={check} disabled={checking}>
            {checking ? <span className="spinner spinner-sm" /> : <Icon name="refresh" size={14} />}Check for updates
          </button>
        </SettingRow>
        <SettingRow label="Notifications" desc="Turn computer notifications on or off under Inbox → notification settings → Desktop alerts.">
          <span className="st-value">On by default</span>
        </SettingRow>
        <SettingRow label="Closing the window" desc="TaskFlow keeps running in the system tray (menu bar on Mac) so notifications still arrive. Quit from the tray icon. You can also open it at login from there.">
          <span />
        </SettingRow>
      </div>
    );
  }

  const mac = isMacBrowser();
  const primary = mac
    ? { href: DESKTOP_DOWNLOADS.mac, label: 'Download for Mac', other: { href: DESKTOP_DOWNLOADS.windows, label: 'Windows' } }
    : { href: DESKTOP_DOWNLOADS.windows, label: 'Download for Windows', other: { href: DESKTOP_DOWNLOADS.mac, label: 'Mac' } };

  return (
    <div className="st-rows stagger">
      <SettingRow label="TaskFlow for your computer" desc="Everything in the web version, in its own window, with notifications from your computer even when it's in the background." top>
        <span className="st-desk-dl">
          <a className="btn btn-primary" href={primary.href}>
            <Icon name="download" size={14} />{primary.label}
          </a>
          <a className="btn" href={primary.other.href}>{primary.other.label}</a>
        </span>
      </SettingRow>
      <SettingRow label="Always up to date" desc="It shows the live TaskFlow, so every change to the web version reaches it straight away. The app itself updates in the background.">
        <span className="st-value">Automatic</span>
      </SettingRow>
      <SettingRow label="First time opening it" desc={mac
        ? "It isn't from the App Store: if macOS won't open it, right-click TaskFlow in Applications and choose Open."
        : "Windows may say it protected your PC: choose More info, then Run anyway."}>
        <a className="btn btn-ghost" href={DESKTOP_DOWNLOADS.releases} target="_blank" rel="noreferrer">
          All versions <Icon name="arrowUpRight" size={12} />
        </a>
      </SettingRow>
    </div>
  );
}
