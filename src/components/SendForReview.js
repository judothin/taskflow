import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import { OPEN_SEND_FOR_REVIEW } from '../lib/events';
import { fetchTeamMembers } from '../lib/teams';
import { createReview, fetchDefaultReviewers, isUrl } from '../lib/reviews';
import { taskTitle } from '../lib/taskText';
import { Dialog, Icon, toast, fullName } from '../ui';
import { ReviewerPick } from '../pages/Review';

// Where a task's review lives: its project's Review tab, with the post open.
const reviewPath = (projectId, postId) =>
  `/projects/${projectId || 'all'}/review?post=${postId}`;

/**
 * "Ready for review" on a task (sendForReview(task) from lib/events). Reviews
 * come from tasks now: this makes the task's review post — its title, page
 * link, details and screenshots — and asks only who should review it.
 * Mounted once in the shell.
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
      // Already waiting on a review? Open that instead of making another.
      const { data: open } = await supabase.from('review_posts')
        .select('id, project_id, status').eq('task_id', t.id).neq('status', 'live')
        .order('created_at', { ascending: false }).limit(1);
      if (open?.length) {
        toast('This task is already in review', { icon: 'eye' });
        navigate(reviewPath(open[0].project_id, open[0].id));
        return;
      }
      setTask(t); setNote(''); setError(''); setBusy(false); setReviewers(null);
    };
    window.addEventListener(OPEN_SEND_FOR_REVIEW, on);
    return () => window.removeEventListener(OPEN_SEND_FOR_REVIEW, on);
  }, [navigate]);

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
    try {
      const page = (task.page || '').trim();
      const shots = (task.attachments || []).filter(a => a.kind === 'image').map(a => a.url);
      if (!shots.length && task.png_url) shots.push(task.png_url);
      const id = await createReview({
        teamId: activeTeamId,
        projectId: task.project_id,
        taskId: task.id,
        title: taskTitle(task),
        url: isUrl(page) ? page : '',
        // The review sheet shows the task itself, so the post only keeps the note.
        description: note.trim(),
        screenshots: shots,
        reviewers: picked,
      });
      setTask(null);
      toast('Sent for review', {
        icon: 'eye',
        action: { label: 'Open', onClick: () => navigate(reviewPath(task.project_id, id)) },
      });
    } catch (e) {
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
