import React, { useEffect, useState } from 'react';
import {
  HOTKEY_ACTIONS, HOTKEY_DEFAULTS, HOTKEYS_CHANGED, MODIFIER_KEYS, IS_MAC,
  getHotkeys, setHotkey, resetHotkeys, comboOf, comboKeys, comboProblem, isSingleKey, setRecording,
} from '../lib/hotkeys';
import { Icon } from '../ui';

const Keys = ({ keys }) => keys.map((k, i) => <kbd key={`${k}${i}`} className="hk-kbd">{k}</kbd>);

/**
 * Settings → Shortcuts. Click a shortcut, press the keys you want.
 * Backspace turns it off, Esc cancels. Same model as the dev-comments
 * plugin's shortcut settings; the combos live in lib/hotkeys.js.
 */
export default function HotkeySettings() {
  const [map, setMap] = useState(getHotkeys);
  const [rec, setRec] = useState(null);     // action id being recorded
  const [held, setHeld] = useState([]);     // modifiers held while recording
  const [msg, setMsg] = useState({ text: '', warn: false });

  useEffect(() => {
    const sync = () => setMap(getHotkeys());
    window.addEventListener(HOTKEYS_CHANGED, sync);
    return () => window.removeEventListener(HOTKEYS_CHANGED, sync);
  }, []);

  // While recording, every key goes here first and nothing else runs.
  useEffect(() => {
    if (!rec) return undefined;
    setRecording(true);
    const stop = () => { setRec(null); setHeld([]); };
    const onDown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
      if (e.key === 'Escape' && plain) { stop(); return; }
      if ((e.key === 'Backspace' || e.key === 'Delete') && plain) {
        setHotkey(rec, '');
        setMsg({ text: '', warn: false });
        stop();
        return;
      }
      if (MODIFIER_KEYS.includes(e.key)) {
        setHeld([e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean));
        return;
      }
      const combo = comboOf(e);
      const problem = comboProblem(combo);
      if (problem) { setMsg({ text: problem, warn: true }); return; }
      const moved = setHotkey(rec, combo);
      setMsg(moved
        ? { text: `That was the shortcut for “${moved}”, which is now off.`, warn: true }
        : { text: isSingleKey(combo) ? 'Single keys only work when you’re not typing in a box.' : '', warn: false });
      stop();
    };
    const onUp = (e) => {
      if (MODIFIER_KEYS.includes(e.key)) {
        setHeld([e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean));
      }
    };
    const onClickAway = (e) => { if (!e.target.closest?.('.hk-key')) stop(); };
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    document.addEventListener('mousedown', onClickAway);
    return () => {
      setRecording(false);
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
      document.removeEventListener('mousedown', onClickAway);
    };
  }, [rec]);

  const start = (id) => {
    setMsg({ text: '', warn: false });
    setHeld([]);
    setRec(r => (r === id ? null : id));
  };
  const toggleOff = (id) => {
    setHotkey(id, map[id] ? '' : HOTKEY_DEFAULTS[id]);
    setMsg({ text: '', warn: false });
  };
  const changed = HOTKEY_ACTIONS.some(a => map[a.id] !== HOTKEY_DEFAULTS[a.id]);

  const groups = [...new Set(HOTKEY_ACTIONS.map(a => a.group))];

  return (
    <div className="hk">
      <p className="hk-intro">
        Click a shortcut, then press the keys you want. <b>Backspace</b> turns it off, <b>Esc</b> cancels.
        Single keys (like <kbd className="hk-kbd">N</kbd>) only work when you’re not typing; add Ctrl or Alt
        {IS_MAC ? ' (⌘ works wherever Ctrl is set)' : ''} to use one anywhere. Saved in this browser.
      </p>

      {groups.map(g => (
        <section key={g} className="hk-group">
          <h3 className="hk-group-title">{g}</h3>
          <div className="st-rows stagger">
            {HOTKEY_ACTIONS.filter(a => a.group === g).map(a => {
              const combo = map[a.id];
              const recording = rec === a.id;
              return (
                <div key={a.id} className="st-row hk-row">
                  <div className="st-row-text">
                    <div className="st-row-label">{a.label}</div>
                    {a.desc && <div className="st-row-desc">{a.desc}</div>}
                  </div>
                  <div className="st-row-ctrl hk-ctrl">
                    <button
                      type="button"
                      className={`hk-key ${recording ? 'is-rec' : ''} ${combo ? '' : 'is-off'}`}
                      onClick={() => start(a.id)}
                      aria-label={`Change the shortcut for ${a.label}`}
                    >
                      {recording ? (
                        held.length
                          ? <><Keys keys={comboKeys(`${held.join('+')}+KeyX`).slice(0, -1)} /><span className="hk-rec">+ …</span></>
                          : <span className="hk-rec">Press keys…</span>
                      ) : combo ? <Keys key={combo} keys={comboKeys(combo)} /> : <span className="hk-none">Off</span>}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm hk-x"
                      onClick={() => toggleOff(a.id)}
                      title={combo ? 'Turn off' : 'Restore the default'}
                      aria-label={combo ? `Turn off ${a.label}` : `Restore the default for ${a.label}`}
                      disabled={!combo && !HOTKEY_DEFAULTS[a.id]}
                    >
                      <Icon name={combo ? 'x' : 'refresh'} size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}

      <div className="hk-foot">
        <p key={msg.text} className={`hk-msg ${msg.warn ? 'is-warn' : ''}`} aria-live="polite">{msg.text}</p>
        <button
          type="button"
          className="btn"
          onClick={() => { setRec(null); resetHotkeys(); setMsg({ text: 'Back to the defaults.', warn: false }); }}
          disabled={!changed}
        >
          Reset to defaults
        </button>
      </div>
    </div>
  );
}
