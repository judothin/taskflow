// First path segment → the page's name (breadcrumb, phone header).
const TITLES = {
  dashboard: 'Dashboard', inbox: 'Inbox', messages: 'Messages', tasks: 'Tasks', review: 'Ready for review',
  context: 'Context', organization: 'Organization', 'team-activity': 'Team activity', submissions: 'Submissions',
  settings: 'Settings',
};
export const routeTitle = (pathname) => {
  const seg = pathname.split('/').filter(Boolean)[0] || 'dashboard';
  return TITLES[seg] || seg.charAt(0).toUpperCase() + seg.slice(1);
};
