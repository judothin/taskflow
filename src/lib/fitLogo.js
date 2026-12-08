// Tidies an uploaded organization logo so it sits right in the top-left of
// the app, whatever file people pick:
//   1. A plain background (white, black, any flat colour around the edges)
//      is cleared to transparent, flooding in from the edges only, so the
//      same colour inside the artwork (a white letter, say) is kept.
//   2. Empty space around the artwork is cropped off.
//   3. The result is scaled to a fixed height (4x the 30px it's shown at,
//      so it stays sharp on retina screens) and saved as a PNG.

const OUT_H = 120;        // shown at 30px tall
const MAX_W = 720;        // 6:1 at most, the width of the sidebar
const WORK_MAX = 2000;    // bigger sources are shrunk first, for speed
const TOL = 38;           // how close a colour must be to count as background
const SOFT = 24;          // fade range past TOL, for smooth anti-aliased edges

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That image couldn’t be read.')); };
    img.src = url;
  });
}

// Reads a canvas back as a PNG file.
const toFile = (canvas) => new Promise((resolve, reject) => {
  canvas.toBlob((b) => (b ? resolve(new File([b], 'logo.png', { type: 'image/png' })) : reject(new Error('Couldn’t process the logo.'))), 'image/png');
});

// Exported for testing: works on raw RGBA pixels in place, returns the
// bounding box of what's left, or null when nothing is.
export function clearAndMeasure(data, w, h) {
  const at = (x, y) => (y * w + x) * 4;
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  const transparentEdge = corners.some(i => data[i + 3] < 200);

  if (!transparentEdge) {
    // The most common corner colour is the background.
    const key = (i) => `${data[i] >> 4},${data[i + 1] >> 4},${data[i + 2] >> 4}`;
    const counts = {};
    corners.forEach(i => { counts[key(i)] = (counts[key(i)] || 0) + 1; });
    const best = corners.reduce((a, i) => (counts[key(i)] > counts[key(a)] ? i : a), corners[0]);
    const br = data[best], bg = data[best + 1], bb = data[best + 2];
    const dist = (i) => Math.max(Math.abs(data[i] - br), Math.abs(data[i + 1] - bg), Math.abs(data[i + 2] - bb));

    // Flood from every edge pixel through background-coloured pixels.
    const seen = new Uint8Array(w * h);
    const stack = [];
    const push = (x, y) => {
      const p = y * w + x;
      if (seen[p]) return;
      seen[p] = 1;
      const d = dist(p * 4);
      if (d <= TOL) { data[p * 4 + 3] = 0; stack.push(p); }
      else if (d <= TOL + SOFT) data[p * 4 + 3] = Math.round(data[p * 4 + 3] * (d - TOL) / SOFT);
    };
    for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
    for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
    while (stack.length) {
      const p = stack.pop(), x = p % w, y = (p - x) / w;
      if (x > 0) push(x - 1, y);
      if (x < w - 1) push(x + 1, y);
      if (y > 0) push(x, y - 1);
      if (y < h - 1) push(x, y + 1);
    }
  }

  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[at(x, y) + 3] > 12) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export default async function fitLogo(file) {
  const img = await loadImage(file);
  let w = img.naturalWidth || 512, h = img.naturalHeight || 512;
  const s = Math.min(1, WORK_MAX / Math.max(w, h));
  w = Math.max(1, Math.round(w * s)); h = Math.max(1, Math.round(h * s));

  const work = document.createElement('canvas');
  work.width = w; work.height = h;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h);
  const box = clearAndMeasure(pixels.data, w, h) || { x: 0, y: 0, w, h };
  ctx.putImageData(pixels, 0, 0);

  // A hair of breathing room so edges never touch the crop.
  const pad = Math.round(Math.max(box.w, box.h) * 0.02);
  const sx = Math.max(0, box.x - pad), sy = Math.max(0, box.y - pad);
  const sw = Math.min(w - sx, box.w + pad * 2), sh = Math.min(h - sy, box.h + pad * 2);

  let outH = OUT_H, outW = Math.round(sw * (OUT_H / sh));
  if (outW > MAX_W) { outW = MAX_W; outH = Math.max(1, Math.round(sh * (MAX_W / sw))); }

  const out = document.createElement('canvas');
  out.width = outW; out.height = outH;
  const octx = out.getContext('2d');
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(work, sx, sy, sw, sh, 0, 0, outW, outH);
  return toFile(out);
}
