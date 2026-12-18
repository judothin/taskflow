// ============================================================
// Pages that download when first needed
// ------------------------------------------------------------
// The first download holds only what the first screen needs; every other
// page (and the big dialogs) is its own file, fetched the moment you open
// it or, more usually, quietly once the app is idle (preloadPages, from
// lib/pagePrefetch), so opening one is still instant.
//
// Their styles are not split off: each page's CSS is imported up front
// (App.js), so the order of the app's style rules never changes.
//
// If a new version went live while a tab was open, the old version's page
// files are gone: the tab reloads once to pick up the new version.
// ============================================================

import React from 'react';

const RELOADED = 'tf-chunk-reload';
const loaders = [];
const isChunkError = (e) => /ChunkLoadError|Loading (CSS )?chunk|dynamically imported module/i.test(`${e?.name} ${e?.message}`);

export default function lazyPage(load) {
  let pending = null;
  const get = () => {
    if (!pending) {
      pending = load().then((mod) => {
        try { sessionStorage.removeItem(RELOADED); } catch { /* storage off */ }
        return mod;
      }, (err) => {
        pending = null;
        if (isChunkError(err)) {
          try {
            if (!sessionStorage.getItem(RELOADED)) {
              sessionStorage.setItem(RELOADED, '1');
              window.location.reload();
              return new Promise(() => {});
            }
          } catch { /* storage off */ }
        }
        throw err;
      });
    }
    return pending;
  };
  const Page = React.lazy(get);
  Page.preload = get;
  loaders.push(get);
  return Page;
}

/** Fetch every page's file, one after another (once the app is idle). */
export function preloadPages() {
  return loaders.reduce((p, get) => p.then(() => get().catch(() => {})), Promise.resolve());
}
