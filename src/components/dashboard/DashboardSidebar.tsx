import { BrandLockup } from "@/components/brand/Contrive8Logo";
import { Link, useLocation } from "react-router-dom";
import { Scale, LayoutDashboard, User, Settings, Lightbulb, Users, MessageSquare, LogOut, Play, Search, Home, Briefcase, UserCheck, Compass, FolderOpen, DollarSign, GraduationCap, Bookmark, BarChart3, Calendar, BookOpen, ClipboardList, TrendingUp, PieChart, Building2, HeartHandshake, Radar, PenSquare, Inbox, Settings2, MessageSquareHeart, Newspaper, BrainCircuit } from "lucide-react";
import { Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarFooter, useSidebar } from "@/components/ui/sidebar";
import { useIsMobile } from "@/hooks/use-mobile";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/contexts/AuthContext";
import { useUnreadMessages } from "@/hooks/useUnreadMessages";
import { formatBadge } from "@/lib/notificationRules";
import { useMyFeedback } from "@/hooks/usePlatformFeedback";
import { useMentorRequestBadge } from "@/hooks/useMentorRequestBadge";

interface NavItem {
  title: string;
  url: string;
  icon: React.ElementType;
  badge?: number;
}

const socialNavItems: NavItem[] = [
  { title: "Home", url: "/dashboard/feed", icon: Home },
  { title: "SeedShorts", url: "/dashboard/shorts", icon: Play },
  { title: "Search", url: "/dashboard/search", icon: Search },
  { title: "Messages", url: "/dashboard/messages", icon: MessageSquare },
];

const innovationNavItems: NavItem[] = [
  { title: "Dashboard", url: "/dashboard", icon: LayoutDashboard },
  { title: "Contrivers AI", url: "/dashboard/ai", icon: BrainCircuit },
  { title: "My Ideas", url: "/dashboard/my-ideas", icon: FolderOpen },
  { title: "Pitch Studio", url: "/dashboard/pitch-evaluation", icon: Scale },
  { title: "Ideas Hub", url: "/dashboard/ideas", icon: Lightbulb },
  { title: "Learnings", url: "/dashboard/learning", icon: GraduationCap },
];

// Jobs and Startups are frozen for Student/Innovator (see
// src/lib/featureFlags.ts) - hidden here, routes protected in App.tsx.
// Admin retains full access via /admin/jobs and /admin/startups.
const communityNavItems: NavItem[] = [
  { title: "Find Mentor", url: "/dashboard/mentors", icon: HeartHandshake },
  { title: "Talents", url: "/dashboard/talents", icon: UserCheck },
  { title: "HackRadar", url: "/dashboard/hackradar", icon: Radar },
];

const userNavItems: NavItem[] = [
  { title: "My Profile", url: "/dashboard/profile", icon: User },
  { title: "Give Feedback", url: "/dashboard/feedback", icon: MessageSquareHeart },
];

// Role-specific navs
const investorNavItems: NavItem[] = [
  { title: "Dashboard", url: "/dashboard/investor", icon: LayoutDashboard },
  { title: "Discover Startups", url: "/dashboard/investor/discover", icon: Compass },
  { title: "Watchlist", url: "/dashboard/investor/watchlist", icon: Bookmark },
  { title: "Deal Pipeline", url: "/dashboard/investor/pipeline", icon: BarChart3 },
  { title: "Messages", url: "/dashboard/messages", icon: MessageSquare },
  { title: "Portfolio", url: "/dashboard/investor/portfolio", icon: PieChart },
  { title: "Insights", url: "/dashboard/investor/insights", icon: TrendingUp },
  { title: "My Profile", url: "/dashboard/profile", icon: User },
];

// A mentor's whole menu: exactly these fourteen modules, in this order.
const mentorNavItems: NavItem[] = [
  { title: "Dashboard", url: "/dashboard/mentor", icon: LayoutDashboard },
  { title: "Profile", url: "/dashboard/mentor/profile", icon: User },
  { title: "Home", url: "/dashboard/feed", icon: Home },
  { title: "SeedShorts", url: "/dashboard/shorts", icon: Play },
  { title: "Search", url: "/dashboard/search", icon: Search },
  { title: "Messages", url: "/dashboard/messages", icon: MessageSquare },
  { title: "Mentees Requests", url: "/dashboard/mentor/requests", icon: Inbox },
  { title: "Sessions", url: "/dashboard/mentor/sessions", icon: Calendar },
  { title: "Feedback", url: "/dashboard/mentor/feedback", icon: ClipboardList },
  { title: "My Learning Content", url: "/dashboard/learning/studio", icon: PenSquare },
  { title: "My Stories & Experiences", url: "/dashboard/mentor/stories", icon: Newspaper },
  { title: "Find Mentor", url: "/dashboard/mentors", icon: HeartHandshake },
  { title: "Learnings", url: "/dashboard/learning", icon: GraduationCap },
  // The same Contrivers AI hub students use (one page, one set of conversations); not a second copy.
  { title: "Contrivers AI", url: "/dashboard/ai", icon: BrainCircuit },
];

const founderNavItems: NavItem[] = [
  { title: "Dashboard", url: "/dashboard/founder", icon: LayoutDashboard },
  { title: "My Startup", url: "/dashboard/startups", icon: Building2 },
  { title: "Fundraising", url: "/dashboard/founder/fundraising", icon: DollarSign },
  { title: "Team", url: "/dashboard/founder/team", icon: Users },
  { title: "Analytics", url: "/dashboard/founder/analytics", icon: BarChart3 },
  { title: "Mentorship", url: "/dashboard/mentors", icon: HeartHandshake },
  { title: "Messages", url: "/dashboard/messages", icon: MessageSquare },
  { title: "HackRadar", url: "/dashboard/hackradar", icon: Radar },
  { title: "Tasks", url: "/dashboard/founder/tasks", icon: ClipboardList },
  { title: "My Profile", url: "/dashboard/profile", icon: User },
];

// the item that carries the "admin replied" badge: Give Feedback for everyone else (My Feedback lives inside it), Feedback in the mentor menu
const isRequestsItem = (item: NavItem) => item.url === "/dashboard/mentor/requests";
const isFeedbackItem = (item: NavItem) => item.url === "/dashboard/feedback" || item.url === "/dashboard/mentor/feedback";
// pages that belong to a menu entry without being its own address (My Feedback is opened from Give Feedback)
const BELONGS_TO: Record<string, string[]> = { "/dashboard/feedback": ["/dashboard/my-feedback"], "/dashboard/mentor/feedback": ["/dashboard/mentor/give-feedback", "/dashboard/mentor/my-feedback"] };

export function DashboardSidebar() {
  const location = useLocation();
  const { state, setOpen, setOpenMobile } = useSidebar();
  const isMobile = useIsMobile();
  const { profile, role, signOut } = useAuth();
  const { unreadCount } = useUnreadMessages(); // unread MESSAGES (direct + group) - separate from the bell and My Network
  const messagesBadge = unreadCount > 0 ? formatBadge(unreadCount) : null;
  const collapsed = state === "collapsed";
  const { pendingUnread: unreadRequests } = useMentorRequestBadge(role === "mentor"); // real pending + unread request count from the database
  const unreadFeedback = (useMyFeedback(role === "mentor" ? "mentor" : "student").data ?? []).filter((f) => f.unread_reply).length; // admin replies not opened yet

  // Role-specific layout: replaces the default Innovation Hub + Community
  // sections. Investor and Startup are frozen for V1 (see
  // src/lib/featureFlags.ts) — investorNavItems/founderNavItems are kept
  // below (unused) rather than deleted, so re-enabling a role later is a
  // one-line change back to the ternary that used them.
  const roleNav: NavItem[] | null =
    role === "mentor" ? mentorNavItems
    : null;
  const roleLabel =
    role === "mentor" ? "Mentor"
    : null;

  const handleNavClick = () => {
    if (isMobile) setOpenMobile(false);
  };

  // The most specific menu entry wins, so "Mentor" isn't also lit up while a deeper page such as "Mentees Requests" is open.
  const allUrls = [...mentorNavItems, ...communityNavItems, ...innovationNavItems].map((i) => i.url);
  const isActive = (url: string) => {
    const path = location.pathname;
    if (url === "/dashboard") return path === url;
    if ((BELONGS_TO[url] ?? []).some((u) => path === u || path.startsWith(u + "/"))) return true;
    const matches = (u: string) => path === u || path.startsWith(u + "/");
    if (!matches(url)) return false;
    return !allUrls.some((other) => other.length > url.length && other.startsWith(url) && matches(other));
  };

  const getInitials = (name: string | null) => {
    if (!name) return "U";
    return name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2);
  };

  const renderNavItem = (item: NavItem) => (
    <SidebarMenuItem key={item.title}>
      <SidebarMenuButton
        asChild
        isActive={isActive(item.url)}
        tooltip={item.title}
        className={`mx-2 rounded-lg transition-all duration-200 ${isActive(item.url) ? "bg-sidebar-accent text-sidebar-primary" : "text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-accent/50"}`}
      >
        <Link to={item.url} onClick={handleNavClick} className="flex items-center gap-3 px-3 py-2.5">
          <div className="relative">
            <item.icon className={`h-5 w-5 ${isActive(item.url) ? "text-sidebar-primary" : ""}`} />
            {item.title === "Messages" && messagesBadge && collapsed && (
              <span data-testid="messages-badge-collapsed" aria-label={`${unreadCount} unread ${unreadCount === 1 ? "message" : "messages"}`}
                className="absolute -top-1 -right-[2px] flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-primary-foreground ring-2 ring-sidebar">{messagesBadge}</span>
            )}
            {((isFeedbackItem(item) && unreadFeedback > 0) || (isRequestsItem(item) && unreadRequests > 0)) && (
              <span className="absolute -top-1 -right-1 w-2 h-2 bg-primary rounded-full" />
            )}
          </div>
          <span className="font-medium flex-1">{item.title}</span>
          {!collapsed && isFeedbackItem(item) && unreadFeedback > 0 && (
            <Badge variant="secondary" className="bg-primary text-primary-foreground text-xs px-1.5 py-0" aria-label={`${unreadFeedback} unread ${unreadFeedback === 1 ? "reply" : "replies"}`}>{unreadFeedback}</Badge>
          )}
          {!collapsed && isRequestsItem(item) && unreadRequests > 0 && (
            <Badge variant="secondary" className="bg-primary text-primary-foreground text-xs px-1.5 py-0" data-testid="requests-badge"
              aria-label={`${unreadRequests} new ${unreadRequests === 1 ? "request" : "requests"}`}>{unreadRequests > 99 ? "99+" : unreadRequests}</Badge>
          )}
          {!collapsed && item.title === "Messages" && messagesBadge && (
            <Badge variant="secondary" data-testid="messages-badge" className="bg-primary text-primary-foreground text-xs px-1.5 py-0"
              aria-label={`${unreadCount} unread ${unreadCount === 1 ? "message" : "messages"}`}>
              {messagesBadge}
            </Badge>
          )}
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );

  return (
    <Sidebar collapsible="icon" className="border-r border-sidebar-border">
      <SidebarContent className="bg-sidebar">
        {/* Brand: the same lockup as the admin sidebar; collapsed, only the logo */}
        <BrandLockup collapsed={collapsed} />

        {/* Social (a mentor's menu is one list that already includes these) */}
        {!roleNav && <SidebarGroup className="mt-2">
          {!collapsed && (
            <SidebarGroupLabel className="text-sidebar-foreground/50 text-xs uppercase tracking-wider px-4">
              Social
            </SidebarGroupLabel>
          )}
          <SidebarGroupContent className="mt-2">
            <SidebarMenu>{socialNavItems.map(renderNavItem)}</SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>}

        {roleNav ? (
          <SidebarGroup className="mt-4">
            {!collapsed && (
              <SidebarGroupLabel className="text-sidebar-foreground/50 text-xs uppercase tracking-wider px-4">
                {roleLabel}
              </SidebarGroupLabel>
            )}
            <SidebarGroupContent className="mt-2">
              <SidebarMenu>{roleNav.map(renderNavItem)}</SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ) : (
          <>
            {/* Innovation Hub */}
            <SidebarGroup className="mt-4">
              {!collapsed && (
                <SidebarGroupLabel className="text-sidebar-foreground/50 text-xs uppercase tracking-wider px-4">
                  Innovation Hub
                </SidebarGroupLabel>
              )}
              <SidebarGroupContent className="mt-2">
                <SidebarMenu>{innovationNavItems.map(renderNavItem)}</SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>

            {/* Community */}
            <SidebarGroup className="mt-4">
              {!collapsed && (
                <SidebarGroupLabel className="text-sidebar-foreground/50 text-xs uppercase tracking-wider px-4">
                  Community
                </SidebarGroupLabel>
              )}
              <SidebarGroupContent className="mt-2">
                <SidebarMenu>{communityNavItems.map(renderNavItem)}</SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>

            {/* User */}
            <SidebarGroup className="mt-4">
              {!collapsed && (
                <SidebarGroupLabel className="text-sidebar-foreground/50 text-xs uppercase tracking-wider px-4">
                  User
                </SidebarGroupLabel>
              )}
              <SidebarGroupContent className="mt-2">
                <SidebarMenu>{userNavItems.map(renderNavItem)}</SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </>
        )}

        {/* Settings */}
        <SidebarGroup className="mt-auto">
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={isActive("/dashboard/settings")}
                  tooltip="Settings"
                  className={`mx-2 rounded-lg transition-all duration-200 ${isActive("/dashboard/settings") ? "bg-sidebar-accent text-sidebar-primary" : "text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-accent/50"}`}
                >
                  <Link to="/dashboard/settings" onClick={handleNavClick} className="flex items-center gap-3 px-3 py-2.5">
                    <Settings className={`h-5 w-5 ${isActive("/dashboard/settings") ? "text-sidebar-primary" : ""}`} />
                    <span className="font-medium">Settings</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      {/* Footer */}
      <SidebarFooter className="border-t border-sidebar-border/50 bg-sidebar/80 p-4">
        <div className={`flex items-center gap-3 ${collapsed ? "justify-center" : ""}`}>
          <Link to="/dashboard/profile" onClick={handleNavClick} className="flex items-center gap-3 min-w-0 flex-1 hover:opacity-80 transition-opacity">
            <Avatar className="h-10 w-10 shrink-0 ring-2 ring-sidebar-accent">
              <AvatarImage src={profile?.avatar_url || undefined} />
              <AvatarFallback className="bg-sidebar-primary text-sidebar-primary-foreground text-sm font-medium">
                {getInitials(profile?.full_name)}
              </AvatarFallback>
            </Avatar>
            {!collapsed && (
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-sidebar-foreground truncate">
                  {profile?.full_name || "User"}
                </p>
                <p className="text-xs text-sidebar-foreground/60 capitalize truncate flex items-center gap-1">
                  <BrainCircuit className="h-3 w-3" />
                  {role || "Member"}
                </p>
              </div>
            )}
          </Link>
          {!collapsed && (
            <Button variant="ghost" size="icon" onClick={signOut} aria-label="Sign out" className="shrink-0 text-sidebar-foreground/60 hover:text-sidebar-foreground hover:bg-sidebar-accent rounded-lg">
              <LogOut className="h-4 w-4" />
            </Button>
          )}
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
