import React, { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { uploadFile } from '../lib/files';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { awardTaskCreatedXp, awardTaskCompletedXp } from '../lib/xp';
import { asSubtasks, cleanSubtasks, makeSubtask } from '../lib/subtasks';
import { assigneesOf, fillSubtaskAssignees } from '../lib/assignees';
import { taskTitle, taskBodyHtml, isUrl } from '../lib/taskText';
import { tasksChanged, queueChanged, taskPatched, queuePatched, sendForReview } from '../lib/events';
import { deleteReview } from '../lib/reviews';
import useDraft from '../lib/useDraft';
import { myFocusRow, addToFocus, removeFromFocus, dropFromAllFocus, promoteNext } from '../lib/focus';
import { defaultProjectId } from '../lib/projects';
import { useProjectSections, withCompleted, sectionColor, statusInfo, REVIEW } from '../lib/sections';
import { openSections, openFields } from '../lib/events';
import { useProjectFields, cleanValue } from '../lib/customFields';
import { FieldInput } from './CustomFields';
import {
  Sheet, Segmented, StatusPicker, SheetLabel, CheckRow, Dropzone, Lightbox, Avatar, Icon,
  ConfirmDialog, Dialog, ROIS, COMPLEXITIES, STATUSES, STATUS_LABEL, longDate, shortDate, ago, fullName, toast,
} from '../ui';
import FeedbackEditor from './FeedbackEditor';
import TaskComments, { COMMENT_FILES } from './TaskComments';
import ReviewActions, { useTaskReview } from './ReviewActions';
import SubtaskEditor from './SubtaskEditor';
import { OwnerSelect } from './AssigneeSelect';
import ProjectSelect from './ProjectSelect';
import DatePicker from './DatePicker';
import './TaskSheet.css';
import { celebrate } from '../lib/celebrate';

const MAX_TOTAL_BYTES = 6 * 1024 * 1024;
const ALLOWED_EXT = ['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'txt', 'csv', 'zip'];
const ACCEPT = 'image/*,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv,.zip';
const isAllowed = (f) => (f.type || '').startsWith('image/') || ALLOWED_EXT.includes((f.name.split('.').pop() || '').toLowerCase());

function kindOf(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif'].includes(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  if (['doc', 'docx'].includes(ext)) return 'word';
  if (['ppt', 'pptx'].includes(ext)) return 'pptx';
  if (['xls', 'xlsx', 'csv'].includes(ext)) return 'excel';
  return 'file';
}
const KIND_LABEL = { pdf: 'PDF', word: 'DOC', pptx: 'PPT', excel: 'XLS', file: 'FILE' };
const fmtBytes = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`);
let pid = 0;
const nextId = () => `pf_${Date.now().toString(36)}_${pid++}`;
const fileNameFromUrl = (u) => { try { return decodeURIComponent(new URL(u).pathname.split('/').pop() || ''); } catch { return ''; } };
const plainToHtml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').split(/\r?\n/).join('<br>');
// A short stable id for a prefill, so each distinct "new task from X" keeps
// its own draft (and a blank new task keeps another).
function prefillKey(seed) {
  if (!seed) return 'blank';
  const { ts, ...rest } = seed;
  const str = JSON.stringify(rest);
  let h = 0;
  for (let i = 0; i < str.length; i += 1) h = (h * 31 + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
const stripHtml = (h) => (h || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();

async function fetchRemoteImage(url) {
  const res = await fetch(`/api/fetch-attachment?url=${encodeURIComponent(url)}`);
  if (!res.ok) throw new Error(`fetch failed (${res.status})`);
  const blob = await res.blob();
  if (!blob.type.startsWith('image/')) throw new Error('not an image');
  return new File([blob], fileNameFromUrl(url) || `attachment-${Date.now()}.png`, { type: blob.type });
}

// Saving tolerates a database that hasn't had the redesign migration yet:
// if `title` isn't a column, the title is folded into the description.
async function writeTask(isEdit, id, payload) {
  const run = (p) => (isEdit
    ? supabase.from('tasks').update(p).eq('id', id).select().single()
    : supabase.from('tasks').insert(p).select().single());
  let res = await run(payload);
  if (res.error && /title/.test(res.error.message || '') && /column|schema/i.test(res.error.message || '')) {
    const { title, ...rest } = payload;
    rest.feedback = title ? `<p><b>${plainToHtml(title)}</b></p>${rest.feedback || ''}` : rest.feedback;
    res = await run(rest);
  }
  return res;
}

/**
 * The task popout — creating a task and viewing/editing one are the same
 * sheet. Mounted app-wide by GlobalShortcuts; open it with openTask(id) or
 * openNewTask(prefill) from lib/events.
 */
export default function TaskSheet({ task, prefill, users = [], onClose, onSaved, isGuest = false }) {
  const { user, profile } = useAuth();
  const { activeTeamId } = useTeam();
  const isEdit = !!task;
  const seed = !isEdit ? prefill : null;
  const myName = profile ? `${profile.first_name || ''} ${profile.last_name || ''}`.trim() : '';
  const titleRef = useRef(null);
  // In review: the header has the review's buttons instead of Mark complete.
  const review = useTaskReview(isEdit && !isGuest ? task.id : null);
  const inReview = !!review && review.status !== 'live';

  // Typed text is kept as a draft until the task saves (see lib/useDraft).
  // An edit's draft is tied to the task's updated_at, so it's dropped if the
  // task changed somewhere else in the meantime.
  const [form, setForm, draft] = useDraft(
    isGuest ? null : (isEdit ? `task:${task.id}` : `task:new:${prefillKey(seed)}`),
    () => ({
    title: isEdit ? taskTitle(task) : (seed?.title || ''),
    page: task?.page || seed?.page || '',
    feedback: isEdit ? taskBodyHtml(task) : (seed?.feedback ? plainToHtml(seed.feedback) : ''),
    noticed_by: task?.noticed_by || seed?.noticed || myName,
    status: task?.status || seed?.status || 'open',
    roi: task?.roi || 'medium',
    complexity: task?.complexity || 'medium',
    assignee_ids: isEdit ? assigneesOf(task) : (seed?.assignee_ids || (seed?.assignee_id ? [seed.assignee_id] : (user?.id && !isGuest ? [user.id] : []))),
    project_id: task?.project_id || seed?.project_id || defaultProjectId(activeTeamId) || '',
    due_date: task?.due_date || seed?.due_date || '',
    due_start: task?.due_start || '',
    custom: task?.custom || {},
    // prefill.subtasks: plain strings (e.g. a review's needs-work checklist).
    subtasks: isEdit ? asSubtasks(task?.subtasks)
      : (Array.isArray(seed?.subtasks) ? seed.subtasks.filter(x => typeof x === 'string' && x.trim()).map(x => makeSubtask(x.trim())) : []),
    }),
    { version: isEdit ? (task.updated_at || null) : null },
  );
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  // The project's custom fields (lib/customFields), and one value changing.
  const fields = useProjectFields(form.project_id);
  const setField = (id, v) => setForm(f => {
    const next = { ...(f.custom || {}) };
    if (v === undefined) delete next[id]; else next[id] = v;
    return { ...f, custom: next };
  });

  // A new task can start with files that are already uploaded (e.g. a
  // review post's screenshots): prefill.uploaded = [{ url, name?, kind? }].
  const [existing, setExisting] = useState(() => (task?.attachments?.length
    ? task.attachments
    : task?.png_url ? [{ url: task.png_url, name: 'screenshot.png', kind: 'image' }]
      : Array.isArray(seed?.uploaded) ? seed.uploaded.slice(0, 10).map(a => ({
        url: a.url, name: a.name || fileNameFromUrl(a.url) || 'screenshot.png', kind: a.kind || kindOf(a.name || fileNameFromUrl(a.url) || 'x.png'),
      })) : []));
  const [pending, setPending] = useState([]);
  const [addToQueue, setAddToQueue] = useState(true);
  const [batch, setBatch] = useState(false);
  const [batchCount, setBatchCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [errKey, setErrKey] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [completeAsk, setCompleteAsk] = useState(false);
  const [completedBy, setCompletedBy] = useState(() => (myName ? [myName] : []));
  const [preview, setPreview] = useState(null);
  const [queueRow, setQueueRow] = useState(undefined); // existing task: its queue row, null if not queued
  const [dragOver, setDragOver] = useState(false);
  const [dock, setDock] = useState(null); // where the comment box is pinned
  const depth = useRef(0);

  const fail = (msg) => { setError(msg); setErrKey(k => k + 1); };

  // Autosize the title.
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return undefined;
    // Measured again next frame: a sheet that mounts before it's laid out
    // reads 0 and would hide the title.
    const fit = () => {
      el.style.height = 'auto';
      if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const raf = requestAnimationFrame(fit);
    return () => cancelAnimationFrame(raf);
  }, [form.title]);
  useEffect(() => { if (!isEdit) setTimeout(() => titleRef.current?.focus(), 80); }, [isEdit]);

  // Existing task: is it in the queue?
  useEffect(() => {
    if (!isEdit || isGuest) return;
    let live = true;
    myFocusRow(task.id, user?.id).then(row => { if (live) setQueueRow(row || null); });
    return () => { live = false; };
  }, [isEdit, isGuest, task?.id, user?.id]);

  // ── Attachments ──
  const addFiles = (list) => {
    const incoming = Array.from(list || []).filter(Boolean);
    if (!incoming.length) return;
    let bytes = pending.reduce((s, p) => s + (p.size || 0), 0);
    const accepted = [];
    let over = false; let bad = false;
    incoming.forEach(file => {
      if (!isAllowed(file)) { bad = true; return; }
      const dup = (arr) => arr.some(p => p.name === file.name && p.size === file.size);
      if (dup(pending) || dup(accepted)) return;
      if (bytes + file.size > MAX_TOTAL_BYTES) { over = true; return; }
      bytes += file.size;
      const kind = kindOf(file.name);
      accepted.push({ id: nextId(), file, kind, name: file.name, size: file.size, preview: kind === 'image' ? URL.createObjectURL(file) : null });
    });
    if (accepted.length) setPending(p => [...p, ...accepted]);
    if (over) fail('Attachments are capped at 6 MB in total — some files were skipped.');
    else if (bad && !accepted.length) fail('That file type isn’t supported.');
  };
  // Editing: the task's files live in its comments, so files dropped or
  // pasted anywhere on the sheet go into a new comment.
  const toComment = (files) => window.dispatchEvent(new CustomEvent(COMMENT_FILES, { detail: { taskId: task.id, files: [...files] } }));
  const onPaste = (e) => {
    if (e.defaultPrevented) return;
    if (isEdit && !isGuest) {
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) { e.preventDefault(); toComment(files); }
      return;
    }
    const imgs = Array.from(e.clipboardData?.items || []).filter(it => it.kind === 'file' && (it.type || '').startsWith('image/'));
    if (!imgs.length) return;
    e.preventDefault();
    addFiles(imgs.map(it => {
      const f = it.getAsFile();
      if (!f) return null;
      if (f.name && f.name !== 'image.png') return f;
      const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      return new File([f], `pasted-${Date.now()}.${ext}`, { type: f.type });
    }).filter(Boolean));
  };
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  const dnd = {
    onDragEnter: (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current += 1; setDragOver(true); },
    onDragOver: (e) => { if (hasFiles(e)) e.preventDefault(); },
    onDragLeave: () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragOver(false); },
    onDrop: (e) => {
      depth.current = 0; setDragOver(false);
      if (e.defaultPrevented || !e.dataTransfer?.files?.length) return;
      e.preventDefault();
      if (isEdit && !isGuest) toComment(e.dataTransfer.files);
      else addFiles(e.dataTransfer.files);
    },
  };
  const removePending = (id) => setPending(prev => {
    const t = prev.find(p => p.id === id);
    if (t?.preview) URL.revokeObjectURL(t.preview);
    return prev.filter(p => p.id !== id);
  });

  // Deep-link attachments (?attachments=url|url): fetch server-side, then attach.
  useEffect(() => {
    const urls = Array.isArray(seed?.attachments) ? seed.attachments.slice(0, 10) : [];
    if (!urls.length) return undefined;
    let alive = true;
    const holders = urls.map(url => ({ id: nextId(), file: null, kind: 'image', name: fileNameFromUrl(url) || 'image', size: 0, fetching: true }));
    setPending(p => [...p, ...holders]);
    urls.forEach((url, i) => {
      fetchRemoteImage(url).then(file => {
        if (!alive) return;
        setPending(prev => prev.map(p => (p.id === holders[i].id
          ? { ...p, file, name: file.name, size: file.size, fetching: false, preview: URL.createObjectURL(file) } : p)));
      }).catch(() => { if (alive) setPending(prev => prev.filter(p => p.id !== holders[i].id)); });
    });
    return () => { alive = false; };
  }, []);

  const uploadAll = async () => {
    const out = [...existing];
    for (const p of pending) {
      if (!p.file) continue;
      const ext = p.file.name.split('.').pop();
      const path = `tasks/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
      let url;
      try { url = await uploadFile(path, p.file); } catch (e) { throw new Error(`Couldn't upload "${p.file.name}": ${e.message}`); }
      out.push({ url, name: p.file.name, kind: p.kind });
    }
    return out;
  };

  // ── Save ──
  const becomingDone = form.status === 'completed' && (!task || task.status !== 'completed');

  const submit = async () => {
    if (saving) return;
    setError('');
    if (!form.title.trim() && !stripHtml(form.feedback)) { fail('Give the task a title.'); titleRef.current?.focus(); return; }
    if (becomingDone && !isGuest) { setCompleteAsk(true); return; }
    await save();
  };

  // The footer's "Mark complete": done in one click, credited to you (the
  // right-click menu's "Complete as" still credits several people).
  const markComplete = async () => {
    if (saving) return;
    setError('');
    if (!form.title.trim() && !stripHtml(form.feedback)) { fail('Give the task a title.'); titleRef.current?.focus(); return; }
    set('status', 'completed');
    // Completed while in review (something that isn't for the site): it
    // leaves Ready for review too. Its comments live on the task.
    const reviewId = inReview ? review.id : null;
    await save({ status: 'completed', completed_by: myName || 'Someone' });
    if (reviewId) deleteReview(reviewId).catch(() => {});
  };

  const save = async (overrides = {}) => {
    setSaving(true);
    try {
      const attachments = await uploadAll();
      const firstImage = attachments.find(a => a.kind === 'image');
      const now = new Date().toISOString();
      const payload = {
        title: form.title.trim() || null,
        page: form.page.trim(),
        feedback: form.feedback,
        noticed_by: form.noticed_by.trim(),
        status: form.status,
        roi: form.roi,
        complexity: form.complexity,
        assignee_ids: form.assignee_ids || [],
        assignee_id: form.assignee_ids?.[0] || null,
        ...(form.project_id ? { project_id: form.project_id } : {}),
        due_date: form.due_date || null,
        // Only sent when there is (or was) a range, so saving works before
        // the due-range migration has been run.
        ...(form.due_start || task?.due_start ? { due_start: (form.due_date && form.due_start) || null } : {}),
        // Subtasks nobody's on take the task's people.
        subtasks: fillSubtaskAssignees(cleanSubtasks(form.subtasks), form.assignee_ids),
        // Custom fields: only sent when there are (or were) any, so saving
        // works before the custom-fields migration has been run.
        ...(Object.keys(form.custom || {}).length || Object.keys(task?.custom || {}).length ? {
          custom: Object.fromEntries(Object.entries(form.custom || {})
            .map(([id, v]) => { const f = fields.find(x => x.id === id); return [id, f ? cleanValue(f, v) : v]; })
            .filter(([, v]) => v !== undefined)),
        } : {}),
        attachments,
        png_url: firstImage?.url || null,
        updated_at: now,
        ...overrides,
      };
      const done = payload.status === 'completed' && (!task || task.status !== 'completed');
      if (!isEdit) {
        payload.date_received = now;
        payload.team_id = activeTeamId;
        if (!isGuest) payload.created_by = user?.id;
      }
      if (done) { payload.date_completed = now; celebrate('task', task?.id); }

      // A status change moves it in the lists now, before the save lands.
      const moved = isEdit && payload.status !== task.status;
      if (moved) {
        taskPatched(task.id, { status: payload.status, ...(done ? { date_completed: now, completed_by: payload.completed_by || null } : {}) });
        if (done) queuePatched(task.id, null);
      }
      const { data: saved, error: err } = await writeTask(isEdit, task?.id, payload);
      if (err) {
        if (moved) { taskPatched(task.id, { status: task.status, date_completed: task.date_completed || null }); queueChanged(); }
        throw err;
      }
      // Lists move it now, not after the whole team's tasks reload.
      if (isEdit && saved) taskPatched(saved.id, saved);

      if (!isEdit && !isGuest) awardTaskCreatedXp(user?.id);
      if (done && !isGuest) awardTaskCompletedXp(user?.id, payload.complexity, { roi: payload.roi, status: task?.status });

      if (!isEdit && !isGuest && addToQueue && payload.status !== 'completed') {
        await addToFocus({ taskIds: [saved.id], teamId: activeTeamId, userId: user?.id });
      }
      if (done) {
        // Done: out of everyone's focus (another section leaves focus alone).
        // If it was your Now, your next Up next takes over.
        const mine = isGuest ? null : await myFocusRow(saved.id, user?.id);
        await dropFromAllFocus([saved.id]);
        if (mine?.now) await promoteNext({ teamId: activeTeamId, userId: user?.id, projectId: saved.project_id ?? null });
        queueChanged();
      }
      tasksChanged();

      if (!isEdit && batch) {
        setBatchCount(c => c + 1);
        toast('Task added — ready for the next one');
        draft.clear({ ...form, title: '', feedback: '', subtasks: [] });
        setExisting([]);
        setPending(prev => { prev.forEach(p => p.preview && URL.revokeObjectURL(p.preview)); return []; });
        setTimeout(() => titleRef.current?.focus(), 30);
      } else {
        draft.clear();
        toast(isEdit ? (done ? 'Task completed' : 'Changes saved') : 'Task created');
        onSaved?.(saved);
        onClose();
      }
    } catch (e) {
      fail(e.message || 'Couldn’t save the task.');
    } finally {
      setSaving(false);
    }
  };

  const doDelete = async () => {
    setSaving(true);
    const { error: err } = await supabase.from('tasks').delete().eq('id', task.id);
    setSaving(false);
    if (err) { setConfirmDelete(false); fail(err.message); return; }
    await dropFromAllFocus([task.id]);
    tasksChanged(); queueChanged();
    draft.clear();
    toast('Task deleted');
    onSaved?.(null);
    onClose();
  };

  const toggleQueue = async (on) => {
    if (on) {
      await addToFocus({ taskIds: [task.id], teamId: activeTeamId, userId: user?.id });
      setQueueRow(await myFocusRow(task.id, user?.id) || { id: 'x' });
      toast('Added to your Up next');
    } else {
      await removeFromFocus({ taskIds: [task.id], userId: user?.id });
      setQueueRow(null);
      toast('Removed from your focus');
    }
    queueChanged();
  };

  const close = () => { if (batchCount) onSaved?.(); onClose(); };

  const { sections, canEdit: canEditSections } = useProjectSections(isGuest ? null : form.project_id);
  // Same people who can change sections can change the project's fields.
  const canEditFields = canEditSections;
  const statusOptions = useMemo(() => (isGuest ? STATUSES
    : withCompleted(sections).map(s => ({ value: s.key, label: s.label, color: sectionColor(s) }))), [isGuest, sections]);

  // Who made the task. Older tasks and guest posts only have a name.
  const creator = isEdit ? users.find(u => u.id === task.created_by) : (isGuest ? null : users.find(u => u.id === user?.id));
  const creatorLabel = creator ? fullName(creator) : (isEdit ? task.noticed_by : myName) || '';

  const footNote = !isEdit
    ? (form.status === 'completed' ? 'Lands in Completed' : `Lands in ${statusOptions.find(o => o.value === form.status)?.label || statusOptions[0]?.label || 'Open'}${addToQueue ? ' and joins your queue' : ''}`)
      + (batchCount ? ` · ${batchCount} added` : '')
    : (task.updated_at ? `Edited ${ago(task.updated_at)}` : '');

  const attachmentsBlock = (
    <>
      {(existing.length > 0 || pending.length > 0) && (
        <div className="attach-grid ts-attach">
          {existing.map((a, i) => (
            <div key={`e${i}`} className="attach">
              {a.kind === 'image'
                ? <img src={a.url} alt={a.name} className="attach-thumb" onClick={() => setPreview(a.url)} />
                : <a href={a.url} target="_blank" rel="noreferrer" className="attach-file"><span className="file-badge">{KIND_LABEL[a.kind] || 'FILE'}</span></a>}
              <span className="attach-name">{a.name}</span>
              <button type="button" className="attach-x" onClick={() => setExisting(x => x.filter((_, j) => j !== i))} aria-label="Remove"><Icon name="x" size={11} /></button>
            </div>
          ))}
          {pending.map(p => (
            <div key={p.id} className="attach">
              {p.fetching
                ? <div className="attach-file"><span className="spinner spinner-sm" /></div>
                : p.kind === 'image'
                  ? <img src={p.preview} alt={p.name} className="attach-thumb" onClick={() => setPreview(p.preview)} />
                  : <div className="attach-file"><span className="file-badge">{KIND_LABEL[p.kind] || 'FILE'}</span>{fmtBytes(p.size)}</div>}
              <span className="attach-name">{p.fetching ? 'Fetching…' : p.name}</span>
              <button type="button" className="attach-x" onClick={() => removePending(p.id)} aria-label="Remove"><Icon name="x" size={11} /></button>
            </div>
          ))}
        </div>
      )}
      {!(isEdit && !isGuest) && <Dropzone
        onFiles={addFiles}
        accept={ACCEPT}
        row={isEdit}
        title={isEdit ? 'Upload or paste a screenshot' : 'Attach files or paste'}
        sub={isEdit ? 'PNG, JPG, WebP, PDF · 6 MB total' : 'Optional'}
      />}
    </>
  );

  // Waiting on a review (sent, or approved but not live): it's in Review.
  const waiting = inReview && (review.status === 'pending' || review.status === 'approved');
  const shownStatus = isEdit ? ((waiting || task.status === 'review') && task.status !== 'completed' ? REVIEW : statusInfo(task)) : null;

  const eyebrow = isEdit ? (
    <>
      <span>Task</span>
      <span className="dot dot-sec" style={{ '--c': shownStatus.color }} />
      <span>{shownStatus.label}</span>
      <span className="t-4 mono">#{String(task.id).slice(0, 8)}</span>
    </>
  ) : (
    <>
      <span>New task</span>
      <span className="t-4">·</span>
      <span className="t-4">{batchCount ? `Batch · ${batchCount} added` : 'Draft'}</span>
    </>
  );

  return (
    <>
      <Sheet
        eyebrow={eyebrow}
        headEnd={isEdit && !isGuest ? (
          task.status === 'completed' ? (
            <span className="ts-complete is-done"><Icon name="check" size={14} stroke={2.6} />Completed</span>
          ) : (
            // What's next for the review (send it, resubmit it, decide on it),
            // then Mark complete: also how a task that isn't for the site
            // leaves review.
            <span className="ra ts-head-acts">
              {inReview
                ? <ReviewActions post={review} compact />
                : (
                  <button type="button" className="ts-complete ts-review" onClick={() => sendForReview(task)} disabled={saving}>
                    <Icon name="eye" size={14} />Ready for review
                  </button>
                )}
              <button type="button" className="ts-complete" onClick={markComplete} disabled={saving}
                title={inReview ? 'Finishes it and takes it out of review' : undefined}>
                <Icon name="check" size={14} stroke={2.6} />Mark complete
              </button>
            </span>
          )
        ) : null}
        onClose={close}
        onSubmit={submit}
        onPaste={onPaste}
        {...dnd}
        className={dragOver ? 'ts-dragging' : ''}
        aside={(
          <>
            <div>
              <span className="ts-status-head">
                <SheetLabel>Status</SheetLabel>
                {!isGuest && form.project_id && (
                  <button type="button" className="ts-sec-edit" onClick={() => openSections(form.project_id)}>{canEditSections ? 'Edit sections' : 'Reorder'}</button>
                )}
              </span>
              <StatusPicker value={form.status} onChange={v => set('status', v)} options={statusOptions} />
            </div>
            <div>
              <SheetLabel>ROI</SheetLabel>
              <Segmented value={form.roi} onChange={v => set('roi', v)} options={ROIS} ariaLabel="ROI" />
            </div>
            <div>
              <SheetLabel>Complexity</SheetLabel>
              <Segmented value={form.complexity} onChange={v => set('complexity', v)} options={COMPLEXITIES} ariaLabel="Complexity" />
            </div>
            {!isEdit && !isGuest && (
              <div className="ts-checks">
                {form.status !== 'completed' && (
                  <CheckRow checked={addToQueue} onChange={setAddToQueue} title="Add to my focus" desc="Joins your Up next (only yours)" />
                )}
                <CheckRow checked={batch} onChange={setBatch} title="Batch add" desc="Keep this open and reuse page + settings" />
              </div>
            )}
            {isEdit && !isGuest && queueRow !== undefined && task.status !== 'completed' && (
              <div className="ts-checks">
                <CheckRow checked={!!queueRow} onChange={toggleQueue} title="In my focus" desc="On your Up next list (only yours)" />
              </div>
            )}
            <div className="sheet-aside-sep" />
            <div className="meta ts-meta">
              {isGuest ? (
                <>
                  <span className="meta-k">Your name</span>
                  <span className="meta-v">
                    {form.noticed_by && <Avatar name={form.noticed_by} size={22} />}
                    <input
                      className="ts-meta-input"
                      value={form.noticed_by}
                      onChange={e => set('noticed_by', e.target.value)}
                      placeholder="So the team knows who it's from"
                    />
                  </span>
                </>
              ) : (
                <>
                  <span className="meta-k">Owner</span>
                  <span className="meta-v"><OwnerSelect variant="inline" users={users} value={form.assignee_ids} onChange={ids => set('assignee_ids', ids)} /></span>
                  <span className="meta-k">Created by</span>
                  <span className="meta-v ts-creator">
                    {creatorLabel ? <><Avatar person={creator} name={creatorLabel} size={22} /><span className="truncate">{creatorLabel}</span></> : <span className="t-4">—</span>}
                  </span>
                </>
              )}
              {!isGuest && (
                <>
                  <span className="meta-k">Project</span>
                  <span className="meta-v"><ProjectSelect value={form.project_id} onChange={id => set('project_id', id)} /></span>
                  <span className="meta-k">Due date</span>
                  <span className="meta-v"><DatePicker variant="inline" range value={form.due_date} start={form.due_start} onChange={(d, s) => setForm(f => ({ ...f, due_date: d || '', due_start: s || '' }))} completed={form.status === 'completed'} /></span>
                </>
              )}
              {!isGuest && form.project_id && (fields.length > 0 || canEditFields) && (
                <>
                  <div className="ts-fields-head">
                    <span className="eyebrow">Fields</span>
                    {canEditFields && (
                      <button type="button" className="ts-fields-edit" onClick={() => openFields(form.project_id, fields.length ? undefined : { add: true })}>
                        <Icon name={fields.length ? 'edit' : 'plus'} size={12} />{fields.length ? 'Edit fields' : 'Add a field'}
                      </button>
                    )}
                  </div>
                  {fields.map(f => (
                    <React.Fragment key={f.id}>
                      <span className="meta-k truncate" title={f.name}>{f.name}</span>
                      <span className="meta-v"><FieldInput field={f} value={form.custom?.[f.id]} onChange={(v) => setField(f.id, v)} users={users} /></span>
                    </React.Fragment>
                  ))}
                </>
              )}
              {isEdit && (
                <>
                  <span className="meta-k">Posted</span>
                  <span className="meta-v mono">{longDate(task.date_received || task.created_at)}</span>
                  {task.status === 'completed' && task.date_completed && (
                    <>
                      <span className="meta-k">Completed</span>
                      <span className="meta-v mono">{longDate(task.date_completed)}</span>
                    </>
                  )}
                </>
              )}
            </div>
            {!isEdit && attachmentsBlock}
          </>
        )}
        footer={(
          <>
            {isEdit && !isGuest && (
              <button type="button" className="btn btn-danger" onClick={() => setConfirmDelete(true)}>Delete</button>
            )}
            <span className="sheet-foot-note">{footNote}</span>
            <span className="spacer" />
            {error && <span key={errKey} className="field-error wiggle ts-err">{error}</span>}
            <button type="button" className="btn btn-ghost" onClick={close}>{batchCount ? 'Done' : 'Cancel'}</button>
            <button type="button" className="btn btn-primary" onClick={submit} disabled={saving}>
              {saving ? <span className="spinner" /> : null}
              {isEdit ? 'Save changes' : batch ? 'Create & add another' : 'Create task'}
              <span className="kbd">⌘↵</span>
            </button>
          </>
        )}
      >
        <textarea
          ref={titleRef}
          className="title-input"
          rows={1}
          placeholder="What needs to be fixed?"
          value={form.title}
          onChange={e => set('title', e.target.value.replace(/\n/g, ' '))}
        />
        <div className="link-field ts-page">
          <Icon name="link" size={15} />
          <input
            value={form.page}
            onChange={e => set('page', e.target.value)}
            placeholder="Page name or URL, e.g. Checkout or https://example.com/page"
          />
          {isUrl(form.page) && (
            <a className="link-open" href={form.page.trim()} target="_blank" rel="noreferrer">Open <Icon name="arrowUpRight" size={12} /></a>
          )}
        </div>
        <div className="ts-body">
          <FeedbackEditor value={form.feedback} onChange={v => set('feedback', v)} />
        </div>
        <div className="ts-bottom">
          <SubtaskEditor value={form.subtasks} onChange={v => set('subtasks', v)} users={users} defaultAssignees={form.assignee_ids} />
          {isEdit && attachmentsBlock}
          {isEdit && !isGuest && <TaskComments task={task} users={users} dock={dock} />}
        </div>
        {isEdit && !isGuest && <div ref={setDock} className="tc-dock ts-dock" />}
        {dragOver && <div className="ts-drop"><Icon name="upload" size={22} /><span>{isEdit && !isGuest ? 'Drop to add to a comment' : 'Drop to attach'}</span></div>}
      </Sheet>

      {completeAsk && (
        <Dialog
          title="Who completed it?"
          text="Credit everyone who worked on this task."
          onClose={() => setCompleteAsk(false)}
          footer={(
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setCompleteAsk(false)}>Cancel</button>
              <button
                type="button" className="btn btn-primary" disabled={!completedBy.length || saving}
                onClick={() => { setCompleteAsk(false); save({ completed_by: completedBy.join(', ') }); }}
              >
                Mark complete
              </button>
            </>
          )}
        >
          <div className="ts-people stagger">
            {users.map(u => {
              const name = fullName(u);
              const on = completedBy.includes(name);
              return (
                <button key={u.id} type="button" className={`ts-person ${on ? 'is-on' : ''}`}
                  onClick={() => setCompletedBy(p => (p.includes(name) ? p.filter(n => n !== name) : [...p, name]))}>
                  <Avatar person={u} size={28} />
                  <span className="truncate" style={{ flex: 1 }}>{name}</span>
                  <span className={`check-round ${on ? 'is-on' : ''}`} />
                </button>
              );
            })}
          </div>
        </Dialog>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="Delete this task?"
          text="It’s removed for the whole team. This can’t be undone."
          confirmLabel="Delete task"
          danger busy={saving}
          onConfirm={doDelete}
          onClose={() => setConfirmDelete(false)}
        />
      )}
      {preview && <Lightbox src={preview} onClose={() => setPreview(null)} />}
    </>
  );
}
