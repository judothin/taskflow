import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { navPush } from '../components/Phone';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { changeEmail as requestEmailChange, changePassword as setNewPassword, NEEDS_CURRENT_PASSWORD, MIN_PASSWORD } from '../lib/account';
import { uploadFile } from '../lib/files';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { usePets } from '../context/PetContext';
import { useThemeCustomization } from '../context/ThemeCustomizationContext';
import { Icon, Segmented, Tabs, ConfirmDialog, initialsOf, longDate } from '../ui';
import AvatarCrop from '../components/AvatarCrop';
import SubtaskPresetsCard from '../components/SubtaskPresetsCard';
import HotkeySettings from '../components/HotkeySettings';
import ColorSwatches, { PERSON_COLORS } from '../components/ColorSwatches';
import { SettingRow, Toggle } from '../components/SettingsControls';
import StartPageSetting from '../components/StartPageSetting';
import DesktopAppSettings from '../components/DesktopAppSettings';
import ThemeLab from '../components/ThemeLab';
import {
  FONT_SCALES, contrastText,
} from '../lib/themeColors';
import { SETTINGS_SECTIONS as SECTIONS, resolveSettingsSection } from '../lib/settingsSections';
import useIsPhone from '../lib/useIsPhone';
import './Settings.css';

const DAY = 86400000;
const daysSince = (d) => (d ? Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / DAY)) : 0);
const todayStr = () => new Date().toISOString().slice(0, 10);

// Error line that wiggles in whenever its message changes.
function ErrorNote({ msg }) {
  if (!msg) return null;
  return (
    <div key={msg} className="notice notice-error wiggle" role="alert">
      <Icon name="alert" size={15} /><span>{msg}</span>
    </div>
  );
}

/** Primary button that turns into a green "✓ Saved" for a moment. */
function SaveButton({ saving, saved, disabled, children = 'Save changes', type = 'submit', onClick, className = '' }) {
  return (
    <button
      type={type}
      className={`btn btn-primary st-save ${saved ? 'is-saved' : ''} ${className}`}
      disabled={disabled || saving || saved}
      onClick={onClick}
    >
      {saving ? <span key="s"><span className="spinner" />Saving…</span>
        : saved ? <span key="d"><Icon name="check" size={15} stroke={2.6} />Saved</span>
          : <span key="i">{children}</span>}
    </button>
  );
}

function useFlash(ms = 1700) {
  const [on, setOn] = useState(false);
  const t = useRef(null);
  useEffect(() => () => clearTimeout(t.current), []);
  const flash = () => { setOn(true); clearTimeout(t.current); t.current = setTimeout(() => setOn(false), ms); };
  return [on, flash];
}

// ─────────────────────────────── Profile ───────────────────────────────

// Fixed shape for the colour preview — a fortnight of made-up activity.

function ProfileSection() {
  const { profile, user, refreshProfile } = useAuth();
  const fileRef = useRef(null);

  const base = useMemo(() => ({
    first_name: profile?.first_name || '',
    last_name: profile?.last_name || '',
    color: profile?.color || '#6366f1',
    start_date: profile?.start_date || '',
  }), [profile?.first_name, profile?.last_name, profile?.color, profile?.start_date]);

  const [form, setForm] = useState(base);
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarPreview, setAvatarPreview] = useState(profile?.avatar_url || null);
  const [cropSrc, setCropSrc] = useState(null);
  const [avatarError, setAvatarError] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, flashSaved] = useFlash();

  // A fresh profile (first load, or after saving) becomes the new baseline.
  useEffect(() => {
    setForm(base);
    setAvatarFile(null);
    setAvatarPreview(profile?.avatar_url || null);
  }, [base, profile?.avatar_url]);

  const avatarDirty = !!avatarFile || (avatarPreview || null) !== (profile?.avatar_url || null);
  const dirty = avatarDirty || Object.keys(base).some(k => (form[k] || '') !== (base[k] || ''));
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));

  const pickFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { setAvatarError('Image must be 4 MB or smaller.'); return; }
    setAvatarError('');
    setCropSrc(URL.createObjectURL(file));
  };

  const onCropped = (blob) => {
    setCropSrc(null);
    setAvatarFile(new File([blob], 'avatar.jpg', { type: 'image/jpeg' }));
    setAvatarPreview(URL.createObjectURL(blob));
  };

  const removePhoto = () => { setAvatarFile(null); setAvatarPreview(null); setAvatarError(''); };

  const discard = () => {
    setForm(base);
    setAvatarFile(null);
    setAvatarPreview(profile?.avatar_url || null);
    setError(''); setAvatarError('');
  };

  const uploadAvatar = async () => {
    if (!avatarFile) return avatarPreview; // unchanged URL, or null = removed
    const path = `avatars/${profile.id}.jpg`;
    const url = await uploadFile(path, avatarFile, { upsert: true, contentType: 'image/jpeg' });
    return `${url}?t=${Date.now()}`; // bust the CDN cache
  };

  const save = async (e) => {
    e.preventDefault();
    if (!dirty || !profile) return;
    if (!form.first_name.trim() || !form.last_name.trim()) { setError('First and last name are both needed.'); return; }
    setSaving(true); setError('');
    try {
      const avatar_url = await uploadAvatar();
      const { error: upErr } = await supabase.from('profiles').update({
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        color: form.color,
        avatar_url,
        start_date: form.start_date || null,
      }).eq('id', profile.id);
      if (upErr) throw upErr;
      await refreshProfile();
      flashSaved();
    } catch (err) {
      setError(err.message || 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  };

  const initials = initialsOf(`${form.first_name} ${form.last_name}`.trim() || profile?.email || '?');
  const start = form.start_date;
  const days = daysSince(start || user?.created_at);

  return (
    <form onSubmit={save}>
      <div className="st-rows stagger">
        <SettingRow label="Photo" desc="Falls back to your initials and color.">
          <div className="st-photo">
            <span
              key={avatarPreview || 'none'}
              className={`st-avatar ${avatarFile ? 'is-new' : ''}`}
              style={{ '--av': form.color, color: contrastText(form.color) }}
            >
              {avatarPreview ? <img src={avatarPreview} alt="" /> : initials}
            </span>
            <div className="st-photo-btns">
              <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
                <Icon name="upload" size={14} />{avatarPreview ? 'Replace photo' : 'Upload photo'}
              </button>
              {avatarPreview && (
                <button type="button" className="btn btn-ghost anim-pop" onClick={removePhoto}>Remove</button>
              )}
            </div>
            {avatarError ? <span className="st-photo-hint t-bad wiggle">{avatarError}</span>
              : avatarFile ? <span className="st-photo-hint">New photo — save to apply it.</span>
                : null}
            <input ref={fileRef} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" onChange={pickFile} />
          </div>
        </SettingRow>

        <SettingRow label="Name" desc="Shown on tasks and reviews." top>
          <div className="st-pair">
            <label>
              <span className="st-mini-label">First name</span>
              <input className="input" value={form.first_name} onChange={set('first_name')} autoComplete="given-name" />
            </label>
            <label>
              <span className="st-mini-label">Last name</span>
              <input className="input" value={form.last_name} onChange={set('last_name')} autoComplete="family-name" />
            </label>
          </div>
        </SettingRow>

        <SettingRow label="Email" desc="Change it under Account.">
          <span className="st-value">{profile?.email || user?.email}</span>
        </SettingRow>

        <SettingRow label="Start date" desc="E.g. your hire date. Sets your tenure badge in the top bar.">
          <input type="date" className="input input-mono st-date" value={start} max={todayStr()} onChange={set('start_date')} />
          <span key={start} className="st-note anim-fade">
            {start
              ? <>Day <strong>{(days + 1).toLocaleString()}</strong> · {days.toLocaleString()} day{days === 1 ? '' : 's'} as a member</>
              : <>Using your sign-up date · {days.toLocaleString()} day{days === 1 ? '' : 's'}</>}
          </span>
        </SettingRow>

        <SettingRow label="Your colour" desc="Your avatar when no photo is set. Graph colours are in Appearance." top>
          <div style={{ minWidth: 0 }}>
            <ColorSwatches
              value={form.color}
              onChange={(c) => setForm(f => ({ ...f, color: c }))}
              options={PERSON_COLORS}
              custom
              label="Your colour"
            />
          </div>
        </SettingRow>
      </div>

      <div className="st-foot">
        <ErrorNote msg={error} />
        <button type="button" className="btn btn-ghost" disabled={!dirty || saving} onClick={discard}>Discard</button>
        <SaveButton saving={saving} saved={saved} disabled={!dirty} />
      </div>

      {cropSrc && <AvatarCrop src={cropSrc} onConfirm={onCropped} onCancel={() => setCropSrc(null)} />}
    </form>
  );
}

// ─────────────────────────────── Account ───────────────────────────────

function AccountSection() {
  const { user, profile, signOut } = useAuth();
  const { userLevel } = usePets();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState('');
  const [emailSent, setEmailSent] = useState('');

  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState('');
  const [pwSaved, flashPw] = useFlash();
  const [confirmOut, setConfirmOut] = useState(false);

  const current = profile?.email || user?.email || '';

  const changeEmail = async (e) => {
    e.preventDefault();
    const next = email.trim();
    if (!next || next.toLowerCase() === current.toLowerCase()) { setEmailError('Enter a different email address.'); return; }
    setEmailBusy(true); setEmailError(''); setEmailSent('');
    try {
      await requestEmailChange(next);
      setEmailSent(next);
      setEmail('');
    } catch (err) {
      setEmailError(err.message || 'Could not change your email.');
    } finally {
      setEmailBusy(false);
    }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    setPwError('');
    if (NEEDS_CURRENT_PASSWORD && !pw.current) { setPwError('Enter your current password.'); return; }
    if (pw.next.length < MIN_PASSWORD) { setPwError(`Password must be at least ${MIN_PASSWORD} characters.`); return; }
    if (pw.next !== pw.confirm) { setPwError('Passwords don’t match.'); return; }
    setPwBusy(true);
    try {
      await setNewPassword(pw.next, pw.current);
      setPw({ current: '', next: '', confirm: '' });
      flashPw();
    } catch (err) {
      setPwError(err.message || 'Could not update your password.');
    } finally {
      setPwBusy(false);
    }
  };

  const doSignOut = async () => { await signOut(); navigate('/login'); };

  return (
    <>
      <div className="st-rows stagger">
        <SettingRow label="Email" desc="The address you sign in with. We’ll send a link to confirm a new one." top col>
          <span className="st-value">{current}</span>
          <form className="st-inline-form" onSubmit={changeEmail}>
            <input
              type="email" className="input" placeholder="New email address" value={email}
              onChange={(e) => { setEmail(e.target.value); setEmailError(''); }} autoComplete="email"
            />
            <button type="submit" className="btn" disabled={!email.trim() || emailBusy}>
              {emailBusy ? <span className="spinner" /> : 'Change email'}
            </button>
          </form>
          <ErrorNote msg={emailError} />
          {emailSent && (
            <div className="notice notice-ok"><Icon name="send" size={15} />
              <span>Check <strong>{emailSent}</strong> (and your current inbox) for a confirmation link. Your email changes once it’s confirmed.</span>
            </div>
          )}
        </SettingRow>

        <SettingRow label="Password" desc={`At least ${MIN_PASSWORD} characters.`} top col>
          <form onSubmit={changePassword} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {NEEDS_CURRENT_PASSWORD && (
              <label>
                <span className="st-mini-label">Current password</span>
                <input type="password" className="input" value={pw.current} autoComplete="current-password"
                  onChange={(e) => { setPw(p => ({ ...p, current: e.target.value })); setPwError(''); }} />
              </label>
            )}
            <div className="st-pair">
              <label>
                <span className="st-mini-label">New password</span>
                <input type="password" className="input" value={pw.next} autoComplete="new-password"
                  onChange={(e) => { setPw(p => ({ ...p, next: e.target.value })); setPwError(''); }} />
              </label>
              <label>
                <span className="st-mini-label">Confirm</span>
                <input type="password" className="input" value={pw.confirm} autoComplete="new-password"
                  onChange={(e) => { setPw(p => ({ ...p, confirm: e.target.value })); setPwError(''); }} />
              </label>
            </div>
            <ErrorNote msg={pwError} />
            <div>
              <SaveButton saving={pwBusy} saved={pwSaved} disabled={!pw.next || !pw.confirm || (NEEDS_CURRENT_PASSWORD && !pw.current)}>Update password</SaveButton>
            </div>
          </form>
        </SettingRow>

        <SettingRow label="Start page" desc="Where Kordelo opens: in a new tab, after signing in, or from the bare address. On this device.">
          <StartPageSetting />
        </SettingRow>

        <SettingRow label="Member since" desc="When you created your Kordelo account.">
          <span className="st-value">{user?.created_at ? longDate(user.created_at) : '—'}</span>
          {userLevel?.tasks_completed != null && (
            <span className="chip">{Number(userLevel.tasks_completed).toLocaleString()} tasks completed</span>
          )}
        </SettingRow>

        <SettingRow label="Sign out" desc="Signs you out on this device.">
          <button type="button" className="btn" onClick={() => setConfirmOut(true)}>
            <Icon name="logout" size={14} />Sign out
          </button>
        </SettingRow>
      </div>

      {confirmOut && (
        <ConfirmDialog
          title="Sign out of Kordelo?"
          text="You can sign back in any time with your email and password."
          confirmLabel="Sign out"
          onConfirm={doSignOut}
          onClose={() => setConfirmOut(false)}
        />
      )}
    </>
  );
}

// ────────────────────────────── Appearance ─────────────────────────────

// ───────────────────────────── Accessibility ───────────────────────────

const reduceQuery = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

function AccessibilitySection() {
  const { colors, setColorValues } = useThemeCustomization();
  const { userGamificationEnabled, setGamificationEnabled } = usePets();
  const { activeTeam } = useTeam();
  const [savingXp, setSavingXp] = useState(false);
  const [reduced, setReduced] = useState(() => !!reduceQuery?.matches);

  useEffect(() => {
    if (!reduceQuery) return undefined;
    const on = (e) => setReduced(e.matches);
    reduceQuery.addEventListener('change', on);
    return () => reduceQuery.removeEventListener('change', on);
  }, []);

  const toggleXp = async () => {
    setSavingXp(true);
    try { await setGamificationEnabled(!userGamificationEnabled); } finally { setSavingXp(false); }
  };
  const teamOff = activeTeam?.gamification_enabled === false;

  return (
    <div className="st-rows stagger">
      <SettingRow label="Text size" desc="Scales every label, heading and line of text.">
        <Segmented
          className="st-seg"
          value={Number(colors.fontScale) || 1}
          onChange={(v) => setColorValues({ fontScale: v }, true)}
          options={FONT_SCALES.map(f => ({ value: f.key, label: f.label }))}
          ariaLabel="Text size"
        />
      </SettingRow>

      <SettingRow label="Bold text" desc="Heavier body text for readability.">
        <Toggle on={!!colors.bold} onClick={() => setColorValues({ bold: !colors.bold }, true)} label="Bold text" />
      </SettingRow>

      <SettingRow label="Subtask columns" desc="Checklists on task cards. Narrow cards and phones stay single-column.">
        <Segmented
          className="st-seg"
          value={Number(colors.subtaskColumns) === 2 ? 2 : 1}
          onChange={(v) => setColorValues({ subtaskColumns: v }, true)}
          options={[{ value: 1, label: '1 column' }, { value: 2, label: '2 columns' }]}
          ariaLabel="Subtask columns"
        />
      </SettingRow>

      <SettingRow label="Reduce motion" desc="Kordelo follows your device’s reduce-motion setting and turns animations down to a fade.">
        <span key={String(reduced)} className={`chip st-motion-tag ${reduced ? '' : 't-3'}`}>
          {reduced ? 'On — from your device' : 'Off — from your device'}
        </span>
      </SettingRow>

      <SettingRow
        label="Show levels & XP"
        desc={teamOff
          ? `Turned off for ${activeTeam?.name || 'this team'} by an admin. Your XP still adds up in the background.`
          : 'The level ring in the top bar and the XP you earn for tasks. Off pauses it; you pick up where you left off.'}
      >
        <Toggle on={userGamificationEnabled} onClick={toggleXp} disabled={savingXp} label="Show levels and XP" />
      </SettingRow>
    </div>
  );
}

// ──────────────────────────────── Page ─────────────────────────────────

export default function Settings() {
  const [params, setParams] = useSearchParams();
  const section = resolveSettingsSection(params.get('section'));
  // Organizations moved to the Organization page.
  const navigateTo = useNavigate();
  const movedToOrg = params.get('section') === 'teams';
  useEffect(() => { if (movedToOrg) navigateTo('/organization?tab=settings', { replace: true }); }, [movedToOrg, navigateTo]);
  const current = SECTIONS.find(s => s.id === section);

  // One highlight that glides to the active item — measured, so it works for
  // the vertical list and the phone's horizontal chip row alike.
  const listRef = useRef(null);
  const [pill, setPill] = useState(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return undefined;
    const measure = () => {
      const el = list.querySelector('.st-nav-item.is-on');
      if (!el) return;
      setPill(p => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight, anim: !!p }));
      if (list.scrollWidth > list.clientWidth) {
        const left = el.offsetLeft - list.scrollLeft;
        if (left < 0 || left + el.offsetWidth > list.clientWidth) {
          list.scrollTo({ left: el.offsetLeft - 16, behavior: 'smooth' });
        }
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(list);
    return () => ro.disconnect();
  }, [section]);

  const isPhone = useIsPhone();
  const go = (id) => {
    if (id === section && !isPhone) return;
    const next = new URLSearchParams(params);
    next.set('section', id);
    next.delete('tab');
    // A phone opens a section like a new screen, so Back returns to the list.
    if (isPhone) navPush('fwd');
    setParams(next, { replace: !isPhone });
    if (isPhone) window.scrollTo({ top: 0 });
  };

  // A phone: the sections as a list first; a section fills the screen.
  if (isPhone && !params.get('section')) {
    return (
      <div className="pset">
        <div className="pset-list stagger">
          {SECTIONS.map(s => (
            <button key={s.id} type="button" className="pset-row" onClick={() => go(s.id)}>
              <span className="pset-icon"><Icon name={s.icon} size={20} /></span>
              <span className="pset-text">
                <span className="pset-label">{s.label}</span>
                {s.blurb && <span className="pset-blurb">{s.blurb}</span>}
              </span>
              <Icon name="chevronRight" size={18} className="pset-chev" />
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="st-page">
      <nav className="st-nav" aria-label="Settings sections">
        <div className="st-nav-inner">
          <div className="eyebrow">Settings</div>
          <div ref={listRef} className={`st-nav-list ${pill ? 'has-pill' : ''}`}>
            {pill && (
              <span
                className={`st-nav-pill ${pill.anim ? 'is-anim' : ''}`}
                style={{ width: pill.w, height: pill.h, transform: `translate(${pill.x}px, ${pill.y}px)` }}
                aria-hidden="true"
              />
            )}
            {SECTIONS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                className={`st-nav-item ${section === s.id ? 'is-on' : ''}`}
                style={{ '--i': i }}
                onClick={() => go(s.id)}
                aria-current={section === s.id ? 'page' : undefined}
              >
                <Icon name={s.icon} size={16} />
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </nav>

      <div className={`st-main ${section === 'appearance' ? 'is-lab' : ''}`}>
        {section === 'appearance' ? (
          // Appearance is the theme lab: it fills the whole content area.
          <div key={section} className="st-panel st-panel-lab"><ThemeLab /></div>
        ) : (
        <div key={section} className="st-panel">
          <header className="st-head">
            <div className="eyebrow">Settings</div>
            <h1 className="page-title">{current.label}</h1>
            <p className="page-sub">{current.blurb}</p>
          </header>

          {section === 'profile' && <ProfileSection />}
          {section === 'account' && <AccountSection />}
          {section === 'presets' && <SubtaskPresetsCard />}
          {section === 'accessibility' && <AccessibilitySection />}
          {section === 'desktop' && <DesktopAppSettings />}
          {section === 'shortcuts' && <HotkeySettings />}
        </div>
        )}
      </div>
    </div>
  );
}
