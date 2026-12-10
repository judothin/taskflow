import React, { useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useTeam } from '../context/TeamContext';
import {
  useReviewPosts, decideReview, reopenReview, resubmitReview, markReviewLive, unmarkReviewLive, REVIEW_STATUS,
} from '../lib/reviews';
import { Icon, toast } from '../ui';

// A task's current review: its newest post (any status), or null.
export function useTaskReview(taskId) {
  const { activeTeamId } = useTeam();
  const { posts } = useReviewPosts(taskId ? activeTeamId : null);
  return useMemo(() => {
    if (!taskId) return null;
    return posts.filter(p => p.task_id === taskId)
      .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))[0] || null;
  }, [posts, taskId]);
}

/**
 * The review buttons in the task popout's header, in place of Mark
 * complete while the task is in review. Reviewers: Ready for live / Needs
 * work. Once decided: Mark live, or Resubmit (the author or an admin), and
 * undo. Everyone else sees where it stands.
 */
// compact (the task popout's header): no Needs work tag and no undo, just
// what you can do next.
export default function ReviewActions({ post, stacked = false, compact = false }) {
  const { user } = useAuth();
  const { isAdmin } = useTeam();
  const uid = user?.id;
  const [busy, setBusy] = useState(false);
  const isReviewer = post.reviewers.includes(uid);
  const canManage = post.created_by === uid || isAdmin;
  const canGoLive = isReviewer || canManage;

  const act = async (fn, done, opts) => {
    setBusy(true);
    try { await fn(); toast(done, opts); } catch (e) { toast(e.message || 'Something went wrong.', { icon: 'alert' }); }
    setBusy(false);
  };
  const undo = () => act(() => reopenReview(post.id), 'Decision undone', { icon: 'undo' });
  const tag = (cls, icon, text) => <span className={`ra-tag ${cls} ${stacked ? 'is-block' : ''}`}>{icon && <Icon name={icon} size={14} stroke={2.4} />}{text}</span>;

  if (post.status === 'pending') {
    if (!isReviewer) return tag('is-wait', 'clock', REVIEW_STATUS.pending.label);
    return (
      <span className={`ra ${stacked ? 'is-stacked' : ''}`}>
        <button type="button" className="ra-btn ra-ok" disabled={busy}
          onClick={() => act(() => decideReview(post.id, 'approved'), 'Marked ready for live', { icon: 'check' })}>
          <Icon name="check" size={14} stroke={2.6} />Ready for live
        </button>
        <button type="button" className="ra-btn ra-warn" disabled={busy}
          onClick={() => act(() => decideReview(post.id, 'needs_work', ''), 'Sent back — needs work', { icon: 'alert' })}>
          <Icon name="alert" size={14} stroke={2.4} />Needs work
        </button>
      </span>
    );
  }
  if (post.status === 'approved') {
    return (
      <span className={`ra ${stacked ? 'is-stacked' : ''}`}>
        {!compact && tag('is-ok', 'check', 'Ready for live')}
        {canGoLive && (
          <button type="button" className="ra-btn ra-live" disabled={busy}
            onClick={() => act(() => markReviewLive(post.id), `"${post.title}" is live`, {
              icon: 'rocket', action: { label: 'Undo', onClick: () => unmarkReviewLive(post.id).catch(() => {}) },
            })}>
            <Icon name="rocket" size={14} />Mark live
          </button>
        )}
        {!compact && canGoLive && post.reviewers.length > 0 && (
          <button type="button" className={stacked ? 'ra-btn ra-undo' : 'ra-icon'} disabled={busy} onClick={undo} title="Undo decision" aria-label="Undo decision">
            <Icon name="undo" size={14} />{stacked && 'Undo decision'}
          </button>
        )}
      </span>
    );
  }
  if (post.status === 'needs_work') {
    return (
      <span className={`ra ${stacked ? 'is-stacked' : ''}`}>
        {!compact && tag('is-warn', 'alert', 'Needs work')}
        {canManage && (
          <button type="button" className="ra-btn" disabled={busy}
            onClick={() => act(() => resubmitReview(post.id, ''), `Resubmitted — round ${post.round + 1}`, { icon: 'refresh' })}>
            <Icon name="refresh" size={14} />Resubmit
          </button>
        )}
        {!compact && (canManage || isReviewer) && (
          <button type="button" className={stacked ? 'ra-btn ra-undo' : 'ra-icon'} disabled={busy} onClick={undo} title="Undo decision" aria-label="Undo decision">
            <Icon name="undo" size={14} />{stacked && 'Undo decision'}
          </button>
        )}
      </span>
    );
  }
  return tag('is-live', 'rocket', 'Live');
}
