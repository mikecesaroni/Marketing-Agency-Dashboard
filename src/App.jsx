import { Suspense, lazy, useEffect, useLayoutEffect } from 'react'
import { loadPublicAppUrl } from './lib/publicSiteStore'
import { Navigate, Routes, Route, useLocation } from 'react-router-dom'
// The pages a client opens load with the first file: a phone on a slow
// connection gets the dashboard or a script in one trip, with no second
// download to wait for.
import WeeklyReportPage from './pages/WeeklyReportPage'
import ClientDashboardPage from './pages/ClientDashboardPage'
import ScriptStudioPage from './pages/ScriptStudioPage'
import ClientVideosPage from './pages/ClientVideosPage'
import ClientBillingPage from './pages/ClientBillingPage'
import ClientJoinPage from './pages/ClientJoinPage'
import ClientRevenuePage from './pages/ClientRevenuePage'
import ClientRoadmapPage from './pages/ClientRoadmapPage'
import ClientOnboardingPage from './pages/ClientOnboardingPage'
import AdApprovalPage from './pages/AdApprovalPage'
import LoginPage from './pages/LoginPage'
import NothingHerePage from './pages/NothingHerePage'
import RequireAuth from './components/RequireAuth'
import { cameFromClientLink, isPublicPath, onPublicSite, rememberClientVisitor } from './lib/publicSite'
import { applyHomeScreen, homeScreenLabel } from './lib/homeScreen'

// The CRM's pages load on demand, each as its own file, so none of the
// agency's screens ride along to a client's phone. A page a CRM user has
// not opened yet costs one short fetch the first time; the browser keeps
// the file after that (public/_headers caches /assets for a year). A tab
// left open across a deploy reloads itself once if a file has gone
// (vite:preloadError, in src/main.jsx).
const HomePage = lazy(() => import('./pages/HomePage'))
const ClientsPage = lazy(() => import('./pages/ClientsPage'))
const OnboardingBoardPage = lazy(() => import('./pages/OnboardingBoardPage'))
const ClientDetailPage = lazy(() => import('./pages/ClientDetailPage'))
const ClientStatusPage = lazy(() => import('./pages/ClientStatusPage'))
const WeeklyStatusPage = lazy(() => import('./pages/WeeklyStatusPage'))
const TasksPage = lazy(() => import('./pages/TasksPage'))
const ContentPage = lazy(() => import('./pages/ContentPage'))
const DrivePhotosPage = lazy(() => import('./pages/DrivePhotosPage'))
const PublishPage = lazy(() => import('./pages/PublishPage'))
const FunnelPage = lazy(() => import('./pages/FunnelPage'))
const PaymentsPage = lazy(() => import('./pages/PaymentsPage'))
const ReportsPage = lazy(() => import('./pages/ReportsPage'))
const GoogleSearchReportPage = lazy(() => import('./pages/GoogleSearchReportPage'))
const LsaReportPage = lazy(() => import('./pages/LsaReportPage'))
const ClientAdsPage = lazy(() => import('./pages/ClientAdsPage'))
const ChannelRedirect = lazy(() => import('./pages/ClientAdsPage').then((m) => ({ default: m.ChannelRedirect })))
const KeywordPlanPage = lazy(() => import('./pages/KeywordPlanPage'))
const MetaReportPage = lazy(() => import('./pages/MetaReportPage'))
const SopsPage = lazy(() => import('./pages/SopsPage'))
const TrainingPage = lazy(() => import('./pages/TrainingPage'))
const AgentGuidePage = lazy(() => import('./pages/AgentGuidePage'))
const TeamPage = lazy(() => import('./pages/TeamPage'))
const HelpChat = lazy(() => import('./components/HelpChat'))

/**
 * A client's page, two things the moment it opens:
 *  - "Add to Home Screen" saves that page, not the CRM: the CRM manifest
 *    (whose start page is the login) comes off while a token page is open
 *    and the icon is named for the page (src/lib/homeScreen.js);
 *  - this tab is marked a client's, so every CRM address typed into it from
 *    now on is "Nothing here", never a sign-in form (src/lib/publicSite.js).
 */
function PublicHomeScreen({ pathname }) {
  useEffect(() => {
    const label = homeScreenLabel(pathname)
    if (!label) return undefined
    rememberClientVisitor()
    return applyHomeScreen(document, label)
  }, [pathname])
  return null
}

/** What shows for the moment a CRM page's file is on its way. */
function PageLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center text-sm text-slate-400" aria-busy="true">
      Loading…
    </div>
  )
}

export default function App() {
  const { pathname } = useLocation()

  // A client's page wears the agency website's look (src/client-theme.css):
  // navy, gold, Anton. The skin is scoped to this class on <html>, so the
  // CRM, which shares components with those pages, keeps its own. Set before
  // the first paint, and again whenever the address changes.
  const clientFacing = onPublicSite() || isPublicPath(pathname)
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('wc-client', clientFacing)
  }, [clientFacing])

  // The address client links go out on (app_settings.public_app_url), read
  // once so every Copy link, every onboarding message and every approval
  // link built in this tab carries it. Until that read finishes, and when
  // nothing is saved, those links use https://crm.workingclassgroup.com
  // rather than the address this tab is open on. Not on a client's page:
  // that page does not copy links out, and may not be able to read settings.
  useEffect(() => {
    if (onPublicSite() || isPublicPath(pathname)) return
    loadPublicAppUrl().catch(() => {})
    // Once per tab: the setting changes from the Reports page, which updates the cache itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The client-facing site (VITE_PUBLIC_ONLY, or a host named in
  // VITE_PUBLIC_HOST) serves the token pages and nothing else: there is no
  // CRM to find by editing the address. See src/lib/publicSite.js.
  if (onPublicSite()) {
    return (
      <>
      <PublicHomeScreen pathname={pathname} />
      <Routes>
        <Route path="/onboarding/:token" element={<ClientOnboardingPage />} />
        <Route path="/approve/:token" element={<AdApprovalPage />} />
        <Route path="/report/:token" element={<WeeklyReportPage />} />
        <Route path="/dashboard/:token" element={<ClientDashboardPage />} />
        <Route path="/scripts/:token" element={<ScriptStudioPage />} />
        <Route path="/videos/:token" element={<ClientVideosPage />} />
        <Route path="/pay/:token" element={<ClientBillingPage />} />
        <Route path="/join/:token" element={<ClientJoinPage />} />
        <Route path="/revenue/:token" element={<ClientRevenuePage />} />
        <Route path="/roadmap/:token" element={<ClientRoadmapPage />} />
        <Route path="*" element={<NothingHerePage />} />
      </Routes>
      </>
    )
  }

  // The help chat is the agency's: a client page never fetches its file,
  // let alone shows it (HelpChat checks the path again itself).
  const agencyPage = !isPublicPath(pathname) && !/^\/login(\/|$)/.test(pathname)

  return (
    <>
    <PublicHomeScreen pathname={pathname} />
    {/* The help chat sits outside the routes so a conversation survives the
        page changes it causes itself. It hides on the public token pages. */}
    {agencyPage && (
      <Suspense fallback={null}>
        <HelpChat />
      </Suspense>
    )}
    <Suspense fallback={<PageLoading />}>
    <Routes>
      {/* Public, token-gated. Deliberately outside the dashboard shell: the
          person opening it is a client, not a CRM user, and must never see the
          agency nav. */}
      <Route path="/onboarding/:token" element={<ClientOnboardingPage />} />
      {/* Public, like the onboarding link: the token is the credential, and
          the page reads through ad_approval_load rather than the tables. */}
      <Route path="/approve/:token" element={<AdApprovalPage />} />
      {/* Public, like the approval link: the weekly report a client opens from
          their email, read by token through weekly_report_load. */}
      <Route path="/report/:token" element={<WeeklyReportPage />} />
      <Route path="/dashboard/:token" element={<ClientDashboardPage />} />
      {/* Public, the same token as the dashboard: the client's own video
          scripts, through the script-studio function. */}
      <Route path="/scripts/:token" element={<ScriptStudioPage />} />
      {/* Public, the same token again: every video ad that went live on the
          client's account, to watch and download, through client_videos_load. */}
      <Route path="/videos/:token" element={<ClientVideosPage />} />
      {/* Public, the same token again: the client's plan, the setup fee and
          the subscription, with Stripe's checkout behind the buttons, through
          client_billing_load. */}
      <Route path="/pay/:token" element={<ClientBillingPage />} />
      {/* Public, the same token again: the revenue tracker, what the jobs
          from their leads were worth month by month. */}
      <Route path="/revenue/:token" element={<ClientRevenuePage />} />
      {/* Public, the same token again: the 90-day roadmap, the plan the PDF
          shows, through client_roadmap_load. */}
      <Route path="/roadmap/:token" element={<ClientRoadmapPage />} />
      {/* Public, with a token of its own: a new client's signup link. They
          pay, then fill in the onboarding form; the payment is what makes
          them a client (client_signup_load, docs/client-signup.md). */}
      <Route path="/join/:token" element={<ClientJoinPage />} />
      {/* A tab that opened a client link never sees the sign-in form. */}
      <Route path="/login" element={cameFromClientLink() ? <NothingHerePage /> : <LoginPage />} />
      {/* Everything else needs a login. RequireAuth also turns a VA away from
          the admin-only paths (see src/lib/access.js), so /payments and /team
          need no guard of their own. */}
      <Route element={<RequireAuth />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/dashboard" element={<HomePage />} />
        <Route path="/clients" element={<ClientsPage />} />
        <Route path="/onboarding-board" element={<OnboardingBoardPage />} />
        <Route path="/content" element={<ContentPage />} />
        <Route path="/content/drive/:clientId" element={<DrivePhotosPage />} />
        <Route path="/publish/:clientId" element={<PublishPage />} />
        <Route path="/funnel/:clientId" element={<FunnelPage />} />
        <Route path="/client/:clientId" element={<ClientDetailPage />} />
        {/* The Client status board: every client in their package's bucket,
            what they are owed, what is done, and who needs a call. It took
            over from the Onboarding Progress board; the old address still
            lands here. */}
        <Route path="/status" element={<ClientStatusPage />} />
        <Route path="/weekly" element={<WeeklyStatusPage />} />
        <Route path="/deliverables" element={<Navigate to="/status" replace />} />
        <Route path="/tasks" element={<TasksPage />} />
        <Route path="/payments" element={<PaymentsPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/reports/google-search" element={<GoogleSearchReportPage />} />
        <Route path="/reports/google-search/:clientId" element={<ChannelRedirect channel="google" />} />
        <Route path="/reports/lsa" element={<LsaReportPage />} />
        <Route path="/reports/meta" element={<MetaReportPage />} />
        <Route path="/reports/meta/:clientId" element={<ChannelRedirect channel="meta" />} />
        <Route path="/reports/client/:clientId" element={<ClientAdsPage />} />
        <Route path="/reports/client/:clientId/keyword-plan" element={<KeywordPlanPage />} />
        <Route path="/sops" element={<SopsPage />} />
        {/* Courses and quizzes: one page, three addresses (home, a course,
            a module or that course's quiz). */}
        <Route path="/training" element={<TrainingPage />} />
        <Route path="/training/:courseId" element={<TrainingPage />} />
        <Route path="/training/:courseId/:moduleId" element={<TrainingPage />} />
        <Route path="/team" element={<TeamPage />} />
        {/* How to drive the place. Also served as plain text at /llms.txt for
            anything that does not run JavaScript -- see src/lib/agentGuide.js. */}
        <Route path="/guide" element={<AgentGuidePage />} />
      </Route>
    </Routes>
    </Suspense>
    </>
  )
}
