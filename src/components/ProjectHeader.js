import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useTeam } from '../context/TeamContext';
import { useAuth } from '../context/AuthContext';
import { useWaitingOnMeCount } from '../lib/reviews';
import { openProjectDialog } from '../lib/events';
import { Icon, Tabs } from '../ui';
import { projectMenu } from './ProjectDialog';
import { PROJECT_VIEWS, projectPath } from '../lib/projects';

export { PROJECT_VIEWS, rememberProjectView, projectPath } from '../lib/projects';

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
            <Icon name={all ? 'grid' : (project?.icon || 'list')} size={18} stroke={2.2} />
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
      <Tabs
        className="ph-tabs"
        value={view}
        onChange={(v) => navigate(projectPath(projectId, v))}
        items={PROJECT_VIEWS.map(v => ({ value: v.value, label: v.label, count: v.value === 'review' && waiting ? waiting : null }))}
      />
    </header>
  );
}
