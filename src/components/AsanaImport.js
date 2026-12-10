import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { supabase } from '../lib/supabase';
import { OPEN_ASANA_IMPORT, tasksChanged } from '../lib/events';
import { useProjects, PROJECT_COLORS, setCurrentProject } from '../lib/projects';
import { fetchTeamMembers, cachedTeamMembers } from '../lib/teams';
import { canEditSections, COMPLETED, REVIEW, sectionColor } from '../lib/sections';
import { planAsanaImport, planFromItems, runAsanaImport, mergeAsanaExtras } from '../lib/asanaImport';
import { asanaMe, asanaProjects, readAsanaProject } from '../lib/asanaApi';
import { Dialog, Dropzone, Segmented, toast, fullName } from '../ui';
import './AsanaImport.css';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Bring a project over from Asana: straight from Asana with a personal
 * access token (everything, comments and files too), or from its CSV export
 * (no comments or files). Mounted once in the shell; opened with
 * openAsanaImport() (new project), openAsanaImport({ projectId }) (fill an
 * empty project, or add the comments and files to one already imported).
 */
export default function AsanaImportHost() {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const { activeTeamId, isAdmin } = useTeam();
  const { projects } = useProjects();
  const [open, setOpen] = useState(null); // { projectId, newProject }
  const [members, setMembers] = useState([]);
  const [source, setSource] = useState('api'); // 'api' | 'csv'
  const [plan, setPlan] = useState(null);
  const [name, setName] = useState('');
  const [people, setPeople] = useState({}); // asana key → member id | ''
  const [existing, setExisting] = useState(null); // tasks already in the target project
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null); // { text }
  // Asana connection (the token stays in memory, never saved).
  const [token, setToken] = useState('');
  const [me, setMe] = useState(null);
  const [workspace, setWorkspace] = useState('');
  const [asanaList, setAsanaList] = useState([]);
  const [pick, setPick] = useState('');
  const [reading, setReading] = useState('');

  const target = open?.projectId ? projects.find(p => p.id === open.projectId) : null;
  // A project that already has tasks only takes Asana's comments and files.
  const merge = !!target && existing > 0;

  useEffect(() => {
    const on = (e) => {
      setOpen({ projectId: e.detail?.projectId || null, newProject: e.detail?.newProject || null });
      setPlan(null); setError(''); setBusy(null); setPeople({}); setExisting(e.detail?.projectId ? null : 0);
      setSource('api'); setToken(''); setMe(null); setWorkspace(''); setAsanaList([]); setPick(''); setReading('');
    };
    window.addEventListener(OPEN_ASANA_IMPORT, on);
    return () => window.removeEventListener(OPEN_ASANA_IMPORT, on);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setMembers(cachedTeamMembers(activeTeamId) || []);
    fetchTeamMembers(activeTeamId).then(m => { if (live && m?.length) setMembers(m); });
    if (open.projectId) {
      supabase.from('tasks').select('id', { count: 'exact', head: true }).eq('project_id', open.projectId)
        .then(({ count }) => { if (live) setExisting(count || 0); });
    }
    return () => { live = false; };
  }, [open, activeTeamId]);

  // The projects in the chosen Asana workspace (the one named like ours first picked).
  const wantName = (target?.name || open?.newProject?.name || '').trim().toLowerCase();
  useEffect(() => {
    if (!me || !workspace) return undefined;
    let live = true;
    setAsanaList([]); setPick('');
    asanaProjects(token, workspace).then(list => {
      if (!live) return;
      setAsanaList(list);
      setPick((wantName && list.find(p => p.name.trim().toLowerCase() === wantName)?.gid) || '');
    }).catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [me, workspace, token, wantName]);

  if (!open) return null;
  const close = () => { if (!busy && !reading) setOpen(null); };

  const usePlan = (p) => {
    setPlan(p);
    setName(open.newProject?.name || p.projectName);
    setPeople(Object.fromEntries(p.people.map(x => [x.key, x.member?.id || ''])));
    setError('');
  };

  const readCsv = async (files) => {
    const f = files[0];
    if (!f) return;
    if (!/\.csv$/i.test(f.name) && f.type !== 'text/csv') { setError('Choose the .csv file Asana exported.'); return; }
    try { usePlan(planAsanaImport(await f.text(), members)); } catch (e) { setError(e.message); }
  };

  const connect = async () => {
    if (!token.trim()) { setError('Paste your Asana token first.'); return; }
    setError(''); setReading('Connecting to Asana…');
    try {
      const who = await asanaMe(token.trim());
      setToken(token.trim());
      setMe(who);
      setWorkspace(who.workspaces?.[0]?.gid || '');
    } catch (e) { setError(e.message); }
    setReading('');
  };

  const readProject = async () => {
    if (!pick) { setError('Pick the Asana project.'); return; }
    setError(''); setReading('Reading the project…');
    try {
      const { items, projectName, sectionOrder } = await readAsanaProject(token, pick, setReading);
      usePlan(planFromItems(items, members, { projectName, sectionOrder }));
    } catch (e) { setError(e.message); }
    setReading('');
  };

  const blocked = target && existing === null ? 'Checking the project…'
    : target && !merge && !canEditSections(target, user?.id, isAdmin)
      ? 'Only the person who made this project, or your organization’s owners and admins, can import into it.'
      : merge && source === 'csv' ? 'This project already has tasks. Asana’s CSV has nothing more to add; connect to Asana to bring in comments and files.'
        : null;

  const go = async () => {
    if (!plan || blocked) return;
    if (!target && !name.trim()) { setError('Give the project a name.'); return; }
    setError('');
    try {
      if (merge) {
        setBusy({ text: 'Adding comments and files…' });
        const r = await mergeAsanaExtras(plan, {
          teamId: activeTeamId, projectId: target.id,
          onProgress: (d, t) => setBusy({ text: `Adding comments and files ${d}/${t}` }),
        });
        toast(`Added ${plural(r.comments, 'comment')} and ${plural(r.files + r.linked, 'file')} to ${plural(r.matched - r.skipped, 'task')}`, { icon: 'done' });
        if (r.skipped || r.unmatched) {
          toast(`${r.skipped ? `${r.skipped} already had them. ` : ''}${r.unmatched ? `${r.unmatched} Asana task${r.unmatched === 1 ? '' : 's'} had no task here with the same name.` : ''}`.trim(), { icon: 'info' });
        }
        setBusy(null); setOpen(null);
        return;
      }
      setBusy({ text: `Importing 0/${plan.tasks.length}` });
      let stage = 'tasks';
      const r = await runAsanaImport(plan, {
        teamId: activeTeamId,
        user,
        profileName: fullName(profile),
        projectId: target?.id,
        newProject: {
          name: name.trim(),
          color: open.newProject?.color || PROJECT_COLORS[Math.floor(Math.random() * PROJECT_COLORS.length)],
          icon: open.newProject?.icon || null,
          image_url: open.newProject?.image_url || null,
        },
        people,
        onStage: (s) => { stage = s; },
        onProgress: (d, t) => setBusy({ text: stage === 'tasks' ? `Importing ${d}/${t}` : `Comments and files ${d}/${t}` }),
      });
      setCurrentProject(activeTeamId, r.project.id);
      tasksChanged();
      toast(`Imported ${plural(r.imported, 'task')}${r.comments || r.files || r.linked ? `, ${plural(r.comments, 'comment')} and ${plural(r.files + r.linked, 'file')}` : ''} from Asana`, { icon: 'done' });
      setBusy(null); setOpen(null);
      navigate(`/projects/${r.project.id}/list`);
    } catch (e) {
      setBusy(null);
      setError(e.message);
    }
  };

  const c = plan?.counts;
  const extras = c && (c.comments || c.files);
  const action = merge
    ? (c ? `Add ${plural(c.comments, 'comment')} and ${plural(c.files, 'file')}` : 'Add comments and files')
    : `Import${c ? ` ${plural(c.tasks, 'task')}` : ''}`;

  return (
    <Dialog
      title={merge ? `Asana comments and files for ${target.name}` : target ? `Import into ${target.name}` : 'Import from Asana'}
      size="lg"
      onClose={close}
      footer={(
        <>
          {plan && !busy && <button type="button" className="btn btn-ghost ai-back" onClick={() => setPlan(null)}>Back</button>}
          <button type="button" className="btn btn-ghost" onClick={close} disabled={!!busy || !!reading}>Cancel</button>
          {plan ? (
            <button type="button" className="btn btn-primary" onClick={go} disabled={!!busy || !!blocked}>
              {busy ? <><span className="spinner" />{busy.text}</> : action}
            </button>
          ) : source === 'api' && (
            !me ? (
              <button type="button" className="btn btn-primary" onClick={connect} disabled={!!reading || !token.trim()}>
                {reading ? <><span className="spinner" />{reading}</> : 'Connect'}
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={readProject} disabled={!!reading || !pick}>
                {reading ? <><span className="spinner" />{reading}</> : 'Continue'}
              </button>
            )
          )}
        </>
      )}
    >
      {!plan ? (
        <div className="ai-pick">
          {!merge && (
            <Segmented
              value={source}
              onChange={(v) => { setSource(v); setError(''); }}
              options={[{ value: 'api', label: 'From Asana (everything)' }, { value: 'csv', label: 'From a CSV file' }]}
            />
          )}
          {source === 'api' || merge ? (
            <>
              <p className="dialog-text">
                {merge
                  ? <>Adds each Asana task’s comments and files to the task here with the same name. Tasks that already have them are skipped.</>
                  : <>Brings over sections, tasks, subtasks, notes, owners, dates, priorities, <b>comments and files</b>{target ? ', replacing this project’s sections.' : ' into a new project.'}</>}
              </p>
              {!me ? (
                <label className="field">
                  <span className="field-label">Asana personal access token</span>
                  <input
                    className="input" type="password" autoComplete="off" spellCheck={false} value={token}
                    onChange={e => setToken(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') connect(); }}
                    placeholder="Paste it here"
                  />
                  <span className="ai-note">
                    Make one in Asana’s developer console: <a href="https://app.asana.com/0/my-apps" target="_blank" rel="noreferrer">app.asana.com/0/my-apps</a> → <b>Personal access tokens → Create new token</b>.
                    It’s only used for this import, never saved. You can delete it in Asana afterwards.
                  </span>
                </label>
              ) : (
                <>
                  <p className="ai-note">Connected as <b>{me.name}</b>.</p>
                  {(me.workspaces || []).length > 1 && (
                    <label className="field">
                      <span className="field-label">Workspace</span>
                      <select className="input" value={workspace} onChange={e => setWorkspace(e.target.value)}>
                        {me.workspaces.map(w => <option key={w.gid} value={w.gid}>{w.name}</option>)}
                      </select>
                    </label>
                  )}
                  <label className="field">
                    <span className="field-label">Asana project</span>
                    <select className="input" value={pick} onChange={e => setPick(e.target.value)} disabled={!asanaList.length}>
                      <option value="">{asanaList.length ? 'Choose a project…' : 'Loading projects…'}</option>
                      {asanaList.map(p => <option key={p.gid} value={p.gid}>{p.name}</option>)}
                    </select>
                  </label>
                </>
              )}
            </>
          ) : (
            <>
              <p className="dialog-text">
                In Asana, open the project, click the arrow next to its name, then <b>Export/Print → CSV</b>.
                Sections, tasks, subtasks, notes, owners, dates and priorities come across; Asana leaves comments and files out of the CSV.
              </p>
              <Dropzone onFiles={readCsv} accept=".csv,text/csv" multiple={false} title="Choose the Asana CSV or drop it here" />
            </>
          )}
        </div>
      ) : (
        <div className="ai-plan">
          {!target && (
            <label className="field">
              <span className="field-label">Project name</span>
              <input className="input" value={name} maxLength={80} onChange={e => setName(e.target.value)} />
            </label>
          )}

          <div className="ai-summary">
            <b>{c.tasks}</b> task{c.tasks === 1 ? '' : 's'}
            <span className="t-3"> · {c.open} open · {c.completed} completed · {plural(c.subtasks, 'subtask')}{extras ? ` · ${plural(c.comments, 'comment')} · ${plural(c.files, 'file')}` : ''}</span>
          </div>

          {!merge && (
            <div className="ai-block">
              <div className="eyebrow">Sections{target ? ' (replacing the current ones)' : ''}</div>
              <ul className="ai-secs">
                {plan.sections.map(s => (
                  <li key={s.key}><span className="ai-dot" style={{ '--c': sectionColor(s) }} />{s.label}<span className="t-3 mono">{c.bySection[s.key]}</span></li>
                ))}
                <li className="t-3"><span className="ai-dot" style={{ '--c': sectionColor(REVIEW) }} />Review<span className="mono">{c.review}</span></li>
                <li className="t-3"><span className="ai-dot" style={{ '--c': sectionColor(COMPLETED) }} />Completed<span className="mono">{c.completed}</span></li>
              </ul>
              {plan.droppedSections.length > 0 && (
                <p className="ai-note">Projects hold up to {plan.sections.length} sections: tasks in {plan.droppedSections.join(', ')} go to {plan.sections[0].label}.</p>
              )}
            </div>
          )}

          {!merge && plan.people.length > 0 && (
            <div className="ai-block">
              <div className="eyebrow">People</div>
              <ul className="ai-people">
                {plan.people.map(p => (
                  <li key={p.key}>
                    <span className="ai-who">
                      <span className="truncate">{p.name}</span>
                      <span className="t-3 truncate">{p.email ? `${p.email} · ` : ''}{plural(p.count, 'task')}</span>
                    </span>
                    <select className="input ai-select" value={people[p.key] ?? ''} onChange={e => setPeople(x => ({ ...x, [p.key]: e.target.value }))}>
                      <option value="">Nobody (leave unassigned)</option>
                      {members.map(m => <option key={m.id} value={m.id}>{fullName(m)}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="ai-note">
            {extras
              ? <>Comments are posted under your name, each starting with who wrote it in Asana and when, in their original order. Files are copied in where Asana allows it, otherwise linked. </>
              : source === 'csv' ? <>Asana’s CSV export doesn’t include comments or files. </> : null}
            Nothing imported sends anyone a notification.
          </p>
        </div>
      )}
      {(error || blocked) && <p className="ai-error">{error || blocked}</p>}
    </Dialog>
  );
}
