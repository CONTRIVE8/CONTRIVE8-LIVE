import { motion } from "framer-motion";
import { Lightbulb, Users, Trophy, Rocket, ArrowRight, Target, TrendingUp, Bookmark, Briefcase, Loader2, Compass, FolderOpen, Bot, Presentation, CheckCircle, Star, MapPin, GraduationCap, Code, BrainCircuit } from "lucide-react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { StatsCard } from "@/components/dashboard/StatsCard";
import { AIAssistantCard } from "@/components/dashboard/AIAssistantCard";
import { UpcomingHackathonsCard } from "@/components/dashboard/UpcomingHackathonsCard";
import { QuickTips } from "@/components/dashboard/QuickTips";
import { MyFeedbackPreview } from "@/components/feedback/MyFeedbackPanel";
import { useAuth } from "@/contexts/AuthContext";
import { useConnections } from "@/hooks/useConnections";
import { useHackathons } from "@/hooks/useHackathons";
import { useSavedPosts } from "@/hooks/useSavedPosts";
import { useIdeaWorkspaces } from "@/hooks/useIdeaWorkspace";
import { useMentorDirectory, useStudentOverview } from "@/hooks/useMentorPlatform";
import { ratingText } from "@/lib/mentorPlatform";
import { format } from "date-fns";

const quickActions = [
  { title: "Explore Ideas", description: "AI-powered idea intelligence", icon: Compass, href: "/dashboard/idea-explorer", color: "from-primary to-primary" },
  { title: "My Ideas", description: "Manage your idea workspaces", icon: FolderOpen, href: "/dashboard/my-ideas", color: "from-primary to-primary" },
  { title: "AI Mentor", description: "Get AI guidance", icon: Bot, href: "/dashboard/ai-mentor", color: "from-success to-primary" },
  { title: "Pitch Feedback", description: "Improve your pitch", icon: Presentation, href: "/dashboard/pitch-feedback", color: "from-primary to-primary" },
  { title: "Ideas Hub", description: "Browse trending ideas", icon: Lightbulb, href: "/dashboard/ideas", color: "from-warning to-warning" },
  { title: "Join Hackathon", description: "Compete and collaborate", icon: Trophy, href: "/dashboard/hackathons", color: "from-primary to-primary" },
];

const STAGE_LABELS: Record<string, string> = {
  idea: "Idea", validation: "Validation", mvp: "MVP", pitch: "Pitch", launch: "Launch",
};

export default function UserDashboard() {
  const { profile } = useAuth();
  const { connections } = useConnections();
  const { myRegistrations } = useHackathons();
  const { savedPosts, savedShorts } = useSavedPosts();
  const { workspaces, isLoading: workspacesLoading } = useIdeaWorkspaces();
  const directory = useMentorDirectory({ q: "", expertise: "all", sort: "rating", onlyOpen: false, page: 0, pageSize: 3 });
  const mentorOverview = useStudentOverview();

  const featuredMentors = directory.data?.items ?? [];

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
  };

  const calculateProfileCompletion = () => {
    if (!profile) return 0;
    const fields = [profile.full_name, profile.bio, profile.location, profile.website, profile.linkedin_url, profile.avatar_url];
    return Math.round((fields.filter(Boolean).length / fields.length) * 100);
  };

  const activeWorkspaces = workspaces.slice(0, 3);

  return (
    <div className="space-y-8">
      {/* Welcome */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
        <Card className="bg-card border-border/50 overflow-hidden relative">
          <CardContent className="p-8 relative">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-2">
                <h1 className="text-3xl sm:text-4xl font-bold text-foreground">
                  {getGreeting()}, {profile?.full_name?.split(" ")[0] || "there"}
                </h1>
                <p className="text-lg text-muted-foreground">
                  Here's what's happening with your innovation journey today.
                </p>
              </div>
              <div className="flex gap-3">
                <Button asChild variant="outline" className="hover:bg-primary/5">
                  <Link to="/dashboard/idea-explorer"><Compass className="mr-2 h-4 w-4" />Explore</Link>
                </Button>
                <Button asChild className="bg-primary text-primary-foreground shadow-lg">
                  <Link to="/dashboard/my-ideas"><BrainCircuit className="mr-2 h-5 w-5" />Create Idea</Link>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </motion.div>

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatsCard title="My Ideas" value={workspacesLoading ? 0 : workspaces.length} icon={FolderOpen} iconColor="from-warning/20 to-warning/10" delay={0.1} />
        <StatsCard title="Connections" value={connections.length} icon={Users} iconColor="from-success/20 to-success/10" delay={0.2} />
        <StatsCard title="Hackathons Joined" value={myRegistrations.length} icon={Trophy} iconColor="from-primary/20 to-primary/10" delay={0.3} />
        <StatsCard title="Saved Items" value={savedPosts.length + savedShorts.length} icon={Bookmark} iconColor="from-clay/20 to-clay/10" delay={0.4} />
      </div>

      {/* Current Idea Progress */}
      {activeWorkspaces.length > 0 && (
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 }}>
          <Card className="bg-card border-border/50">
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2"><TrendingUp className="h-5 w-5 text-primary" />Current Ideas</CardTitle>
                <CardDescription>Your active idea workspaces</CardDescription>
              </div>
              <Button asChild variant="ghost" size="sm"><Link to="/dashboard/my-ideas">View All<ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
            </CardHeader>
            <CardContent className="space-y-3">
              {activeWorkspaces.map((ws) => (
                <Link key={ws.id} to={`/dashboard/workspace/${ws.id}`} className="flex items-center gap-4 p-4 rounded-md bg-secondary/30 hover:bg-secondary/50 transition-colors">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-foreground truncate">{ws.idea_name}</p>
                    <div className="flex items-center gap-2 mt-1">
                      <Badge variant="outline" className="text-xs">{STAGE_LABELS[ws.stage] || ws.stage}</Badge>
                      <span className="text-xs text-muted-foreground">{ws.domain}</span>
                    </div>
                  </div>
                  <div className="w-24 space-y-1">
                    <Progress value={ws.progress_percent} className="h-1.5" />
                    <p className="text-xs text-muted-foreground text-right">{ws.progress_percent}%</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground" />
                </Link>
              ))}
            </CardContent>
          </Card>
        </motion.div>
      )}

      <UpcomingHackathonsCard delay={0.28} />

      {/* Opportunities Section */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
        <div className="space-y-6">
          {/* Featured Mentors */}
          {featuredMentors.length > 0 && (
            <Card className="bg-card border-border/50">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2"><GraduationCap className="h-5 w-5 text-primary" />Featured Mentors</CardTitle>
                  <CardDescription>{mentorOverview.data ? `${mentorOverview.data.active_mentors} active mentor${mentorOverview.data.active_mentors === 1 ? "" : "s"} · ${mentorOverview.data.open_requests} open request${mentorOverview.data.open_requests === 1 ? "" : "s"} · ${mentorOverview.data.upcoming_sessions} upcoming session${mentorOverview.data.upcoming_sessions === 1 ? "" : "s"}` : "Get guidance from experienced professionals"}</CardDescription>
                </div>
                <Button asChild variant="ghost" size="sm"><Link to="/dashboard/mentors">View All<ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
              </CardHeader>
              <CardContent>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {featuredMentors.map((mentor) => (
                    <Link key={mentor.id} to={`/dashboard/mentor/${mentor.id}`} className="group p-4 rounded-md border border-border/50 bg-card/50 hover:bg-secondary/50 hover:border-primary/30 transition-all">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold text-sm">
                          {mentor.name.charAt(0)}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-sm text-foreground truncate group-hover:text-primary transition-colors">{mentor.name}</p>
                          <p className="text-xs text-muted-foreground truncate">{mentor.headline}</p>
                          <div className="flex items-center gap-1 mt-2">
                            <Star className="h-3 w-3 fill-warning text-warning" />
                            <span className="text-xs text-muted-foreground">{ratingText(mentor.rating, mentor.total_reviews)}</span>
                          </div>
                          <div className="flex flex-wrap gap-1 mt-2">
                            {mentor.expertise.slice(0, 2).map((exp) => (
                              <Badge key={exp} variant="secondary" className="text-[10px] px-1.5 py-0">{exp}</Badge>
                            ))}
                          </div>
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </motion.div>

      {/* AI Assistant */}
      <AIAssistantCard delay={0.35} />

      {/* Quick Actions + Profile */}
      <div className="grid gap-6 lg:grid-cols-3">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }} className="lg:col-span-2">
          <Card className="bg-card border-border/50">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Target className="h-5 w-5 text-primary" />Quick Actions</CardTitle>
              <CardDescription>Jump right into your next step</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {quickActions.map((action) => {
                  const Icon = action.icon;
                  return (
                    <Link key={action.title} to={action.href} className="group flex items-start gap-3 p-3 rounded-md border border-border/50 bg-card/50 hover:bg-secondary/50 hover:border-primary/30 transition-all">
                      <div className={`p-2.5 rounded-md ${action.color} shadow-lg`}>
                        <Icon className="h-4 w-4 text-white" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-sm text-foreground group-hover:text-primary transition-colors">{action.title}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">{action.description}</p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </motion.div>

        <div className="space-y-6">
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5 }}>
            <Card className="bg-card border-border/50">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Profile Completion</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Progress</span>
                    <span className="font-semibold">{calculateProfileCompletion()}%</span>
                  </div>
                  <Progress value={calculateProfileCompletion()} className="h-2" />
                </div>
                <Button asChild variant="outline" className="w-full">
                  <Link to="/dashboard/profile">Complete Profile<ArrowRight className="ml-2 h-4 w-4" /></Link>
                </Button>
              </CardContent>
            </Card>
          </motion.div>
          <QuickTips delay={0.6} />
          <MyFeedbackPreview audience="student" />
        </div>
      </div>
    </div>
  );
}
