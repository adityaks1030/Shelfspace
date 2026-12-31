import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AnimatePresence, MotionConfig } from 'framer-motion';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Navbar } from './components/Navbar';
import { AppShell } from './components/AppShell';
import { AuthGuard } from './components/AuthGuard';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { BrowsePage } from './pages/BrowsePage';
import { TitleDetailPage } from './pages/TitleDetailPage';
import { LibraryPage } from './pages/LibraryPage';
import { ImportPage } from './pages/ImportPage';
import { ProfilePage } from './pages/ProfilePage';
import { StatsPage } from './pages/StatsPage';
import { ModerationPage } from './pages/ModerationPage';
import { ActivityPage } from './pages/ActivityPage';
import { PublicProfilePage } from './pages/PublicProfilePage';
import { ChallengesPage } from './pages/ChallengesPage';
import { ChallengeDetailPage } from './pages/ChallengeDetailPage';
import { LeaderboardsPage } from './pages/LeaderboardsPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { AdaptationsPage } from './pages/AdaptationsPage';
import { CalendarPage } from './pages/CalendarPage';
import { DiaryPage } from './pages/DiaryPage';

function AnimatedRoutes() {
  const location = useLocation();

  return (
    <AnimatePresence mode="wait">
      <Routes location={location} key={location.pathname}>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/signup" element={<AuthPage mode="signup" />} />
        <Route path="/browse" element={<BrowsePage />} />
        <Route path="/titles/:id" element={<TitleDetailPage />} />
        <Route
          path="/library"
          element={
            <AuthGuard>
              <LibraryPage />
            </AuthGuard>
          }
        />
        <Route
          path="/diary"
          element={
            <AuthGuard>
              <DiaryPage />
            </AuthGuard>
          }
        />
        <Route
          path="/import"
          element={
            <AuthGuard>
              <ImportPage />
            </AuthGuard>
          }
        />
        <Route
          path="/stats"
          element={
            <AuthGuard>
              <StatsPage />
            </AuthGuard>
          }
        />
        <Route
          path="/moderation"
          element={
            <AuthGuard>
              <ModerationPage />
            </AuthGuard>
          }
        />
        <Route path="/mod" element={<Navigate to="/moderation" replace />} />
        <Route
          path="/activity"
          element={
            <AuthGuard>
              <ActivityPage />
            </AuthGuard>
          }
        />
        <Route path="/adaptations" element={<AdaptationsPage />} />
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/challenges" element={<ChallengesPage />} />
        <Route path="/challenges/:id" element={<ChallengeDetailPage />} />
        <Route path="/leaderboards" element={<LeaderboardsPage />} />
        <Route
          path="/notifications"
          element={
            <AuthGuard>
              <NotificationsPage />
            </AuthGuard>
          }
        />
        <Route path="/u/:identifier" element={<PublicProfilePage />} />
        <Route path="/profile/:userId" element={<PublicProfilePage />} />
        <Route
          path="/profile"
          element={
            <AuthGuard>
              <ProfilePage />
            </AuthGuard>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AnimatePresence>
  );
}

const FULLSCREEN_ROUTES = new Set(['/', '/login', '/signup']);

function LayoutSwitch() {
  const location = useLocation();
  const isFullscreen = FULLSCREEN_ROUTES.has(location.pathname);

  if (isFullscreen) {
    return (
      <div className="min-h-screen bg-[#0A0A0F] text-[#F5F5F7] flex flex-col">
        <Navbar />
        <main className="flex-1">
          <AnimatedRoutes />
        </main>
      </div>
    );
  }

  return (
    <AppShell>
      <AnimatedRoutes />
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <AuthProvider>
          <ToastProvider>
            <BrowserRouter>
              <LayoutSwitch />
            </BrowserRouter>
          </ToastProvider>
        </AuthProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}
