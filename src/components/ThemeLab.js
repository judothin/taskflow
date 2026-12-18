import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useThemeCustomization } from '../context/ThemeCustomizationContext';
import { Icon, Segmented, ConfirmDialog, toast } from '../ui';
import ColorSwatches, { PERSON_COLORS } from './ColorSwatches';
import { ThemePresets, SavedThemes } from './ThemePicker';
import { Range } from './SettingsControls';
import ThemePreview, { EDIT_LABELS } from './ThemePreview';
import useIsPhone from '../lib/useIsPhone';
import { pickLook } from '../lib/themePresets';
import {
  ACCENTS, DEFAULT_BG_TINT, MAX_BG_TINT_OPACITY, VIDEO_EXT, isVideoUrl,
  MAX_BG_IMAGE_BYTES, MAX_BG_VIDEO_BYTES, RADII, FONTS, loadFont,
  bgBrightnessOf, bgSaturateOf,
} from '../lib/themeColors';
import '../pages/Settings.css';
import './ThemeLab.css';

// The theme lab (Settings → Appearance): it fills the settings area. A big
// made-up project home in the middle wears your look; click any part of it
// (the backdrop, a button, the chart, a card, a heading) and the inspector
// on the right opens on just that. Everything saves as you go, and Undo /
// Redo (Ctrl+Z / Ctrl+Shift+Z) step back through it.

const MODES = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'system', label: 'System', icon: 'monitor' },
];
const FOCUS = [
  { value: 'top', label: 'Top' },
  { value: 'center', label: 'Middle' },
  { value: 'bottom', label: 'Bottom' },
];
const TABS = [
  { id: 'themes', label: 'Themes', icon: 'sparkle' },
  { id: 'colour', label: 'Colour', icon: 'palette' },
  { id: 'backdrop', label: 'Backdrop', icon: 'image' },
  { id: 'glass', label: 'Glass', icon: 'contrast' },
  { id: 'type', label: 'Type', icon: 'pen' },
];
// A click in the preview → the tab and the control that edits it.
const PICKS = {
  accent: { tab: 'colour', field: 'accent' },
  chart: { tab: 'colour', field: 'chart' },
  backdrop: { tab: 'backdrop', field: 'library' },
  frame: { tab: 'glass', field: 'glass' },
  glass: { tab: 'glass', field: 'glass' },
  type: { tab: 'type', field: 'font' },
};
// The preview part each tab is about (outlined while the tab is open).
const TAB_KIND = { colour: 'accent', backdrop: 'backdrop', glass: 'glass', type: 'type' };

function ErrorNote({ msg }) {
  if (!msg) return null;
  return (
    <div key={msg} className="notice notice-error wiggle" role="alert">
      <Icon name="alert" size={15} /><span>{msg}</span>
    </div>
  );
}

/** A labelled control, with its value on the right and a way back to the default. */
function Field({ id, flash, label, value, onReset, hint, children }) {
  return (
    <div className={`tl-field ${flash === id ? 'is-flash' : ''}`} data-field={id}>
      <div className="tl-field-head">
        <span className="tl-field-label">{label}</span>
        <span className="tl-field-val">
          {value}
          {onReset && (
            <button type="button" className="tl-reset anim-pop" onClick={onReset} title="Back to default" aria-label={`Reset ${label}`}>
              <Icon name="undo" size={12} />
            </button>
          )}
        </span>
      </div>
      {children}
      {hint && <p className="tl-hint">{hint}</p>}
    </div>
  );
}

function Slider({ id, flash, label, value, shown, min, max, step, onChange, isDefault, onReset, hint }) {
  return (
    <Field id={id} flash={flash} label={label} value={shown} onReset={isDefault ? null : onReset} hint={hint}>
      <Range value={value} min={min} max={max} step={step} label={label} onChange={onChange} />
    </Field>
  );
}

const lookKey = (l) => JSON.stringify(l);

export default function ThemeLab() {
  const isPhone = useIsPhone();
  const {
    mode, setThemeMode, accent, setAccent, colors, setColorValues, resetColor, restoreLook,
    backgrounds, uploadBackground, setBackground, deleteBackground, maxBackgrounds,
  } = useThemeCustomization();
  const { profile } = useAuth();

  const [tab, setTab] = useState('themes');
  const [selected, setSelected] = useState(null); // the preview part picked
  const [flash, setFlash] = useState(null);
  const panelRef = useRef(null);

  // Down to the bottom of the window. Measured, because the text-size
  // setting zooms the page and 100vh then comes up short.
  const labRef = useRef(null);
  useLayoutEffect(() => {
    const el = labRef.current;
    if (!el) return undefined;
    const fit = () => {
      if (window.innerWidth <= 900) { el.style.height = ''; return; }
      const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.height = `${Math.max(560, (window.innerHeight - top) / zoom)}px`;
    };
    fit();
    // Again once the panel has slid into place.
    const t = setTimeout(fit, 480);
    window.addEventListener('resize', fit);
    return () => { clearTimeout(t); window.removeEventListener('resize', fit); };
  }, []);

  // ── Undo / redo ──
  // Every change is a step; quick runs (dragging a slider) count as one.
  const hist = useRef({ undo: [], redo: [], last: 0, skip: false });
  const prev = useRef(pickLook(colors));
  const [, setSteps] = useState(0);
  useEffect(() => {
    const now = pickLook(colors);
    if (lookKey(now) === lookKey(prev.current)) return;
    const h = hist.current;
    if (h.skip) h.skip = false;
    else {
      if (!h.undo.length || Date.now() - h.last > 700) h.undo.push(prev.current);
      h.last = Date.now();
      h.redo = [];
    }
    prev.current = now;
    setSteps(n => n + 1);
  }, [colors]);
  const step = useCallback((from, to) => {
    const h = hist.current;
    const look = h[from].pop();
    if (!look) return;
    h[to].push(prev.current);
    h.skip = true;
    h.last = 0;
    restoreLook(look);
    setSteps(n => n + 1);
  }, [restoreLook]);
  const undo = useCallback(() => step('undo', 'redo'), [step]);
  const redo = useCallback(() => step('redo', 'undo'), [step]);

  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'range';
      if ((e.ctrlKey || e.metaKey) && !typing) {
        const k = e.key.toLowerCase();
        if (k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
        else if (k === 'y') { e.preventDefault(); redo(); }
      } else if (e.key === 'Escape' && !typing) {
        setSelected(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  // A click in the preview opens its tab and points at its control.
  const pick = (kind) => {
    const p = PICKS[kind];
    if (!p) return;
    setSelected(kind);
    setTab(p.tab);
    setFlash(p.field);
    requestAnimationFrame(() => {
      panelRef.current?.querySelector(`[data-field="${p.field}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  };
  useEffect(() => {
    if (!flash) return undefined;
    const t = setTimeout(() => setFlash(null), 1400);
    return () => clearTimeout(t);
  }, [flash]);
  const openTab = (id) => { setTab(id); setSelected(TAB_KIND[id] || null); };

  // ── Look values ──
  const chart = colors.chart || '';
  const chartMode = !chart ? 'mine' : chart === 'accent' ? 'accent' : 'custom';
  const chartColor = chartMode === 'mine' ? (profile?.color || 'var(--chart)') : chartMode === 'accent' ? 'var(--accent)' : chart;
  const pickChartMode = (m) => {
    if (m === 'mine') setColorValues({ chart: '' }, true);
    else if (m === 'accent') setColorValues({ chart: 'accent' }, true);
    else if (chartMode !== 'custom') setColorValues({ chart: accent || profile?.color || '#22a447' }, true);
  };
  const active = colors.background || null;
  const glassOpacity = Math.min(Math.max(Number(colors.glassOpacity) || 0.72, 0.1), 0.98);
  const glassBlur = colors.glassBlur == null ? 14 : Number(colors.glassBlur);
  const tintColor = colors.bgTint || DEFAULT_BG_TINT;
  const tintOpacity = Math.min(Math.max(Number(colors.bgTintOpacity) || 0, 0), MAX_BG_TINT_OPACITY);
  const bright = bgBrightnessOf(colors);
  const sat = bgSaturateOf(colors);
  const focus = colors.bgPosition || 'center';
  const radius = colors.radius || 'soft';
  const font = colors.font || '';
  // Picking a wash colour while its strength sits at 0 would look like
  // nothing happened, so give it a visible start (one change, both keys).
  const pickTint = (hex) => setColorValues(tintOpacity > 0 ? { bgTint: hex } : { bgTint: hex, bgTintOpacity: 0.3 });
  const pct = (v) => `${Math.round(v * 100)}%`;

  // ── Backdrop library ──
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [bgError, setBgError] = useState('');
  const [over, setOver] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const full = backgrounds.length >= maxBackgrounds;
  const upload = async (file) => {
    if (!file) return;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const video = file.type.startsWith('video/') || VIDEO_EXT.includes(ext);
    if (video && isPhone) { setBgError('Video backgrounds are off on phones. Pick an image.'); return; }
    if (video && !VIDEO_EXT.includes(ext)) { setBgError('Videos need to be MP4, MOV or WebM.'); return; }
    if (!video && !file.type.startsWith('image/')) { setBgError('That isn’t an image or a video.'); return; }
    if (video && file.size > MAX_BG_VIDEO_BYTES) { setBgError('Videos must be 10 MB or smaller.'); return; }
    if (!video && file.size > MAX_BG_IMAGE_BYTES) { setBgError('Images must be 5 MB or smaller.'); return; }
    setBgError(''); setBusy(true);
    try {
      const url = await uploadBackground(file);
      if (url) setBackground(url);
    } catch (err) {
      setBgError(err.message || 'Upload failed.');
    } finally {
      setBusy(false);
    }
  };
  const doDelete = async () => {
    setDeleting(true);
    try {
      await deleteBackground(confirmDel);
      setConfirmDel(null);
      toast('Background deleted');
    } catch (err) {
      setBgError(err.message || 'Couldn’t delete it. Try again.');
      setConfirmDel(null);
    } finally {
      setDeleting(false);
    }
  };
  // Drop a file anywhere on the canvas to make it the backdrop.
  const dropProps = {
    onDragOver: (e) => { if (Array.from(e.dataTransfer?.types || []).includes('Files')) { e.preventDefault(); setOver(true); } },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); },
    onDrop: (e) => { e.preventDefault(); setOver(false); if (!full) { upload(e.dataTransfer.files?.[0]); pick('backdrop'); } },
  };

  const h = hist.current;

  return (
    <div className="lab" ref={labRef}>
      <header className="lab-bar">
        <div className="lab-title">
          <span>Theme lab</span>
          <span className="lab-saved"><Icon name="check" size={11} stroke={2.6} />Saved as you go</span>
        </div>
        <div className="lab-history">
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={undo} disabled={!h.undo.length} title="Undo (Ctrl+Z)" aria-label="Undo">
            <Icon name="undo" size={15} />
          </button>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={redo} disabled={!h.redo.length} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
            <Icon name="undo" size={15} style={{ transform: 'scaleX(-1)' }} />
          </button>
        </div>
        <div className="lab-toks">
          <button type="button" className="tl-tok" onClick={() => pick('accent')}><i />{accent ? accent.toUpperCase() : 'Ink'}</button>
          <button type="button" className="tl-tok" onClick={() => pick('type')}>{(FONTS.find(f => f.value === font) || FONTS[0]).label}</button>
          <button type="button" className="tl-tok" onClick={() => pick('glass')}>{(RADII.find(r => r.value === radius) || RADII[1]).label} corners</button>
          {active && <button type="button" className="tl-tok" onClick={() => pick('backdrop')}>Blur {glassBlur}px</button>}
        </div>
        <Segmented size="sm" className="lab-mode" value={mode} onChange={setThemeMode} options={MODES} ariaLabel="Mode" />
      </header>

      <main className={`lab-canvas ${over ? 'is-over' : ''}`} {...dropProps}>
        <div className="lab-stage">
          <ThemePreview colors={colors} chartColor={chartColor} selected={selected} onPick={pick} />
        </div>
        <p className="lab-hint">
          <Icon name="info" size={13} />
          {selected
            ? <span>Editing <b>{EDIT_LABELS[selected]}</b> · click something else, or Esc to let go</span>
            : <span>Click anything in the preview to edit it · drop an image or video here for the backdrop</span>}
        </p>
        {over && <div className="lab-drop"><Icon name="upload" size={22} />Drop to use as your backdrop</div>}
      </main>

      <aside className="lab-panel" ref={panelRef}>
        <nav className="lab-tabs" role="tablist" aria-label="Inspector">
          {TABS.map(t => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`lab-tab ${tab === t.id ? 'is-on' : ''}`} onClick={() => openTab(t.id)}>
              <Icon name={t.icon} size={15} />{t.label}
            </button>
          ))}
        </nav>

        <div key={tab} className="lab-body">
          {tab === 'themes' && (
            <>
              <section className="lab-section">
                <div className="lab-section-head">
                  <span className="lab-section-title">Ready-made</span>
                  <span className="lab-section-note">A whole look in one click</span>
                </div>
                <ThemePresets share />
              </section>
              <section className="lab-section">
                <div className="lab-section-head">
                  <span className="lab-section-title">Your themes</span>
                  <span className="lab-section-note">Save this look to come back to it</span>
                </div>
                <SavedThemes />
              </section>
            </>
          )}

          {tab === 'colour' && (
            <>
              <Field id="mode" flash={flash} label="Mode">
                <Segmented className="st-seg tl-seg-fill" value={mode} onChange={setThemeMode} options={MODES} ariaLabel="Mode" />
              </Field>
              <Field id="accent" flash={flash} label="Accent" value={accent ? accent.toUpperCase() : 'Ink'} onReset={accent ? () => setAccent('') : null}
                hint="Buttons, tabs, ticks, progress and highlights.">
                <ColorSwatches value={accent} onChange={setAccent} onCustom={(hex) => setColorValues({ accent: hex })} options={ACCENTS} custom label="Accent color" />
              </Field>
              <Field id="chart" flash={flash} label="Charts" hint="The bars and lines on Home, dashboards and stats.">
                <Segmented
                  className="st-seg tl-seg-fill"
                  value={chartMode}
                  onChange={pickChartMode}
                  options={[{ value: 'mine', label: 'Their own' }, { value: 'accent', label: 'Accent' }, { value: 'custom', label: 'Pick one' }]}
                  ariaLabel="Chart colour"
                />
                {chartMode === 'custom' && (
                  <ColorSwatches value={chart} onChange={(c) => setColorValues({ chart: c || '' }, true)} onCustom={(hex) => setColorValues({ chart: hex })} options={PERSON_COLORS} custom label="Chart colour" />
                )}
              </Field>
            </>
          )}

          {tab === 'backdrop' && (
            <>
              <Field id="library" flash={flash} label="Backdrop" value={`${backgrounds.length}/${maxBackgrounds}`}>
                <div className="st-bg-grid tl-bg-grid">
                  <button type="button" className={`st-bg-tile st-bg-none ${!active ? 'is-on' : ''}`} onClick={() => setBackground(null)} aria-pressed={!active}>
                    <span>None</span>
                  </button>
                  {backgrounds.filter(bg => !(isPhone && isVideoUrl(bg.url))).map((bg, i) => (
                    <div
                      key={bg.id}
                      role="button"
                      tabIndex={0}
                      className={`st-bg-tile ${active === bg.url ? 'is-on' : ''}`}
                      style={{ ...(isVideoUrl(bg.url) ? {} : { backgroundImage: `url("${bg.url}")` }), '--i': i + 1 }}
                      onClick={() => setBackground(bg.url)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setBackground(bg.url); } }}
                      aria-pressed={active === bg.url}
                      aria-label="Use this background"
                    >
                      {isVideoUrl(bg.url) && (
                        <>
                          <video className="st-bg-vid" src={bg.url} muted loop playsInline preload="metadata"
                            onMouseEnter={e => { const p = e.currentTarget.play(); if (p && p.catch) p.catch(() => {}); }}
                            onMouseLeave={e => e.currentTarget.pause()} />
                          <span className="st-bg-kind"><Icon name="play" size={10} stroke={2.6} /> Video</span>
                        </>
                      )}
                      {active === bg.url && <span className="st-bg-on"><Icon name="check" size={12} stroke={2.8} /></span>}
                      <button type="button" className="st-bg-x" onClick={(e) => { e.stopPropagation(); setConfirmDel(bg); }} aria-label="Delete background">
                        <Icon name="x" size={12} stroke={2.4} />
                      </button>
                    </div>
                  ))}
                  <button type="button" className="st-bg-tile st-bg-add" onClick={() => fileRef.current?.click()} disabled={busy || full} style={{ '--i': backgrounds.length + 1 }}>
                    {busy ? <span className="spinner spinner-sm" /> : <Icon name="upload" size={16} />}
                    {busy ? 'Uploading…' : full ? 'Library full' : 'Upload'}
                  </button>
                </div>
                <p className="tl-hint">{isPhone ? 'Images up to 5 MB. Video backgrounds are off on phones.' : 'Images up to 5 MB, MP4, MOV or WebM videos up to 10 MB. Or drop one on the preview.'}</p>
                <input ref={fileRef} type="file" accept={isPhone ? 'image/*' : 'image/*,video/mp4,video/quicktime,video/webm,.mp4,.m4v,.mov,.webm'} hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; upload(f); }} />
                <ErrorNote msg={bgError} />
              </Field>

              {active ? (
                <>
                  <Slider id="blur" flash={flash} label="Blur" value={glassBlur} shown={`${glassBlur}px`} min={0} max={100} step={1}
                    onChange={(v) => setColorValues({ glassBlur: v })} isDefault={colors.glassBlur == null} onReset={() => resetColor('glassBlur')} />
                  <Slider id="bright" flash={flash} label="Brightness" value={bright} shown={pct(bright)} min={0.4} max={1.4} step={0.01}
                    onChange={(v) => setColorValues({ bgBrightness: v })} isDefault={bright === 1} onReset={() => resetColor('bgBrightness')} />
                  <Slider id="sat" flash={flash} label="Saturation" value={sat} shown={pct(sat)} min={0} max={2} step={0.01}
                    onChange={(v) => setColorValues({ bgSaturate: v })} isDefault={sat === 1} onReset={() => resetColor('bgSaturate')} />
                  <Field id="focus" flash={flash} label="Keep in view" onReset={focus !== 'center' ? () => resetColor('bgPosition') : null}>
                    <Segmented className="st-seg tl-seg-fill" value={focus} onChange={(v) => (v === 'center' ? resetColor('bgPosition') : setColorValues({ bgPosition: v }, true))} options={FOCUS} ariaLabel="Part of the backdrop to keep in view" />
                  </Field>
                  <Field id="wash" flash={flash} label="Colour wash" value={tintOpacity > 0 ? `${tintColor.toUpperCase()} · ${pct(tintOpacity)}` : 'Off'}
                    onReset={tintOpacity > 0 ? () => setColorValues({ bgTintOpacity: 0 }, true) : null}>
                    <div className="st-tint-row">
                      <label className="st-tint-swatch" style={{ '--sw': tintColor }} title="Wash colour">
                        <input type="color" value={tintColor} onChange={(e) => pickTint(e.target.value)} aria-label="Wash colour" />
                      </label>
                      <Range value={tintOpacity} min={0} max={MAX_BG_TINT_OPACITY} step={0.01} label="Wash strength" onChange={(v) => setColorValues({ bgTintOpacity: v })} />
                    </div>
                  </Field>
                </>
              ) : (
                <p className="tl-note"><Icon name="image" size={14} />Pick or upload a backdrop to blur, brighten and wash it.</p>
              )}
            </>
          )}

          {tab === 'glass' && (
            <>
              {active ? (
                <Slider id="glass" flash={flash} label="Glass panels" value={glassOpacity} shown={pct(glassOpacity)} min={0.1} max={0.98} step={0.01}
                  onChange={(v) => setColorValues({ glassOpacity: v })} isDefault={colors.glassOpacity == null} onReset={() => resetColor('glassOpacity')}
                  hint="How solid cards, menus and the frame are over your backdrop." />
              ) : (
                <p className="tl-note" data-field="glass"><Icon name="contrast" size={14} />Panels are solid without a backdrop. Add one to frost them.</p>
              )}
              <Field id="corners" flash={flash} label="Corners" onReset={radius !== 'soft' ? () => resetColor('radius') : null} hint="Every card, button and field.">
                <div className="tl-chips" role="radiogroup" aria-label="Corners">
                  {RADII.map(r => (
                    <button key={r.value} type="button" role="radio" aria-checked={radius === r.value}
                      className={`tl-chip ${radius === r.value ? 'is-on' : ''}`}
                      onClick={() => setColorValues({ radius: r.value === 'soft' ? '' : r.value }, true)}>
                      <span className="tl-corner" style={{ borderTopLeftRadius: `${Math.round(14 * r.scale)}px` }} />
                      {r.label}
                    </button>
                  ))}
                </div>
              </Field>
            </>
          )}

          {tab === 'type' && (
            <Field id="font" flash={flash} label="Typeface" onReset={font ? () => resetColor('font') : null} hint="Used everywhere: headings, tasks, menus.">
              <div className="tl-fonts" role="radiogroup" aria-label="Typeface">
                {FONTS.map(f => {
                  loadFont(f);
                  return (
                    <button key={f.value || 'inter'} type="button" role="radio" aria-checked={font === f.value}
                      className={`tl-font ${font === f.value ? 'is-on' : ''}`}
                      style={{ fontFamily: f.stack || "'Inter', sans-serif" }}
                      onClick={() => setColorValues({ font: f.value }, true)}>
                      <span className="tl-font-aa">Aa</span>
                      <span className="tl-font-name">{f.label}</span>
                    </button>
                  );
                })}
              </div>
            </Field>
          )}
        </div>
      </aside>

      {confirmDel && (
        <ConfirmDialog
          title="Delete this background?"
          text={active === confirmDel.url
            ? 'It’s your current background, so the app will switch to plain. The image is removed from your account for good.'
            : 'The image is removed from your account for good. This can’t be undone.'}
          confirmLabel="Delete"
          danger
          busy={deleting}
          onConfirm={doDelete}
          onClose={() => !deleting && setConfirmDel(null)}
        />
      )}
    </div>
  );
}
