import { Toaster } from "@/components/ui/toaster";
import Talents from "@/pages/dashboard/Talents";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import { AuthProvider } from "@/contexts/AuthContext";
import { AppearanceSync } from "@/components/settings/AppearanceSync";
import { MaintenanceGate } from "@/components/MaintenanceGate";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { DashboardLayout } from "@/components/dashboard/DashboardLayout";
import { AdminLayout } from "@/components/admin/AdminLayout";
import Index from "./pages/Index";
import Hackathons from "./pages/dashboard/Hackathons";
import MyTeammatePosts from "./pages/dashboard/MyTeammatePosts";
import HackathonDetail from "./pages/dashboard/HackathonDetail";
import OrganizerHome from "./pages/dashboard/organizer/OrganizerHome";
import SubmissionForm from "./pages/dashboard/organizer/SubmissionForm";
import ManageEvent from "./pages/dashboard/organizer/ManageEvent";
import HackathonManagement from "./pages/admin/HackathonManagement";
import HackRadarIngestion from "./pages/admin/HackRadarIngestion";
import PublicPost from "./pages/PublicPost";
import PublicHackathon from "./pages/PublicHackathon";
import Auth from "./pages/Auth";
import Onboarding from "./pages/Onboarding";
import CompleteProfile from "./pages/CompleteProfile";
import Unauthorized from "./pages/Unauthorized";
import PrivacyPolicy from "./pages/legal/PrivacyPolicy";
import TermsOfService from "./pages/legal/TermsOfService";
import CookiePolicy from "./pages/legal/CookiePolicy";
import DataProtection from "./pages/legal/DataProtection";
import AcceptableUse from "./pages/legal/AcceptableUse";
import About from "./pages/company/About";
import Contact from "./pages/company/Contact";
import Careers from "./pages/company/Careers";
import Partners from "./pages/company/Partners";
import PressKit from "./pages/company/PressKit";
import Pricing from "./pages/company/Pricing";
import HelpCenter from "./pages/resources/HelpCenter";
import Documentation from "./pages/resources/Documentation";
import Community from "./pages/resources/Community";
import Support from "./pages/resources/Support";
import FAQs from "./pages/resources/FAQs";
import Security from "./pages/trust/Security";
import Status from "./pages/trust/Status";
import Accessibility from "./pages/trust/Accessibility";
import UserDashboard from "./pages/dashboard/UserDashboard";
import ProfilePage from "./pages/dashboard/ProfilePage";
import Network from "./pages/dashboard/Network";
import PostView from "./pages/dashboard/PostView";
import UsernameRedirect from "./pages/dashboard/UsernameRedirect";
import Settings from "./pages/dashboard/Settings";
import IdeasHub from "./pages/dashboard/IdeasHub";
import MyIdeas from "./pages/dashboard/MyIdeas";
import IdeaWorkspace from "./pages/dashboard/IdeaWorkspace";
import IdeaExplorer from "./pages/dashboard/IdeaExplorer";
import MentorsLayout from "./pages/mentors/MentorsLayout";
import FindMentorPage from "./pages/mentors/FindMentorPage";
import StoriesPage from "./pages/mentors/StoriesPage";
import StoryDetailPage from "./pages/mentors/StoryDetailPage";
import MyStories from "./pages/dashboard/MyStories";
import MyStoryEditor from "./pages/dashboard/MyStoryEditor";
import ApplyMentorPage from "./pages/mentors/ApplyMentorPage";
import MyMentoringSessions from "./pages/mentors/MyMentoringSessions";
import Startups from "./pages/dashboard/Startups";
import Messages from "./pages/dashboard/Messages";
import SocialFeed from "./pages/dashboard/SocialFeed";
import Shorts from "./pages/dashboard/Shorts";
import ShortView from "./pages/dashboard/ShortView";
import SavedPage from "./pages/dashboard/SavedPage";
import Search from "./pages/dashboard/Search";
import Notifications from "./pages/dashboard/Notifications";
import AIMentor from "./pages/dashboard/AIMentor";
import StrategyBuilder from "./pages/dashboard/StrategyBuilder";
import ContriversAI from "./pages/dashboard/ContriversAI";
import SharedChat from "./pages/share/SharedChat";
import Jobs from "./pages/dashboard/Jobs";
import InvestorConnect from "./pages/dashboard/InvestorConnect";
import InvestorProfile from "./pages/dashboard/InvestorProfile";
import PitchDeckStudio from "./pages/dashboard/PitchDeckStudio";
import PitchEvaluation from "./pages/dashboard/PitchEvaluation";
import LearningLayout from "./pages/learning/LearningLayout";
import LearningHome from "./pages/learning/LearningHome";
import LearningBrowse from "./pages/learning/LearningBrowse";
import LearningSearch from "./pages/learning/LearningSearch";
import LearningItem from "./pages/learning/LearningItem";
import MyLearning from "./pages/learning/MyLearning";
import PublicLearning from "./pages/learning/PublicLearning";
import StudioHome from "./pages/learning/studio/StudioHome";
import StudioEditor from "./pages/learning/studio/StudioEditor";
import AdminLearningReview from "./pages/admin/AdminLearningReview";
import LearningAdmin from "./pages/admin/LearningAdmin";
import StartupProfile from "./pages/dashboard/StartupProfile";
import TalentProfile from "./pages/dashboard/TalentProfile";
import MentorProfile from "./pages/dashboard/MentorProfile";
import JobDetail from "./pages/dashboard/JobDetail";
import NotFound from "./pages/NotFound";
import AdminOverview from "./pages/admin/AdminOverview";
import UserManagement from "./pages/admin/UserManagement";
import MentorApprovals from "./pages/admin/MentorApprovals";
import MentorApplicationReview from "./pages/admin/MentorApplicationReview";
import AdminAnalytics from "./pages/admin/AdminAnalytics";
import PlatformSettings from "./pages/admin/PlatformSettings";
import ActivityLog from "./pages/admin/ActivityLog";
import TalentManagement from "./pages/admin/TalentManagement";
import AIControlPanel from "./pages/admin/AIControlPanel";
import RateLimiting from "./pages/admin/RateLimiting";
import AIUsage from "./pages/admin/AIUsage";
import RequestLogs from "./pages/admin/RequestLogs";
import UsagePolicies from "./pages/admin/UsagePolicies";
import MatchEngineControl from "./pages/admin/MatchEngineControl";
import FraudQuality from "./pages/admin/FraudQuality";
import AdminAccess from "./pages/admin/AdminAccess";
import Moderation from "./pages/admin/Moderation";
import Broadcast from "./pages/admin/Broadcast";
// Frozen for V1 (see src/lib/featureFlags.ts) — components kept & imported
// so routes/components aren't deleted, but rendered via ComingSoon in the
// route table below instead of directly.
import InvestorDashboard from "./pages/dashboard/InvestorDashboard";
import InvestorDiscover from "./pages/dashboard/InvestorDiscover";
import InvestorWatchlist from "./pages/dashboard/InvestorWatchlist";
import InvestorPipeline from "./pages/dashboard/InvestorPipeline";
import InvestorPortfolio from "./pages/dashboard/InvestorPortfolio";
import InvestorInsights from "./pages/dashboard/InvestorInsights";
import MentorDashboard from "./pages/dashboard/MentorDashboard";
import MentorSessions from "./pages/dashboard/MentorSessions";
import MentorFeedback from "./pages/dashboard/MentorFeedback";
import { GiveFeedbackPage, MyFeedbackPage } from "./pages/dashboard/GiveFeedback";
import FeedbackCenter from "./pages/admin/FeedbackCenter";
import FeedbackWorkspace from "./pages/admin/FeedbackWorkspace";
import MentorRequests from "./pages/dashboard/MentorRequests";
import MentorAvailability from "./pages/dashboard/MentorAvailability";
import MentorCalendar from "./pages/dashboard/MentorCalendar";
import SessionPage from "./pages/dashboard/SessionPage";
import { RequireMentor } from "./components/mentor/RequireMentor";
// Frozen for V1 (see src/lib/featureFlags.ts) — kept & imported, rendered
// via ComingSoon in the route table below instead of directly.
import FounderDashboard from "./pages/dashboard/FounderDashboard";
import FounderFundraising from "./pages/dashboard/FounderFundraising";
import FounderTeam from "./pages/dashboard/FounderTeam";
import FounderAnalytics from "./pages/dashboard/FounderAnalytics";
import FounderTasks from "./pages/dashboard/FounderTasks";
import ComingSoon from "./pages/dashboard/ComingSoon";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false} storageKey="contrivers-theme">
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <AuthProvider>
          <AppearanceSync />
          <MaintenanceGate>
          <Routes>
            {/* Public */}
            <Route path="/" element={<Index />} />
            <Route path="/auth" element={<Auth />} />
            {/* Shared links: public items open without an account (see src/pages/PublicPost.tsx) */}
            <Route path="/post/:postId" element={<PublicPost kind="post" />} />
            <Route path="/learning/:id" element={<PublicLearning />} />
            <Route path="/hackradar/:hackathonId" element={<PublicHackathon />} />
            <Route path="/short/:shortId" element={<PublicPost kind="short" />} />
            <Route path="/unauthorized" element={<Unauthorized />} />
            <Route path="/privacy" element={<PrivacyPolicy />} />
            <Route path="/terms" element={<TermsOfService />} />
            <Route path="/cookies" element={<CookiePolicy />} />
            <Route path="/data-protection" element={<DataProtection />} />
            <Route path="/acceptable-use" element={<AcceptableUse />} />
            <Route path="/about" element={<About />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="/careers" element={<Careers />} />
            <Route path="/partners" element={<Partners />} />
            <Route path="/press" element={<PressKit />} />
            <Route path="/pricing" element={<Pricing />} />
            <Route path="/help" element={<HelpCenter />} />
            <Route path="/docs" element={<Documentation />} />
            <Route path="/community" element={<Community />} />
            <Route path="/support" element={<Support />} />
            <Route path="/faqs" element={<FAQs />} />
            <Route path="/security" element={<Security />} />
            <Route path="/status" element={<Status />} />
            <Route path="/accessibility" element={<Accessibility />} />
            <Route path="/share/chat/:slug" element={<SharedChat />} />

            {/* Protected - All authenticated users */}
            <Route element={<ProtectedRoute />}>
              <Route path="/onboarding" element={<Onboarding />} />
              <Route path="/complete-profile" element={<CompleteProfile />} />
              <Route path="/dashboard" element={<DashboardLayout />}>
                <Route index element={<UserDashboard />} />
                <Route path="feed" element={<SocialFeed />} />
                <Route path="shorts" element={<Shorts />} />
                <Route path="search" element={<Search />} />
                <Route path="notifications" element={<Notifications />} />
                <Route path="network" element={<Network />} />
                <Route path="post/:postId" element={<PostView />} />
                <Route path="short/:shortId" element={<ShortView />} />
                <Route path="saved" element={<SavedPage />} />
                <Route path="profile" element={<ProfilePage />} />
                <Route path="profile/:handle" element={<ProfilePage />} />
                <Route path="user/:userId" element={<ProfilePage byId />} />
                <Route path="u/:username" element={<UsernameRedirect />} />
                <Route path="settings" element={<Settings />} />
                <Route path="feedback" element={<GiveFeedbackPage audience="student" />} />
                <Route path="my-feedback" element={<MyFeedbackPage audience="student" />} />
                <Route path="mentor/give-feedback" element={<GiveFeedbackPage audience="mentor" />} />
                <Route path="mentor/my-feedback" element={<MyFeedbackPage audience="mentor" />} />
                <Route path="ideas" element={<IdeasHub />} />
                <Route path="ideas/:ideaId" element={<IdeasHub />} />
                <Route path="my-ideas" element={<MyIdeas />} />
                <Route path="workspace/:ideaId" element={<IdeaWorkspace />} />
                <Route path="my-ideas/:ideaId" element={<IdeaWorkspace />} />
                <Route path="idea-explorer" element={<IdeaExplorer />} />

                {/* Contrivers AI Hub */}
                <Route path="ai" element={<ContriversAI />} />
                <Route path="ai/:moduleKey" element={<ContriversAI />} />
                <Route path="ai/:moduleKey/:conversationId" element={<ContriversAI />} />

                {/* Backwards-compatible redirects for the legacy AI routes */}
                <Route path="ai-mentor-legacy" element={<AIMentor />} />
                <Route path="strategy-builder-legacy" element={<StrategyBuilder />} />
                <Route path="mentors" element={<MentorsLayout />}>
                  <Route index element={<FindMentorPage />} />
                  <Route path="stories" element={<StoriesPage />} />
                  <Route path="sessions" element={<MyMentoringSessions />} />
                </Route>
                <Route path="mentors/stories/:id" element={<StoryDetailPage />} />
                <Route path="mentors/apply" element={<ApplyMentorPage />} />
                <Route path="mentors/activity" element={<Navigate to="/dashboard/mentors/sessions" replace />} />
                <Route path="session/:sessionId" element={<SessionPage />} />
                <Route path="hackathons" element={<Hackathons />} />
                <Route path="hackradar" element={<Hackathons />} />
                <Route path="teammate-posts" element={<MyTeammatePosts />} />
                <Route path="organizer" element={<OrganizerHome />} />
                <Route path="organizer/new" element={<SubmissionForm />} />
                <Route path="organizer/:id/edit" element={<SubmissionForm />} />
                <Route path="organizer/:id" element={<ManageEvent />} />
                <Route path="hackradar/:hackathonId" element={<HackathonDetail />} />
                <Route path="startups" element={<ComingSoon title="Startups" description="Startups isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="messages" element={<Messages />} />
                <Route path="ai-mentor" element={<Navigate to="/dashboard/ai/mentor" replace />} />
                <Route path="strategy-builder" element={<Navigate to="/dashboard/ai/strategy" replace />} />
                <Route path="pitch-feedback" element={<Navigate to="/dashboard/pitch-evaluation" replace />} />
                <Route path="jobs" element={<ComingSoon title="Jobs" description="Jobs isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="talents" element={<Talents />} />
                <Route path="investor-connect" element={<ComingSoon title="Investor Connect" description="The investor marketplace isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="investor/:investorId" element={<ComingSoon title="Investor Connect" description="The investor marketplace isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="pitch-deck-studio" element={<PitchDeckStudio />} />
                <Route path="pitch-evaluation" element={<PitchEvaluation />} />
                <Route path="learning" element={<LearningLayout />}>
                  <Route index element={<LearningHome />} />
                  <Route path="courses" element={<LearningBrowse kind="courses" />} />
                  <Route path="videos" element={<LearningBrowse kind="videos" />} />
                  <Route path="resources" element={<LearningBrowse kind="resources" />} />
                  <Route path="tests" element={<LearningBrowse kind="tests" />} />
                  <Route path="paths" element={<LearningBrowse kind="paths" />} />
                  <Route path="search" element={<LearningSearch />} />
                  <Route path="my" element={<Navigate to="/dashboard/learning/my/in-progress" replace />} />
                  <Route path="my/:section" element={<MyLearning />} />
                </Route>
                <Route path="learning/c/:id" element={<div className="mx-auto w-full max-w-7xl px-4 py-6"><LearningItem /></div>} />
                <Route path="learning/studio" element={<StudioHome />} />
                <Route path="learning/studio/new" element={<StudioEditor />} />
                <Route path="learning/studio/:id" element={<StudioEditor />} />
                <Route path="hackathon/:hackathonId" element={<HackathonDetail />} />
                <Route path="startup/:startupId" element={<ComingSoon title="Startups" description="Startups isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="talent/:talentId" element={<TalentProfile />} />
                <Route path="mentor/:mentorId" element={<MentorProfile />} />
                <Route path="job/:jobId" element={<ComingSoon title="Jobs" description="Jobs isn't part of the current version yet. It'll return in a future release." />} />

                {/* Investor — frozen for V1, see src/lib/featureFlags.ts */}
                <Route path="investor" element={<ComingSoon title="Investor Dashboard" description="The Investor Dashboard isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="investor/discover" element={<ComingSoon title="Investor Dashboard" description="The Investor Dashboard isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="investor/watchlist" element={<ComingSoon title="Investor Dashboard" description="The Investor Dashboard isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="investor/pipeline" element={<ComingSoon title="Investor Dashboard" description="The Investor Dashboard isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="investor/portfolio" element={<ComingSoon title="Investor Dashboard" description="The Investor Dashboard isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="investor/insights" element={<ComingSoon title="Investor Dashboard" description="The Investor Dashboard isn't part of the current version yet. It'll return in a future release." />} />

                {/* Mentor */}
                <Route element={<RequireMentor />}>
                  <Route path="mentor" element={<MentorDashboard />} />
                  <Route path="mentor/profile" element={<MentorAvailability />} />
                  <Route path="mentor/mentees" element={<Navigate to="/dashboard/mentor/requests" replace />} />
                  <Route path="mentor/sessions" element={<MentorSessions />} />
                  <Route path="mentor/feedback" element={<MentorFeedback />} />
                  <Route path="mentor/resources" element={<Navigate to="/dashboard/mentor" replace />} />
                  <Route path="mentor/requests" element={<MentorRequests />} />
                  <Route path="mentor/availability" element={<MentorCalendar />} />
                  <Route path="mentor/stories" element={<MyStories />} />
                  <Route path="mentor/stories/new" element={<MyStoryEditor />} />
                  <Route path="mentor/stories/:id/edit" element={<MyStoryEditor />} />
                </Route>

                {/* Founder — frozen for V1, see src/lib/featureFlags.ts */}
                <Route path="founder" element={<ComingSoon title="Founder Dashboard" description="The Founder Dashboard isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="founder/fundraising" element={<ComingSoon title="Founder Dashboard" description="The Founder Dashboard isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="founder/team" element={<ComingSoon title="Founder Dashboard" description="The Founder Dashboard isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="founder/analytics" element={<ComingSoon title="Founder Dashboard" description="The Founder Dashboard isn't part of the current version yet. It'll return in a future release." />} />
                <Route path="founder/tasks" element={<ComingSoon title="Founder Dashboard" description="The Founder Dashboard isn't part of the current version yet. It'll return in a future release." />} />
              </Route>
            </Route>

            {/* Admin only */}
            <Route element={<ProtectedRoute requiredRole="admin" />}>
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<AdminOverview />} />
                <Route path="users" element={<UserManagement />} />
                <Route path="approvals" element={<MentorApprovals />} />
                <Route path="approvals/:applicationId" element={<MentorApplicationReview />} />
                <Route path="startups" element={<Navigate to="/admin" replace />} />
                <Route path="hackathons" element={<HackathonManagement />} />
                <Route path="jobs" element={<Navigate to="/admin" replace />} />
                <Route path="talents" element={<TalentManagement />} />
                <Route path="activity" element={<ActivityLog />} />
                <Route path="analytics" element={<AdminAnalytics />} />
                <Route path="settings" element={<PlatformSettings />} />
                <Route path="ai-control" element={<AIControlPanel />} />
                <Route path="usage" element={<Navigate to="/admin/usage/rate-limiting" replace />} />
                <Route path="usage/rate-limiting" element={<RateLimiting />} />
                <Route path="usage/ai" element={<AIUsage />} />
                <Route path="usage/requests" element={<RequestLogs />} />
                <Route path="usage/policies" element={<UsagePolicies />} />
                <Route path="match-engine" element={<MatchEngineControl />} />
                <Route path="fraud" element={<FraudQuality />} />
                <Route path="access" element={<AdminAccess />} />
                <Route path="moderation" element={<Moderation />} />
                <Route path="success" element={<Navigate to="/admin" replace />} />
                <Route path="evolution" element={<Navigate to="/admin" replace />} />
                <Route path="broadcast" element={<Broadcast />} />
                <Route path="realtime" element={<Navigate to="/admin" replace />} />
                <Route path="hackradar-ingestion" element={<HackRadarIngestion />} />
                <Route path="learning" element={<LearningAdmin />} />
                <Route path="learning/review/:id" element={<AdminLearningReview />} />
                <Route path="feedback" element={<FeedbackCenter />} />
                <Route path="feedback/students" element={<FeedbackWorkspace audience="student" />} />
                <Route path="feedback/mentors" element={<FeedbackWorkspace audience="mentor" />} />
              </Route>
            </Route>

            <Route path="*" element={<NotFound />} />
          </Routes>
          </MaintenanceGate>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
    </ThemeProvider>
  </QueryClientProvider>
);

export default App;
