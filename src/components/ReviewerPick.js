import React from 'react';
import { Avatar, SkeletonRows, fullName } from '../ui';

// ── Reviewer pick list (round checks) ─────────────────────────
// Used by the Review page and Send for review. Styles: pages/Review.css.
const nameOr = (p, fallback = 'Someone') => fullName(p) || fallback;

export function ReviewerPick({ members, value, onChange, uid, readOnly }) {
  if (!members.length) return <SkeletonRows rows={3} widths={['8%', '50%']} />;
  return (
    <div className="rv-pick" role="group" aria-label="Reviewers">
      {members.map((m, i) => {
        const on = value.includes(m.id);
        return (
          <button
            key={m.id}
            type="button"
            className={`rv-pick-row ${on ? 'is-on' : ''}`}
            style={{ '--i': Math.min(i, 10) }}
            aria-pressed={on}
            disabled={readOnly}
            onClick={() => onChange(on ? value.filter(v => v !== m.id) : [...value, m.id])}
          >
            <Avatar person={m} size={28} />
            <span className="rv-pick-name truncate">
              {nameOr(m, 'Unknown')}{m.id === uid && <span className="t-3"> (you)</span>}
            </span>
            <span className={`check-round ${on ? 'is-on' : ''}`} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

export default ReviewerPick;
