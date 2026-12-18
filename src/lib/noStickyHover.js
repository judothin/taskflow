// ============================================================
// No hover (or press) effects on touch screens
// ------------------------------------------------------------
// iOS applies :hover on a tap and keeps it until you tap something else, so
// on a phone a tapped button or row stayed lit up after the tap, and :active
// lights rows up as a finger merely passes over them while scrolling. On a
// device with no hover at all, every :hover and :active selector is removed
// from the app's own stylesheets (rules that only exist for them go
// entirely). Rows react to a long press instead (lib/longPress.js).
// ============================================================

const HOVER = /:hover|:active/;

function strip(rules, owner) {
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i];
    if (rule.cssRules && !rule.selectorText) { strip(rule.cssRules, rule); continue; }
    if (!rule.selectorText || !HOVER.test(rule.selectorText)) continue;
    const keep = rule.selectorText.split(/,(?![^(]*\))/).filter(s => !HOVER.test(s));
    if (keep.length) rule.selectorText = keep.join(',');
    else owner.deleteRule(i);
  }
}

function cleanAll() {
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; } // another site's (fonts)
    if (rules) strip(rules, sheet);
  }
}

export function noStickyHover() {
  if (!window.matchMedia?.('(hover: none)').matches) return;
  cleanAll();
  // Stylesheets that arrive later (lazy pages, the dev server's injections).
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; cleanAll(); });
  }).observe(document.head, { childList: true, subtree: true, characterData: true });
  document.addEventListener('load', (e) => { if (e.target.tagName === 'LINK') cleanAll(); }, true);
}
