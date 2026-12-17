// ============================================================
// Smaller copies of uploaded images, from thumb.php on the file server
// (inmotion/taskflow-files/thumb.php), so a board or card downloads what
// it shows instead of full-size originals.
//
//   thumbUrl(url, 480)       → a ≈480px-wide copy's URL (or url itself)
//   thumbWidth(cssPx)        → the size to ask for, for this screen
//   useThumbsWorking()       → false once thumb.php turned out to be missing
//   thumbFailed()            → call from an <img onError> on a thumbnail
//
// Anything that isn't one of our server's images, and every image once
// thumb.php has failed (not uploaded yet), uses the original.
// ============================================================
import { useEffect, useState } from 'react';
import { FILES_URL, fileRefOf } from './files';

export const THUMB_WIDTHS = [240, 480, 960, 1600, 2400];
const IMAGE = /\.(jpe?g|png|webp|gif)$/i;
const OFF_KEY = 'tf-thumbs-off';
const OFF_EVENT = 'tf-thumbs-off';

let off = (() => { try { return sessionStorage.getItem(OFF_KEY) === '1'; } catch { return false; } })();

/** The thumbnail size (one of THUMB_WIDTHS) for something drawn `cssPx` wide. */
export function thumbWidth(cssPx) {
  const need = cssPx * Math.min(window.devicePixelRatio || 1, 2);
  return THUMB_WIDTHS.find(w => w >= need) || THUMB_WIDTHS[THUMB_WIDTHS.length - 1];
}

/** A smaller copy of one of our uploaded images, about `w` px wide; else `url`. */
export function thumbUrl(url, w) {
  if (off || !FILES_URL || !url) return url;
  const ref = fileRefOf(url);
  if (!ref || ref.where !== 'server' || !IMAGE.test(ref.path)) return url;
  return `${FILES_URL}/thumb.php?p=${encodeURIComponent(ref.path)}&w=${w}`;
}

/**
 * A thumbnail failed to load (the caller shows the original instead). If
 * thumb.php itself isn't on the server, use originals from now on (this tab).
 */
let probing = null;
export function thumbFailed() {
  if (off || probing) return;
  // With no image named, a working thumb.php answers 400 (with a CORS header);
  // a missing one, a 404 without one, which fetch can't read and rejects.
  probing = fetch(`${FILES_URL}/thumb.php`, { method: 'HEAD', cache: 'no-store' })
    .then(r => r.status === 404 || r.status >= 500)
    .catch(() => navigator.onLine !== false)
    .then(missing => {
      if (!missing) { probing = null; return; }
      off = true;
      try { sessionStorage.setItem(OFF_KEY, '1'); } catch { /* ignore */ }
      window.dispatchEvent(new CustomEvent(OFF_EVENT));
    });
}

/** Re-renders when thumbnails get switched off, so images fall back. */
export function useThumbsWorking() {
  const [on, setOn] = useState(!off);
  useEffect(() => {
    const fn = () => setOn(false);
    window.addEventListener(OFF_EVENT, fn);
    return () => window.removeEventListener(OFF_EVENT, fn);
  }, []);
  return on;
}
