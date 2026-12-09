import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { OPEN_SEND_FOR_REVIEW, queueChanged, tasksChanged, taskPatched, queuePatched } from '../lib/events';
import { myFocusRow, dropFromAllFocus, promoteNext } from '../lib/focus';
import { fetchTeamMembers } from '../lib/teams';
import { createReview, fetchDefaultReviewers, isUrl, resubmitReview } from '../lib/reviews';
import { taskTitle } from '../lib/taskText';
import { Dialog, Icon, toast, fullName } from '../ui';
import { ReviewerPick } from '../pages/Review';

// Where a task's review lives: its project's Review tab, with the post open.
const reviewPath = (projectId, postId) =>
  `/projects/${projectId || 'all'}/review?post=${postId}`;

// Make a task's review post: its title, page link and screenshots (the
// review opens as the task itself, so the post only keeps the note).
async function postReview(task, teamId, reviewers, note = '', uid = null) {
  const page = (task.page || '').trim();
  const shots = (task.attachments || []).filter(a => a.kind === 'image').map(a => a.url);
  if (!shots.length && task.png_url) shots.push(task.png_url);
  const id = await createReview({
    teamId,
    projectId: task.project_id,
    taskId: task.id,
    title: taskTitle(task),
    url: isUrl(page) ? page : '',
    description: note.trim(),
    screenshots: shots,
    reviewers,
  });
  await leaveFocus(task, teamId, uid);
  return id;
}

// In review, it's out of everyone's focus (like a finished task). If it was
// your Now, your next Up next in that project takes over.
async function leaveFocus(task, teamId, uid) {
  try {
    const mine = uid ? await myFocusRow(task.id, uid) : null;
    await dropFromAllFocus([task.id]);
    if (mine?.now) await promoteNext({ teamId, userId: uid, projectId: task.project_id ?? null });
    queueChanged();
    tasksChanged();
  } catch { /* the review is sent either way */ }
}

/**
 * "Ready for review" on a task (sendForReview(task) from lib/events). Sends
 * it straight to the team's default reviewers; only when there are none
 * does it ask who should review it. Mounted once in the shell.
 */
export default function SendForReviewHost() {
  const { user } = useAuth();
  const uid = user?.id;
  const { activeTeamId } = useTeam();
  const navigate = useNavigate();
  const [task, setTask] = useState(null);
  const [members, setMembers] = useState([]);
  const [reviewers, setReviewers] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const on = async (e) => {
      const t = e.detail;
      if (!t?.id) return;
      // Off the lists and out of focus at once; put back if it doesn't go.
      const hide = () => { taskPatched(t.id, { _inReview: true }); queuePatched(t.id, null); };
      const unhide = () => { taskPatched(t.id, { _inReview: false }); queueChanged(); };
      hide();
      // Its review so far, if it has one that isn't live yet.
      const { data: open } = await supabase.from('review_posts')
        .select('id, project_id, status, round').eq('task_id', t.id).neq('status', 'live')
        .order('created_at', { ascending: false }).limit(1);
      const post = open?.[0];
      const openIt = post ? { label: 'Open', onClick: () => navigate(reviewPath(post.project_id, post.id)) } : null;
      // Sent back with Needs work: this is the fix going back — a new round.
      if (post?.status === 'needs_work') {
        try {
          await resubmitReview(post.id, '');
          await leaveFocus(t, activeTeamId, uid);
          toast(`Sent for review — round ${(post.round || 1) + 1}`, { icon: 'eye', action: openIt });
        } catch (err) {
          unhide();
          toast(err.message || 'Could not send it for review.', { icon: 'alert' });
        }
        return;
      }
      // Still waiting on reviewers, or ready for live: nothing to send.
      if (post) {
        unhide();
        toast(post.status === 'approved' ? 'Already reviewed — ready for live' : 'Already waiting on review', { icon: 'eye', action: openIt });
        return;
      }
      // Straight to the default reviewers, no questions.
      const defaults = (await fetchDefaultReviewers(activeTeamId)) || [];
      if (defaults.length) {
        try {
          const id = await postReview(t, activeTeamId, defaults, '', uid);
          toast('Sent for review', {
            icon: 'eye',
            action: { label: 'Open', onClick: () => navigate(reviewPath(t.project_id, id)) },
          });
        } catch (err) {
          unhide();
          toast(err.message || 'Could not send it for review.', { icon: 'alert' });
        }
        return;
      }
      // No defaults yet: ask once who should review it.
      unhide();
      setTask(t); setNote(''); setError(''); setBusy(false); setReviewers(null);
    };
    window.addEventListener(OPEN_SEND_FOR_REVIEW, on);
    return () => window.removeEventListener(OPEN_SEND_FOR_REVIEW, on);
  }, [navigate, activeTeamId, uid]);

  useEffect(() => {
    if (!task || !activeTeamId) return undefined;
    let live = true;
    Promise.all([fetchTeamMembers(activeTeamId), fetchDefaultReviewers(activeTeamId)]).then(([m, d]) => {
      if (!live) return;
      setMembers((m || []).sort((a, b) => fullName(a).localeCompare(fullName(b))));
      setReviewers(prev => prev ?? (d || []));
    });
    return () => { live = false; };
  }, [task, activeTeamId, uid]);

  if (!task) return null;
  const close = () => { if (!busy) setTask(null); };
  const picked = reviewers || [];

  const send = async () => {
    if (!picked.length) { setError('Pick at least one reviewer.'); return; }
    setBusy(true); setError('');
    taskPatched(task.id, { _inReview: true }); queuePatched(task.id, null);
    try {
      const id = await postReview(task, activeTeamId, picked, note, uid);
      setTask(null);
      toast('Sent for review', {
        icon: 'eye',
        action: { label: 'Open', onClick: () => navigate(reviewPath(task.project_id, id)) },
      });
    } catch (e) {
      taskPatched(task.id, { _inReview: false }); queueChanged();
      setError(e.message || 'Could not send it for review.');
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Ready for review"
      text={taskTitle(task)}
      onClose={close}
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={send} disabled={busy || reviewers === null}>
            {busy ? <span className="spinner" /> : <><Icon name="eye" size={14} />Send for review</>}
          </button>
        </>
      )}
    >
      <div className="sfr">
        <div className="sfr-label">Who should review it?</div>
        {reviewers === null
          ? <div className="skel sfr-skel" />
          : <ReviewerPick members={members} value={picked} onChange={setReviewers} uid={uid} />}
        <label className="sfr-label" htmlFor="sfr-note">Note for reviewers <span className="t-4">(optional)</span></label>
        <textarea
          id="sfr-note"
          className="textarea sfr-note"
          rows={3}
          value={note}
          onChange={e => setNote(e.target.value)}
          placeholder="What changed, what to check…"
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); }}
        />
        {error && <div className="notice notice-error wiggle"><Icon name="alert" size={15} />{error}</div>}
      </div>
    </Dialog>
  );
}
