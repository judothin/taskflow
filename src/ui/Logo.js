import React from 'react';

/**
 * The TaskFlow mark: a T with angled cuts beside the two bars of an F.
 * Filled with currentColor, so it takes the colour of whatever it sits in.
 * `size` is the width; the height follows the mark's proportions.
 * The same shapes are in public/logo.svg and the dev-comments plugin.
 */
export const LOGO_PATHS = [
  'M0 0H537V783L364 615V173H162Z',
  'M585 0H828V173H585Z',
  'M585 243H828V416H585Z',
];

export default function LogoMark({ size = 16, className, style, title }) {
  return (
    <svg
      width={size}
      height={Math.round(size * (783 / 828) * 100) / 100}
      viewBox="0 0 828 783"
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
