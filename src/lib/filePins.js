// ══════════════════════════════════════════════════════════════
// Pinned replies on comment files (images and PDFs).
//
// A pinned reply is an ordinary task comment whose attachments hold one
// entry like:
//   { kind: 'pin', of: <comment id>, url: <file url>, name, page: 1, x: 0.42, y: 0.3 }
// x and y are fractions of the page (or image), so the pin lands on the
// same spot at any size. No extra table or migration needed.
// ══════════════════════════════════════════════════════════════

export const pinOf = (c) => (c?.attachments || []).find(a => a && a.kind === 'pin') || null;

export const isPdf = (a) => !!a && a.kind !== 'pin'
  && (a.type === 'application/pdf' || /\.pdf($|\?)/i.test(a.name || '') || /\.pdf($|\?)/i.test(a.url || ''));

/** Files you can open and pin on: images and PDFs. */
export const isReviewable = (a) => !!a && (a.kind === 'image' || isPdf(a));

/** Attachments that are real files (not pin markers). */
export const realFiles = (c) => (c?.attachments || []).filter(a => a && a.kind !== 'pin');

/** { [commentId]: n }: each file's pins numbered 1, 2, 3… oldest first. */
export function pinNumbers(comments) {
  const byFile = {};
  const out = {};
  [...comments]
    .filter(c => pinOf(c) && !c.failed)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    .forEach(c => {
      const url = pinOf(c).url;
      byFile[url] = (byFile[url] || 0) + 1;
      out[c.id] = byFile[url];
    });
  return out;
}

let pdfjsPromise = null;
/** pdf.js, loaded the first time a PDF is opened. */
export function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs').then((pdfjs) => {
      try {
        pdfjs.GlobalWorkerOptions.workerPort = new Worker(
          new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url),
          { type: 'module' },
        );
      } catch { /* pdf.js falls back to running on the page */ }
      return pdfjs;
    });
    pdfjsPromise.catch(() => { pdfjsPromise = null; });
  }
  return pdfjsPromise;
}
