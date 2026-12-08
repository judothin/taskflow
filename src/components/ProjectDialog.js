import React, { useEffect, useRef, useState } from 'react';
import { useTeam } from '../context/TeamContext';
import { OPEN_PROJECT_DIALOG, openContextMenu, copyText } from '../lib/events';
import {
  PROJECT_COLORS, PROJECT_ICONS, uploadProjectImage, createProject, updateProject, deleteProject, setCurrentProject, projectPath,
} from '../lib/projects';
import { Dialog, ConfirmDialog, Icon, toast } from '../ui';
import { ProjectSwatch } from './ProjectSelect';

const openDialog = (detail) => window.dispatchEvent(new CustomEvent(OPEN_PROJECT_DIALOG, { detail }));

/** Right-click menu for a project (sidebar, tabs). */
export function projectMenu(e, project, { navigate, extra = [] }) {
  openContextMenu(e, {
    title: project.name,
    items: [
      { icon: 'arrowRight', label: 'Open', onClick: () => navigate(projectPath(project.id)) },
      { icon: 'edit', label: 'Edit name, colour or icon', onClick: () => openDialog(project) },
      { icon: 'link', label: 'Copy link', onClick: () => copyText(`${window.location.origin}/projects/${project.id}/list`, 'Link copied') },
      ...extra,
      '-',
      { icon: 'trash', label: 'Delete project', danger: true, onClick: () => openDialog({ ...project, _delete: true }) },
    ],
  });
}

/** Mounted once in the shell; opened with openProjectDialog() from lib/events. */
export default function ProjectDialogHost() {
  const { activeTeamId } = useTeam();
  const [open, setOpen] = useState(null); // { project, del }
  const [name, setName] = useState('');
  const [color, setColor] = useState(PROJECT_COLORS[0]);
  const [icon, setIcon] = useState(null);
  const [image, setImage] = useState(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const on = (e) => {
      const p = e.detail;
      setOpen({ project: p && p.id ? p : null, del: !!p?._delete });
      setName(p?.name || '');
      setColor(p?.color || PROJECT_COLORS[Math.floor(Math.random() * PROJECT_COLORS.length)]);
      setIcon(p?.icon || null);
      setImage(p?.image_url || null);
      setError('');
    };
    window.addEventListener(OPEN_PROJECT_DIALOG, on);
    return () => window.removeEventListener(OPEN_PROJECT_DIALOG, on);
  }, []);

  if (!open) return null;
  const close = () => { if (!busy && !uploading) setOpen(null); };
  const editing = open.project;

  if (open.del) {
    return (
      <ConfirmDialog
        title={`Delete ${editing.name}?`}
        text="Its tasks aren’t deleted. They stay in TaskFlow without a project, under All projects."
        confirmLabel="Delete project"
        danger
        busy={busy}
        onClose={close}
        onConfirm={async () => {
          setBusy(true);
          const { error: err } = await deleteProject(editing.id);
          setBusy(false);
          if (err) { toast(err.message, { icon: 'alert' }); return; }
          toast('Project deleted');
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
    setBusy(false);
    if (res.error) {
      setError(/relation|does not exist|schema cache/i.test(res.error.message)
        ? 'Projects aren’t set up in the database yet (run supabase-projects-migration.sql).'
        : res.error.message);
      return;
    }
    if (!editing && res.project) setCurrentProject(activeTeamId, res.project.id);
    toast(editing ? 'Project updated' : `${n} created`);
    setOpen(null);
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
        {error && <p className="notice notice-error"><Icon name="alert" size={15} />{error}</p>}
      </form>
    </Dialog>
  );
}
