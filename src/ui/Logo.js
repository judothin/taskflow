import React from 'react';

/**
 * The Ellva mark: an E, its top and bottom bars cut on a slant, with the
 * middle bar floating free beside the spine.
 * Filled with currentColor, so it takes the colour of whatever it sits in.
 * `size` is the width; the height follows the mark's proportions.
 * The same shapes are in public/logo.svg and public/logo-mark.svg.
 */
export const LOGO_PATHS = [
  'M0 0H620L447 173H173V610H447L620 783H0Z',
  'M243 305H500V478H243Z',
];

export default function LogoMark({ size = 16, className, style, title }) {
  return (
    <svg
      width={size}
      height={Math.round(size * (783 / 620) * 100) / 100}
      viewBox="0 0 620 783"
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
