import '@livekit/components-styles';
import './styles.css';
import './world/world.css';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ErrorBoundary, reloadOnce } from './components/ErrorBoundary';
import { AppShell } from './components/AppShell';
import { RequireAuth } from './components/RequireAuth';
import { AuditLogPage } from './pages/AuditLog';
import { BillingPage } from './pages/Billing';
import { DashboardPage } from './pages/Dashboard';
import { HomeRedirect } from './pages/HomeRedirect';
import { InvitePage } from './pages/Invite';
import { LandingPage } from './pages/Landing';
import { ForgotPasswordPage, LoginPage, ResetPasswordPage, SignupPage, VerifyEmailPage } from './pages/Auth';
import { LegalPage } from './pages/Legal';
import { pulse } from './pulse';
import { installErrorReporting } from './site';
import { SettingsPage } from './pages/Settings';
import { TeamPage } from './pages/Team';
import { ConnectionsPage } from './pages/Connections';
import { EventPage } from './pages/Event';
import { PassportPage } from './pages/Passport';
import { WelcomePage } from './pages/Welcome';
import { SessionProvider } from './session';

// The video room pulls in the media SDK, so load it only when someone opens a meeting.
const MeetingPage = lazy(() => import('./pages/Meeting').then((m) => ({ default: m.MeetingPage })));
const PlayPage = lazy(() => import('./pages/Play').then((m) => ({ default: m.PlayPage })));

const BuildPage = lazy(() => import('./pages/Build').then((m) => ({ default: m.BuildPage })));
const VenuesPage = lazy(() => import('./pages/Venues').then((m) => ({ default: m.VenuesPage })));
const ReportPage = lazy(() => import('./pages/Report').then((m) => ({ default: m.ReportPage })));
const LaunchPage = lazy(() => import('./pages/Launch').then((m) => ({ default: m.LaunchPage })));
const wait = (what: string) => <div className="world-loading">{what}</div>;

installErrorReporting();
window.addEventListener('vite:preloadError', (e) => {
  if (reloadOnce()) e.preventDefault();
});
pulse('visit');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
    <SessionProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/terms" element={<LegalPage doc="terms" />} />
          <Route path="/privacy" element={<LegalPage doc="privacy" />} />
          <Route path="/cookies" element={<LegalPage doc="cookies" />} />
          <Route path="/conduct" element={<LegalPage doc="conduct" />} />
          <Route path="/invite/:token" element={<InvitePage />} />
          <Route path="/welcome" element={<WelcomePage />} />
          <Route path="/e/:code" element={<EventPage />} />
          <Route path="/passport" element={<PassportPage />} />
          <Route path="/connections" element={<ConnectionsPage />} />
          <Route path="/play" element={<Suspense fallback={<div className="world-loading">Loading…</div>}><PlayPage /></Suspense>} />
          <Route path="/m/:code" element={<Suspense fallback={<div className="world-loading">Loading…</div>}><MeetingPage /></Suspense>} />
          <Route path="/build" element={<Suspense fallback={wait('Laying out the mat…')}><BuildPage /></Suspense>} />
          <Route path="/app/:orgId/venues/:venueId" element={<RequireAuth><Suspense fallback={wait('Laying out the mat…')}><BuildPage /></Suspense></RequireAuth>} />
          <Route path="/report/:code" element={<RequireAuth><Suspense fallback={wait('Adding it all up…')}><ReportPage /></Suspense></RequireAuth>} />
          <Route path="/launch" element={<RequireAuth><Suspense fallback={wait('Counting…')}><LaunchPage /></Suspense></RequireAuth>} />
          <Route path="/app" element={<RequireAuth><HomeRedirect /></RequireAuth>} />
          <Route path="/app/:orgId" element={<RequireAuth><AppShell /></RequireAuth>}>
            <Route index element={<DashboardPage />} />
            <Route path="venues" element={<Suspense fallback={<p className="muted">Loading…</p>}><VenuesPage /></Suspense>} />
            <Route path="team" element={<TeamPage />} />
            <Route path="billing" element={<BillingPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="audit" element={<AuditLogPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </SessionProvider>
    </ErrorBoundary>
  </StrictMode>,
);
