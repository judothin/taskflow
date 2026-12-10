import React from 'react';
import { useProjects } from '../lib/projects';
import { Icon, Menu, MenuItem, MenuLabel, useMenu } from '../ui';

/**
 * How a project is shown everywhere: its image, else its icon on its colour,
 * else a plain colour square. Pass `project`, or color/icon/image directly.
 * An icon or image is drawn at markSize (default 16px) so it can be made out.
 */
/** A project icon that is an uploaded SVG (its URL) rather than a built-in name. */
export const isCustomIcon = (ic) => typeof ic === 'string' && (ic.startsWith('https://') || ic.startsWith('http://'));

/** A project's icon: built-in, or an uploaded SVG drawn in the current text colour. */
export function ProjectGlyph({ icon, size = 15, stroke }) {
  if (isCustomIcon(icon)) {
    const m = `url("${icon}")`;
    return <span className="proj-glyph" style={{ width: size, height: size, WebkitMaskImage: m, maskImage: m }} aria-hidden="true" />;
  }
  return <Icon name={icon} size={size} stroke={stroke} />;
}

export function ProjectSwatch({ project, color, icon, image, size = 10, markSize = 16, className = '' }) {
  const c = color ?? project?.color;
  const ic = icon ?? project?.icon;
  const img = image ?? project?.image_url;
  const s = img || ic ? Math.max(size, markSize) : size;
  if (img) {
    return <img className={`proj-swatch is-mark proj-img ${className}`} src={img} alt="" width={s} height={s} draggable={false} aria-hidden="true" />;
  }
  return (
    <span className={`proj-swatch ${ic ? 'is-mark' : ''} ${className}`} style={{ '--proj': c || 'var(--text-4)', width: s, height: s }} aria-hidden="true">
      {ic && <ProjectGlyph icon={ic} size={Math.round(s * 0.64)} stroke={s >= 20 ? 2.1 : 2.3} />}
    </span>
  );
}

/** Inline project picker (task sheet meta row). */
export default function ProjectSelect({ value, onChange }) {
  const { projects } = useProjects();
  const menu = useMenu();
  const cur = projects.find(p => p.id === value);
  if (!projects.length) return <span className="t-3">No projects yet</span>;
  return (
    <>
      <button ref={menu.anchorRef} type="button" className="proj-select" onClick={menu.toggle}>
        <ProjectSwatch project={cur} />
        <span className="truncate">{cur ? cur.name : 'No project'}</span>
        <Icon name="chevronDown" size={13} />
      </button>
      <Menu {...menu.props} width={220}>
        <MenuLabel>Project</MenuLabel>
        {projects.map(p => (
          <MenuItem key={p.id} checked={p.id === value} onClick={() => onChange(p.id)}>
            <span className="proj-menu-row"><ProjectSwatch project={p} />{p.name}</span>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
