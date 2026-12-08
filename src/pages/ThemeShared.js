import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useThemeCustomization } from '../context/ThemeCustomizationContext';
import { ThemeSwatch } from '../components/ThemePicker';
import { decodeTheme, stashPendingTheme } from '../lib/themeShare';
import { pickLook, sameLook } from '../lib/themePresets';
import { Icon, LogoMark, toast } from '../ui';
import './Auth.css';
import '../components/ThemePicker.css';

// Opened from a theme link someone sent: preview it, try it on, keep it.
export default function ThemeShared() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const { colors, mode, applyLook, saveLook, savedThemes } = useThemeCustomization();
  const d = params.get('d') || '';
  const theme = useMemo(() => decodeTheme(d), [d]);
  const [before, setBefore] = useState(null); // your look before trying it
  const [saving, setSaving] = useState(false);

  if (loading) return null;

  const current = { ...colors, mode: colors.mode || mode };
  const wearing = theme && sameLook(current, theme.look);
  const saved = theme && savedThemes.some(t => sameLook(t.colors, theme.look));

  const tryIt = () => { setBefore(pickLook(current)); applyLook(theme.look); };
  const undo = () => { applyLook(before); setBefore(null); };
  const save = async () => {
    setSaving(true);
    try { await saveLook(theme.name, theme.look); toast(`Saved “${theme.name}” to your themes`); } catch (err) { toast(err.message || 'Couldn’t save it', { icon: 'alert' }); }
    setSaving(false);
  };

  return (
    <div className="au-page">
      <div className="au-card au-card-wide anim-fade ts-card">
        <div className="au-logo" aria-hidden="true"><LogoMark size={19} /></div>
        {!theme ? (
          <>
            <h1 className="au-title">That theme link doesn’t work</h1>
            <p className="au-sub">It may have been cut short when it was copied. Ask for the link again.</p>
            <Link to="/dashboard" className="btn" style={{ marginTop: 20 }}>Go to TaskFlow</Link>
          </>
        ) : (
          <>
            <h1 className="au-title">{theme.name}</h1>
            <p className="au-sub">{theme.from ? <><strong>{theme.from}</strong> shared a theme with you.</> : 'Someone shared a theme with you.'}</p>
            <div className="ts-preview"><ThemeSwatch look={theme.look} /></div>
            {!user ? (
              <div className="ts-actions">
                <button type="button" className="btn btn-primary" onClick={() => { stashPendingTheme(d); navigate('/login'); }}>
                  Sign in to use it<Icon name="arrowRight" size={15} />
                </button>
              </div>
            ) : (
              <div className="ts-actions">
                {before ? (
                  <button type="button" className="btn" onClick={undo}><Icon name="undo" size={14} />Undo</button>
                ) : (
                  <button type="button" className="btn btn-primary" onClick={tryIt} disabled={wearing}>
                    <Icon name={wearing ? 'check' : 'sparkle'} size={14} />{wearing ? 'You’re using it' : 'Use this theme'}
                  </button>
                )}
                <button type="button" className="btn" onClick={save} disabled={saving || saved}>
                  {saving ? <span className="spinner spinner-sm" /> : <Icon name={saved ? 'check' : 'plus'} size={14} />}
                  {saved ? 'In your themes' : 'Save to my themes'}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => navigate('/dashboard')}>Done</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
