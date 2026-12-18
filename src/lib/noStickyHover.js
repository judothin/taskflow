// ============================================================
// No sticky hover on touch screens
// ------------------------------------------------------------
// iOS applies :hover on a tap and keeps it until you tap something else, so
// on a phone a tapped button or row stayed lit up after the tap: the
// "glitchy" half-pressed look. On a device with no hover at all, every
// :hover selector is removed from the app's own stylesheets (rules that
// only exist for hover go entirely), and :active gives the press feedback
// instead (components/Phone.css).
// ============================================================

const HOVER = /:hover/;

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
  // iOS only runs :active on elements once something listens for touches.
  document.addEventListener('touchstart', () => {}, { passive: true });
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
