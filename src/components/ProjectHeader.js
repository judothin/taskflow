import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTeam } from '../context/TeamContext';
import { useAuth } from '../context/AuthContext';
import { useWaitingOnMeCount } from '../lib/reviews';
import { openProjectDialog } from '../lib/events';
import { Icon, Tabs, Menu, MenuItem, MenuSep, MenuLabel, useMenu } from '../ui';
import { projectMenu } from './ProjectDialog';
import { ProjectGlyph } from './ProjectSelect';
import { PROJECT_VIEWS, projectPath } from '../lib/projects';
import { useProjectTabs, SECTION_PREFIX } from '../lib/projectTabs';
import { moveSection } from '../lib/sectionOrder';
import { useSortable } from '../lib/sortable';
import { sectionColor } from '../lib/sections';

export { PROJECT_VIEWS, projectPath } from '../lib/projects';

/**
 * Top of a project page, like Asana's: the project's colour tile and name,
 * its menu, and the views (List, Board, Dashboard) as tabs.
 */
export default function ProjectHeader({ project, projectId, view, openCount, doneCount }) {
  const navigate = useNavigate();
  const { activeTeamId } = useTeam();
  const { user } = useAuth();
  // Posts in this project waiting on your review, on the Review tab.
  const waiting = useWaitingOnMeCount(activeTeamId, user?.id, projectId);
  const all = projectId === 'all';
  // Your tabs here: your order, any section as a tab; the first opens first.
  const { tabs, ids, sections, move, toggle, reset, isDefault } = useProjectTabs(projectId);
  const pick = useMenu();
  const [tabMenu, setTabMenu] = useState(null); // { value, point }
  // Sections in the menu: drag a row and the others slide aside.
  const secSort = useSortable({
    ids: sections.map(s => s.key),
    axis: 'y',
    onMove: (from, to, after) => moveSection(user?.id, projectId, sections, from, to, after),
  });
  const at = tabMenu ? ids.indexOf(tabMenu.value) : -1;
  const label = (t) => (t.section ? <><span className="ph-tab-dot" style={{ '--c': t.color }} aria-hidden="true" />{t.label}</> : t.label);
  const name = all ? 'All projects' : project?.name || '';
  const menu = (e) => {
    if (!project) return;
    const r = e.currentTarget.getBoundingClientRect();
    projectMenu({
      preventDefault: () => {}, stopPropagation: () => {}, shiftKey: false,
      clientX: r.left, clientY: r.bottom + 4,
    }, project, { navigate, teamId: activeTeamId });
  };

  return (
    <header className="ph anim-rise">
      <div className="ph-top">
        {project?.image_url ? (
          <img className="ph-tile ph-tile-img" src={project.image_url} alt="" aria-hidden="true" />
        ) : (
          <span className="ph-tile" style={{ '--proj': all ? 'var(--text-3)' : (project?.color || 'var(--surface-3)') }} aria-hidden="true">
            <ProjectGlyph icon={all ? 'grid' : (project?.icon || 'list')} size={18} stroke={2.2} />
          </span>
        )}
        <h1 className="ph-name">{name || <span className="skel ph-skel" />}</h1>
        {project && (
          <>
            <button type="button" className="btn btn-ghost btn-icon btn-sm ph-more" onClick={menu} aria-label="Project menu" title="Project menu">
              <Icon name="chevronDown" size={15} />
            </button>
            <button type="button" className="btn btn-ghost btn-sm ph-edit hide-phone" onClick={() => openProjectDialog(project)}>
              <Icon name="edit" size={13} />Edit
            </button>
          </>
        )}
        <span className="ph-counts t-3 hide-phone">
          <span>{openCount} open</span><span className="db-dot">·</span><span>{doneCount} done</span>
        </span>
      </div>
      <div className="ph-tabrow">
        <Tabs
          className="ph-tabs"
          value={view}
          onChange={(v) => navigate(projectPath(projectId, v))}
          onMove={move}
          onItemMenu={(value, e) => setTabMenu({ value, point: { x: e.clientX, y: e.clientY } })}
          items={tabs.map(t => ({ value: t.value, label: label(t), count: t.value === 'review' && waiting ? waiting : null }))}
        />
        <button
          ref={pick.anchorRef} type="button" className="btn btn-ghost btn-icon btn-sm ph-tabs-edit"
          onClick={pick.toggle} aria-label="Customize tabs" title="Customize tabs (drag tabs to reorder)"
        >
          <Icon name="edit" size={15} />
        </button>
      </div>
      <Menu {...pick.props} width={250}>
        <MenuLabel>Views</MenuLabel>
        {PROJECT_VIEWS.map(v => (
          <MenuItem key={v.value} icon={v.icon} checked={ids.includes(v.value)} keepOpen
            disabled={ids.length === 1 && ids[0] === v.value} onClick={() => toggle(v.value)}>
            {v.label}
          </MenuItem>
        ))}
        <MenuLabel>Sections as tabs</MenuLabel>
        {sections.map(s => {
          const id = SECTION_PREFIX + s.key;
          return (
            <div
              key={id}
              {...secSort.item(s.key)}
              {...secSort.handle(s.key)}
              className={`ph-sec-row ${secSort.ghost(s.key)}`}
              title="Drag to change the section order"
            >
              <MenuItem checked={ids.includes(id)} keepOpen
                disabled={ids.length === 1 && ids[0] === id} onClick={() => toggle(id)}>
                <span className="ph-menu-sec"><span className="ph-tab-dot" style={{ '--c': sectionColor(s) }} aria-hidden="true" />{s.label}</span>
              </MenuItem>
            </div>
          );
        })}
        <MenuSep />
        <div className="ph-menu-hint t-3">Drag tabs to reorder; the first is where this project opens. Drag sections here, or by their headers on the board, to change their order. Only you see these.</div>
        {!isDefault && <MenuItem icon="undo" onClick={reset}>Reset to default</MenuItem>}
      </Menu>
      <Menu anchorRef={pick.anchorRef} open={!!tabMenu} onClose={() => setTabMenu(null)} point={tabMenu?.point} width={210}>
        {at > 0 && <MenuItem icon="home" onClick={() => move(tabMenu.value, ids[0], false)}>Open this first</MenuItem>}
        {at > 0 && <MenuItem icon="chevronLeft" onClick={() => move(tabMenu.value, ids[at - 1], false)}>Move left</MenuItem>}
        {at >= 0 && at < ids.length - 1 && <MenuItem icon="chevronRight" onClick={() => move(tabMenu.value, ids[at + 1], true)}>Move right</MenuItem>}
        <MenuItem icon="x" disabled={ids.length < 2} onClick={() => toggle(tabMenu.value)}>Hide tab</MenuItem>
      </Menu>
    </header>
  );
}
