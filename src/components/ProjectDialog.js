import React, { useEffect, useRef, useState } from 'react';
import { useTeam } from '../context/TeamContext';
import { useAuth } from '../context/AuthContext';
import { useOrgTeams, setProjectTeams } from '../lib/orgTeams';
import { OPEN_PROJECT_DIALOG, openContextMenu, copyText, openSections, openAsanaImport, tasksChanged } from '../lib/events';
import {
  PROJECT_COLORS, PROJECT_ICONS, uploadProjectImage, createProject, updateProject, deleteProject, projectContents, setCurrentProject, projectPath,
} from '../lib/projects';
import { Dialog, ConfirmDialog, Icon, toast } from '../ui';
import { ProjectSwatch, ProjectGlyph, isCustomIcon } from './ProjectSelect';

/**
 * Which teams see the project: Everyone, or the teams picked. `value` is
 * null until you change something (then the saved choice is shown).
 * Its own component so the teams load only while the dialog is open.
 */
function TeamsField({ orgId, projectId, value, onChange, disabled }) {
  const { teams, projectTeams, loading, missing } = useOrgTeams(orgId);
  if (missing || (!loading && !teams.length)) return null;
  const on = value ?? (projectId ? projectTeams.get(projectId) || [] : []);
  const toggle = (id) => onChange(on.includes(id) ? on.filter(x => x !== id) : [...on, id]);
  return (
    <div className="field">
      <span className="field-label">Who can see it</span>
      <div className="pd-teams" role="group" aria-label="Teams that can see this project">
        <button
          type="button" className={`chip-toggle ${!on.length ? 'is-on' : ''}`} aria-pressed={!on.length}
          onClick={() => onChange([])} disabled={disabled}
        >
          <Icon name="globe" size={13} />Everyone
        </button>
        {teams.map(t => (
          <button
            key={t.id} type="button" className={`chip-toggle pd-team ${on.includes(t.id) ? 'is-on' : ''}`} aria-pressed={on.includes(t.id)}
            style={{ '--c': t.color }} onClick={() => toggle(t.id)} disabled={disabled}
          >
            <span className="pd-team-dot" />{t.name}
          </button>
        ))}
        {loading && !teams.length && <span className="spinner" />}
      </div>
      <span className="t-4 pd-teams-note">
        {on.length
          ? 'Only people on these teams see it and its tasks. You, owners and admins always do.'
          : 'The whole organization sees it.'}
      </span>
    </div>
  );
}

const openDialog = (detail) => window.dispatchEvent(new CustomEvent(OPEN_PROJECT_DIALOG, { detail }));

/** Right-click menu for a project (sidebar, tabs). */
export function projectMenu(e, project, { navigate, extra = [] }) {
  openContextMenu(e, {
    title: project.name,
    items: [
      { icon: 'arrowRight', label: 'Open', onClick: () => navigate(projectPath(project.id)) },
      { icon: 'edit', label: 'Edit name, colour or icon', onClick: () => openDialog(project) },
      { icon: 'grid', label: 'Edit sections', onClick: () => openSections(project.id) },
      { icon: 'upload', label: 'Import from Asana', onClick: () => openAsanaImport({ projectId: project.id }) },
      { icon: 'link', label: 'Copy link', onClick: () => copyText(`${window.location.origin}/projects/${project.id}/list`, 'Link copied') },
      ...extra,
      '-',
      { icon: 'trash', label: 'Delete project', danger: true, onClick: () => openDialog({ ...project, _delete: true }) },
    ],
  });
}

/** Mounted once in the shell; opened with openProjectDialog() from lib/events. */
export default function ProjectDialogHost() {
  const { activeTeamId, isAdmin } = useTeam();
  const { user } = useAuth();
  const [open, setOpen] = useState(null); // { project, del }
  const [teamIds, setTeamIds] = useState(null); // null = unchanged
  const [name, setName] = useState('');
  const [color, setColor] = useState(PROJECT_COLORS[0]);
  const [icon, setIcon] = useState(null);
  const [customIcon, setCustomIcon] = useState(null); // an uploaded SVG, kept while you try others
  const [iconBusy, setIconBusy] = useState(false);
  const svgRef = useRef(null);
  const [image, setImage] = useState(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [contents, setContents] = useState(null); // what deleting would remove

  useEffect(() => {
    const on = (e) => {
      const p = e.detail;
      setOpen({ project: p && p.id ? p : null, del: !!p?._delete });
      setName(p?.name || '');
      setColor(p?.color || PROJECT_COLORS[Math.floor(Math.random() * PROJECT_COLORS.length)]);
      setIcon(p?.icon || null);
      setCustomIcon(isCustomIcon(p?.icon) ? p.icon : null);
      setImage(p?.image_url || null);
      setTeamIds(null);
      setError('');
    };
    window.addEventListener(OPEN_PROJECT_DIALOG, on);
    return () => window.removeEventListener(OPEN_PROJECT_DIALOG, on);
  }, []);

  // Count what a delete takes with it, for the confirmation.
  const delProject = open?.del ? open.project : null;
  useEffect(() => {
    if (!delProject) return undefined;
    let live = true;
    setContents(null);
    projectContents(delProject).then(c => { if (live) setContents(c); }).catch(() => { if (live) setContents({ failed: true }); });
    return () => { live = false; };
  }, [delProject]);

  if (!open) return null;
  const close = () => { if (!busy && !uploading) setOpen(null); };
  const editing = open.project;

  if (open.del) {
    return (
      <ConfirmDialog
        title={`Delete ${editing.name}?`}
        text={!contents ? 'Checking what’s in it…'
          : contents.failed ? 'Deletes the project with all its tasks, their comments and files. This can’t be undone.'
            : `Deletes ${contents.tasks} task${contents.tasks === 1 ? '' : 's'}${contents.posts ? `, ${contents.posts} review post${contents.posts === 1 ? '' : 's'}` : ''} and every comment on them, and removes ${contents.files} uploaded file${contents.files === 1 ? '' : 's'} from storage (any still used elsewhere are kept). This can’t be undone.`}
        confirmLabel="Delete project"
        danger
        busy={busy}
        onClose={close}
        onConfirm={async () => {
          setBusy(true);
          const { error: err, files } = await deleteProject(editing.id);
          setBusy(false);
          if (err) { toast(err.message, { icon: 'alert' }); return; }
          tasksChanged();
          toast(files ? `Project deleted · ${files} file${files === 1 ? '' : 's'} removed` : 'Project deleted');
          setOpen(null);
        }}
      />
    );
  }

  const save = async () => {
    const n = name.trim();
    if (!n) { setError('Give it a name.'); return; }
    setBusy(true);
    const res = editing
      ? await updateProject(editing.id, { name: n, color, icon, image_url: image })
      : await createProject({ teamId: activeTeamId, name: n, color, icon, image_url: image });
    if (res.error) {
      setBusy(false);
      setError(/relation|does not exist|schema cache/i.test(res.error.message)
        ? 'Projects aren’t set up in the database yet (run supabase-projects-migration.sql).'
        : res.error.message);
      return;
    }
    const projectId = editing ? editing.id : res.project?.id;
    let teamsFailed = null;
    if (projectId && teamIds !== null) {
      try { await setProjectTeams(projectId, teamIds); } catch (err) { teamsFailed = err.message; }
    }
    setBusy(false);
    if (!editing && res.project) setCurrentProject(activeTeamId, res.project.id);
    if (teamsFailed) {
      toast(`${editing ? 'Saved' : `${n} created`}, but who can see it wasn’t saved (${
        /row-level security|policy/i.test(teamsFailed) ? 'run supabase-project-team-access-migration.sql' : teamsFailed
      })`, { icon: 'alert' });
    } else {
      toast(editing ? 'Project updated' : `${n} created`);
    }
    setOpen(null);
  };

  // Your own icon: an SVG, drawn in white on the project colour like the built-in ones.
  const pickSvg = async (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.svg') && file.type !== 'image/svg+xml') { setError('Icons must be SVG files.'); return; }
    if (file.size > 200 * 1024) { setError('SVG icons up to 200 KB.'); return; }
    const text = await file.text();
    if (!/<svg[\s>]/i.test(text)) { setError('That file isn’t a valid SVG.'); return; }
    setIconBusy(true); setError('');
    try {
      const svg = file.type === 'image/svg+xml' ? file : new File([text], file.name, { type: 'image/svg+xml' });
      const url = await uploadProjectImage(activeTeamId, svg);
      setCustomIcon(url); setIcon(url);
    } catch (err) { setError(err.message); }
    setIconBusy(false);
  };

  const pickImage = async (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { setError('That isn’t an image.'); return; }
    if (file.size > 5 * 1024 * 1024) { setError('Images up to 5 MB.'); return; }
    setUploading(true); setError('');
    try { setImage(await uploadProjectImage(activeTeamId, file)); }
    catch (err) { setError(err.message); }
    setUploading(false);
  };

  return (
    <Dialog
      title={editing ? 'Edit project' : 'New project'}
      onClose={close}
      footer={(
        <>
          {!editing && (
            <button
              type="button" className="btn btn-ghost pd-import" disabled={busy || uploading}
              onClick={() => { setOpen(null); openAsanaImport({ newProject: { name: name.trim(), color, icon, image_url: image } }); }}
            >
              <Icon name="upload" size={14} />Import from Asana
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy || uploading}>
            {busy ? <span className="spinner" /> : editing ? 'Save' : 'Create project'}
          </button>
        </>
      )}
    >
      <form className="pd-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label className="field">
          <span className="field-label">Name</span>
          <span className="pd-name">
            <ProjectSwatch color={color} icon={icon} image={image} size={14} />
            <input
              className="input"
              value={name}
              maxLength={80}
              autoFocus
              placeholder="e.g. Web, Marketing, Brand refresh"
              onChange={(e) => { setName(e.target.value); setError(''); }}
            />
          </span>
        </label>
        <div className="field">
          <span className="field-label">Colour</span>
          <div className="pd-colors" role="radiogroup" aria-label="Colour">
            {PROJECT_COLORS.map(c => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={c === color}
                className={`pd-color ${c === color ? 'is-on' : ''}`}
                style={{ '--proj': c }}
                onClick={() => setColor(c)}
                aria-label={c}
              >
                {c === color && <Icon name="check" size={13} stroke={3} />}
              </button>
            ))}
            <label
              className={`pd-color is-custom ${PROJECT_COLORS.includes(color) ? '' : 'is-on'}`}
              style={PROJECT_COLORS.includes(color) ? undefined : { '--proj': color }}
              title="Pick any colour"
            >
              <Icon name={PROJECT_COLORS.includes(color) ? 'plus' : 'check'} size={13} stroke={3} />
              <input type="color" value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#4f7cff'} onChange={(e) => setColor(e.target.value)} aria-label="Custom colour" />
            </label>
          </div>
        </div>
        <div className="field">
          <span className="field-label">Icon</span>
          <div className="pd-icons" role="radiogroup" aria-label="Icon" style={{ '--proj': color }}>
            <button type="button" role="radio" aria-checked={!icon} className={`pd-icon is-none ${!icon ? 'is-on' : ''}`} onClick={() => setIcon(null)} title="No icon" aria-label="No icon">
              <span className="pd-icon-plain" />
            </button>
            {PROJECT_ICONS.map(name => (
              <button key={name} type="button" role="radio" aria-checked={icon === name} className={`pd-icon ${icon === name ? 'is-on' : ''}`} onClick={() => setIcon(name)} title={name} aria-label={name}>
                <Icon name={name} size={15} stroke={2.2} />
              </button>
            ))}
            {customIcon && (
              <button type="button" role="radio" aria-checked={icon === customIcon} className={`pd-icon ${icon === customIcon ? 'is-on' : ''}`} onClick={() => setIcon(customIcon)} title="Your icon" aria-label="Your icon">
                <ProjectGlyph icon={customIcon} size={15} />
              </button>
            )}
            <button type="button" className="pd-icon is-upload" onClick={() => svgRef.current?.click()} disabled={iconBusy} title="Upload your own SVG icon" aria-label="Upload your own SVG icon">
              {iconBusy ? <span className="spinner" /> : <Icon name="upload" size={14} stroke={2.2} />}
            </button>
            <input ref={svgRef} type="file" accept=".svg,image/svg+xml" hidden onChange={(e) => { pickSvg(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
        </div>
        <div className="field">
          <span className="field-label">Image <span className="t-4">optional, shown instead of the icon</span></span>
          <div className="pd-image">
            {image
              ? <img className="pd-image-prev" src={image} alt="" />
              : <span className="pd-image-prev is-empty"><Icon name="image" size={18} /></span>}
            <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? <span className="spinner" /> : <Icon name="upload" size={13} />}{image ? 'Replace' : 'Upload image'}
            </button>
            {image && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setImage(null)} disabled={uploading}>Remove</button>}
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { pickImage(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
        </div>
        {(!editing || isAdmin || editing.created_by === user?.id) && (
          <TeamsField orgId={activeTeamId} projectId={editing?.id} value={teamIds} onChange={setTeamIds} disabled={busy} />
        )}
        {error && <p className="notice notice-error"><Icon name="alert" size={15} />{error}</p>}
      </form>
    </Dialog>
  );
}
