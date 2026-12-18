import React from 'react';

/**
 * The Kordelo mark: a K with a solid stem, its upper arm cut on a slant and
 * the lower arm floating free beside it.
 * Filled with currentColor, so it takes the colour of whatever it sits in.
 * `size` is the width; the mark is square.
 * The same shapes are in public/logo.svg and public/logo-mark.svg.
 */
export const LOGO_PATHS = [
  'M0 0H26V92H0Z',
  'M32 42L64 0H92L56 46Z',
  'M38 54H66L92 92H64Z',
];

export default function LogoMark({ size = 16, className, style, title }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 92 92"
      fill="currentColor"
      className={className}
      style={style}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      {LOGO_PATHS.map(d => <path key={d} d={d} />)}
    </svg>
  );
}
