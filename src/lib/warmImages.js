// Starts downloading images before they're on screen, so a card's picture
// is already in the browser cache when it appears. A few at a time, so it
// never crowds out what the page is loading right now.

const started = new Set();
const queue = [];
let active = 0;
const MAX = 4;

function pump() {
  while (active < MAX && queue.length) {
    const url = queue.shift();
    active += 1;
    const img = new Image();
    img.decoding = 'async';
    const done = () => { active -= 1; pump(); };
    img.onload = () => { (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(done); };
    img.onerror = done;
    img.src = url;
  }
}

/** Queue these image URLs; ones already started are skipped. */
export function warmImages(urls) {
  (urls || []).forEach(url => {
    if (!url || started.has(url)) return;
    started.add(url);
    queue.push(url);
  });
  pump();
}



