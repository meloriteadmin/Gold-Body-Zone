import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useSearchParams } from 'react-router-dom';
import { PublicLayout } from '../components/public/PublicLayout.jsx';
import { AuthProvider } from '../context/AuthContext.jsx';

// Lazy-loaded public routes (keeps public bundle small and separate from admin)
const PublicHomePage = lazy(() => import('../pages/PublicHomePage.jsx').then((m) => ({ default: m.PublicHomePage })));
const CompetitionsListPage = lazy(() => import('../pages/CompetitionsListPage.jsx').then((m) => ({ default: m.CompetitionsListPage })));
const CompetitionDetailsPage = lazy(() => import('../pages/CompetitionDetailsPage.jsx').then((m) => ({ default: m.CompetitionDetailsPage })));
const ContactPage = lazy(() => import('../pages/ContactPage.jsx').then((m) => ({ default: m.ContactPage })));
const TermsPage = lazy(() => import('../pages/TermsPage.jsx').then((m) => ({ default: m.TermsPage })));

// Lazy-loaded judge portal routes
const JudgeSessionPage = lazy(() => import('../pages/JudgeSessionPage.jsx').then((m) => ({ default: m.JudgeSessionPage })));
const JudgeScoringPage = lazy(() => import('../pages/JudgeScoringPage.jsx').then((m) => ({ default: m.JudgeScoringPage })));

// Lazy-loaded admin shell & routes (never downloaded by public visitors)
const AdminLayout = lazy(() => import('../components/admin/AdminLayout.jsx').then((m) => ({ default: m.AdminLayout })));
const ProtectedAdminRoute = lazy(() => import('../components/auth/ProtectedAdminRoute.jsx').then((m) => ({ default: m.ProtectedAdminRoute })));
const AdminLoginPage = lazy(() => import('../pages/AdminLoginPage.jsx').then((m) => ({ default: m.AdminLoginPage })));
const AdminProfilePage = lazy(() => import('../pages/AdminProfilePage.jsx').then((m) => ({ default: m.AdminProfilePage })));
const AdminCompetitionDetailPage = lazy(() => import('../pages/AdminCompetitionDetailPage.jsx').then((m) => ({ default: m.AdminCompetitionDetailPage })));
const PaymentVerificationPage = lazy(() => import('../pages/PaymentVerificationPage.jsx').then((m) => ({ default: m.PaymentVerificationPage })));
const AssignTrunkNumberPage = lazy(() => import('../pages/AssignTrunkNumberPage.jsx').then((m) => ({ default: m.AssignTrunkNumberPage })));
const DashboardOverviewPage = lazy(() => import('../pages/DashboardOverviewPage.jsx').then((m) => ({ default: m.DashboardOverviewPage })));
const HistoryPage = lazy(() => import('../pages/HistoryPage.jsx').then((m) => ({ default: m.HistoryPage })));
const JudgingControlRoom1Page = lazy(() => import('../pages/JudgingControlRoom1Page.jsx').then((m) => ({ default: m.JudgingControlRoom1Page })));
const JudgingControlRoom1DetailPage = lazy(() => import('../pages/JudgingControlRoom1DetailPage.jsx').then((m) => ({ default: m.JudgingControlRoom1DetailPage })));
const JudgingControlRoom1CategoryPage = lazy(() => import('../pages/JudgingControlRoom1CategoryPage.jsx').then((m) => ({ default: m.JudgingControlRoom1CategoryPage })));
const JudgingControlRoomCheckInPage = lazy(() => import('../pages/JudgingControlRoomCheckInPage.jsx').then((m) => ({ default: m.JudgingControlRoomCheckInPage })));
const ManageCompetitionsPage = lazy(() => import('../pages/ManageCompetitionsPage.jsx').then((m) => ({ default: m.ManageCompetitionsPage })));

function RouteFallback() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-[#0d0d0f]" role="status" aria-live="polite">
      <div className="flex items-center gap-3 text-sm text-zinc-400">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#F15A24] border-t-transparent" />
        <span>Loading…</span>
      </div>
    </div>
  );
}

function LegacyJudgeRedirect() {
  const [searchParams] = useSearchParams();
  const compId = searchParams.get('c');
  return <Navigate to={compId ? `/admin/judging/${encodeURIComponent(compId)}` : '/admin/judging'} replace />;
}

function ScrollToTop() {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [pathname]);

  return null;
}

function AdminPortalScope() {
  return (
    <AuthProvider>
      <Outlet />
    </AuthProvider>
  );
}

function LegacyRegistrationsRedirect() {
  const [searchParams] = useSearchParams();
  const competitionId = searchParams.get('competitionId');
  const destination = competitionId
    ? '/admin/competitions/' + encodeURIComponent(competitionId) + '?tab=registrations'
    : '/admin/competitions';
  return <Navigate to={destination} replace />;
}

export function AppRouter() {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          {/* Public Competition Portal */}
          <Route element={<PublicLayout />}>
            <Route path="/" element={<PublicHomePage />} />
            <Route path="/competitions" element={<CompetitionsListPage />} />
            <Route path="/competitions/:id" element={<CompetitionDetailsPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/terms-and-conditions" element={<TermsPage />} />
          </Route>

          {/* Dedicated Judge Portal (Direct Mobile & Desktop Access via Unique Judge Token) */}
          <Route path="/judge/:token" element={<JudgeSessionPage />} />
          <Route path="/judge/:token/:judgeId" element={<JudgeSessionPage />} />
          <Route path="/judge" element={<Navigate to="/" replace />} />

          {/* Live round scoring: each judge's private link (trunk numbers only) */}
          <Route path="/score/:token" element={<JudgeScoringPage />} />

          {/* Separate Protected Admin Portal */}
          <Route element={<AdminPortalScope />}>
            <Route path="/admin/login" element={<AdminLoginPage />} />
            <Route element={<ProtectedAdminRoute />}>
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<DashboardOverviewPage />} />
                <Route path="competitions" element={<ManageCompetitionsPage />} />
                <Route path="competitions/:id" element={<AdminCompetitionDetailPage />} />
                <Route path="payment-verification" element={<PaymentVerificationPage />} />
                <Route path="trunk-numbers" element={<AssignTrunkNumberPage />} />
                <Route path="registrations" element={<LegacyRegistrationsRedirect />} />
                <Route path="history" element={<HistoryPage />} />
                <Route path="judge" element={<LegacyJudgeRedirect />} />
                <Route path="judging" element={<JudgingControlRoom1Page />} />
                <Route path="judging/:competitionId" element={<JudgingControlRoom1DetailPage />} />
                <Route path="judging/:competitionId/check-in" element={<JudgingControlRoomCheckInPage />} />
                <Route path="judging/:competitionId/:categoryId" element={<JudgingControlRoom1CategoryPage />} />
                <Route path="profile" element={<AdminProfilePage />} />
                <Route path="*" element={<Navigate to="/admin" replace />} />
              </Route>
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
