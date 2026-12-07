import { useState } from 'react';
import { Segmented } from '../ui';

const OPTIONS = [
  { value: 'list', label: 'List', icon: 'list' },
  { value: 'cards', label: 'Cards', icon: 'grid' },
];

/** List / Cards, remembered per page. List is the default. */
export function useViewMode(key) {
  const storageKey = `tf-view-${key}`;
  const [view, setViewState] = useState(() => {
    try { return localStorage.getItem(storageKey) === 'cards' ? 'cards' : 'list'; } catch { return 'list'; }
  });
  const setView = (v) => {
    setViewState(v);
    try { localStorage.setItem(storageKey, v); } catch { /* ignore */ }
  };
  return [view, setView];
}

export default function ViewToggle({ value, onChange, className = '' }) {
  return <Segmented size="sm" value={value} onChange={onChange} options={OPTIONS} ariaLabel="View" className={`view-toggle ${className}`} />;
}
