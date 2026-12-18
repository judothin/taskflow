import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation, useParams } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { TeamProvider, useTeam } from './context/TeamContext';
import { PetProvider } from './context/PetContext';
import { NotificationProvider } from './context/NotificationContext';
import { ThemeProvider } from './context/ThemeContext';
import { ThemeCustomizationProvider } from './context/ThemeCustomizationContext';
import { openTask } from './lib/events';
import './styles';

import Login from './pages/Login';
import Register from './pages/Register';
import Onboarding from './pages/Onboarding';
import ThemeShared from './pages/ThemeShared';
import Dashboard from './pages/Dashboard';
import { useProjects, getCurrentProject } from './lib/projects';
import Inbox from './pages/Inbox';
import Settings from './pages/Settings';
import Context from './pages/Context';
import GuestPortal from './pages/GuestPortal';
import Submissions from './pages/Submissions';
import Review from './pages/Review';
import Organization from './pages/Organization';
import Layout from './components/Layout';
import { getStartPage } from './lib/startPage';
import useIsPhone from './lib/useIsPhone';

// The loading spinner. If loading ever takes far too long (a request that
// never answers), it offers a way out instead of spinning forever.
const RouteLoader = () => {
  const [slow, setSlow] = React.useState(false);
  React.useEffect(() => {
    const t = setTimeout(() => setSlow(true), 10000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="route-loader">
      <span className="route-loader-spinner" aria-hidden="true" />
      {slow && (
        <div className="route-loader-slow">
          <span>This is taking longer than it should.</span>
          <button type="button" className="btn btn-sm" onClick={() => window.location.reload()}>Reload</button>
        </div>
      )}
    </div>
  );
};

const HOME = '/dashboard';
// Where you land (Settings → Account → Start page); HOME is still the
// fallback for old and unknown addresses.
const StartRedirect = () => {
  const isPhone = useIsPhone();
  const start = getStartPage();
  return <Navigate to={isPhone && start === HOME ? '/home' : start} replace />;
};
// The phone's Home and My tasks pages (Dashboard draws them); a computer
// goes to its own home instead.
const PhoneOnly = () => (useIsPhone() ? <Dashboard /> : <Navigate to={HOME} replace />);

const PrivateRoute = ({ children }) => {
  const { user, loading } = useAuth();
  if (loading) return <RouteLoader />;
  return user ? children : <Navigate to="/login" />;
};

const PublicRoute = ({ children }) => {
  const { user, loading } = useAuth();
  if (loading) return null;
  return !user ? children : <StartRedirect />;
};

// Brand-new accounts with no team go through onboarding first.
const RequireTeam = ({ children }) => {
  const { teams, loading } = useTeam();
  if (loading) return <RouteLoader />;
  return teams.length > 0 ? children : <Navigate to="/onboarding" replace />;
};

const OnboardingRoute = () => {
  const { teams, loading } = useTeam();
  if (loading) return null;
  return teams.length === 0 ? <Onboarding /> : <StartRedirect />;
};

/** A new tab always starts at home; a refresh keeps you where you are. */
function TabFirstLoadRedirect() {
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    const KEY = 'tf-tab-initialized';
    if (sessionStorage.getItem(KEY)) return;
    sessionStorage.setItem(KEY, '1');
    const exempt = ['/login', '/register', '/submit', '/onboarding', '/theme'];
    if (exempt.includes(location.pathname) || location.pathname.startsWith('/submit/')) return;
    if (/^\/tasks\/[^/]+$/.test(location.pathname)) return; // a shared task link
    if (location.pathname.startsWith('/projects/')) return; // a project link
    const start = getStartPage();
    if (location.pathname + location.search !== start) navigate(start, { replace: true });
  }, []);
  return null;
}

/** /dashboard — there's no separate home: open the project you were in, on its Home tab. */
function ProjectRedirect() {
  const { activeTeamId } = useTeam();
  const { projects, loading } = useProjects();
  const isPhone = useIsPhone();
  if (isPhone) return <Navigate to="/home" replace />;
  if (loading && !projects.length) return <RouteLoader />;
  const cur = getCurrentProject(activeTeamId);
  const id = projects.some(p => p.id === cur) ? cur : (projects[0]?.id || 'all');
  return <Navigate to={`/projects/${id}/home`} replace />;
}

/** /completed — finished work lives in each project's Completed tab now. */
function CompletedRedirect() {
  const { activeTeamId } = useTeam();
  const { projects, loading } = useProjects();
  const { state } = useLocation();
  if (loading && !projects.length) return <RouteLoader />;
  const cur = getCurrentProject(activeTeamId);
  const id = projects.some(p => p.id === cur) ? cur : (projects[0]?.id || 'all');
  return <Navigate to={`/projects/${id}/completed${state?.date ? `?day=${state.date}` : ''}`} replace />;
}

/** /tasks/:id — the task's sheet, open over your current project (shared task links). */
function TaskLink() {
  const { id } = useParams();
  useEffect(() => { const t = setTimeout(() => openTask(id), 60); return () => clearTimeout(t); }, [id]);
  return <ProjectRedirect />;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
      <Route path="/register" element={<PublicRoute><Register /></PublicRoute>} />
      <Route path="/submit" element={<GuestPortal />} />
      <Route path="/submit/:slug" element={<GuestPortal />} />
      <Route path="/onboarding" element={<PrivateRoute><OnboardingRoute /></PrivateRoute>} />
      <Route path="/theme" element={<ThemeShared />} />
      <Route path="/" element={<PrivateRoute><RequireTeam><Layout /></RequireTeam></PrivateRoute>}>
        <Route index element={<StartRedirect />} />
        <Route path="dashboard" element={<ProjectRedirect />} />
        <Route path="home" element={<PhoneOnly />} />
        <Route path="my-tasks" element={<PhoneOnly />} />
        <Route path="projects/:projectId" element={<Dashboard />} />
        <Route path="projects/:projectId/:view" element={<Dashboard />} />
        <Route path="tasks" element={<Navigate to={HOME} replace />} />
        <Route path="tasks/:id" element={<TaskLink />} />
        <Route path="inbox" element={<Inbox />} />
        {/* Messages was removed: old links and notifications land in the Inbox. */}
        <Route path="messages/*" element={<Navigate to="/inbox" replace />} />
        <Route path="completed" element={<CompletedRedirect />} />
        <Route path="review" element={<Review />} />
        <Route path="context" element={<Context />} />
        <Route path="files" element={<Navigate to={HOME} replace />} />
        <Route path="submissions" element={<Submissions />} />
        <Route path="team-activity" element={<Navigate to="/organization?tab=activity" replace />} />
        <Route path="organization" element={<Organization />} />
        <Route path="settings" element={<Settings />} />
        {/* Old addresses: pages that were folded in or removed. */}
        <Route path="active" element={<Navigate to={HOME} replace />} />
        <Route path="focus" element={<Navigate to={HOME} replace />} />
        <Route path="stats" element={<Navigate to={HOME} replace />} />
        <Route path="quicklog" element={<Navigate to={HOME} replace />} />
        <Route path="go-live" element={<Navigate to="/review?tab=approved" replace />} />
        <Route path="teams" element={<Navigate to="/organization?tab=settings" replace />} />
        <Route path="appearance" element={<Navigate to="/settings?section=appearance" replace />} />
        <Route path="lab" element={<Navigate to="/settings?section=appearance" replace />} />
        <Route path="*" element={<Navigate to={HOME} replace />} />
      </Route>
      <Route path="*" element={<Navigate to={HOME} replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <TeamProvider>
            <PetProvider>
              <ThemeCustomizationProvider>
                <NotificationProvider>
                  <TabFirstLoadRedirect />
                  <AppRoutes />
                </NotificationProvider>
              </ThemeCustomizationProvider>
            </PetProvider>
          </TeamProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}
