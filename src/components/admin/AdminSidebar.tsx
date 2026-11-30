import { BrandLockup } from "@/components/brand/Contrive8Logo";
import { Link, useLocation } from "react-router-dom";
import {
  LayoutDashboard, Users, BarChart3, CheckCircle,
  LogOut, AlertTriangle, Settings, Activity, Trophy,
  UserCheck, Brain, Link2, ShieldAlert, Megaphone, Radar, GraduationCap, MessageSquareHeart, ShieldCheck, Gavel, Gauge, ScrollText, SlidersHorizontal, type LucideIcon,
} from "lucide-react";
import {
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent,
  SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem,
  SidebarFooter, useSidebar,
} from "@/components/ui/sidebar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { usePendingCounts } from "@/hooks/useAdmin";

interface NavItem { title: string; url: string; icon: LucideIcon; badge?: number }
interface NavGroup { label: string; items: NavItem[] }

/** Menu groups. Badge numbers are real counts from the database (nothing is shown when the count is 0 or unknown). */
export function buildAdminNav(counts?: { mentor_applications: number; reports: number; feedback?: number; hackathons?: number }): NavGroup[] {
  return [
    { label: "Overview", items: [{ title: "Overview", url: "/admin", icon: LayoutDashboard }] },
    { label: "People & access", items: [
      { title: "User Management", url: "/admin/users", icon: Users },
      { title: "Admin Access", url: "/admin/access", icon: ShieldCheck },
      { title: "Mentor Approvals", url: "/admin/approvals", icon: CheckCircle, badge: counts?.mentor_applications ?? 0 },
      { title: "Feedback Center", url: "/admin/feedback", icon: MessageSquareHeart, badge: counts?.feedback ?? 0 },
    ] },
    { label: "Content", items: [
      { title: "Talents", url: "/admin/talents", icon: UserCheck },
      { title: "Hackathons", url: "/admin/hackathons", icon: Trophy, badge: counts?.hackathons ?? 0 },
      { title: "HackRadar Ingestion", url: "/admin/hackradar-ingestion", icon: Radar },
      { title: "Learning", url: "/admin/learning", icon: GraduationCap },
    ] },
    { label: "Trust & safety", items: [
      { title: "Moderation", url: "/admin/moderation", icon: Gavel },
      { title: "Fraud & Quality", url: "/admin/fraud", icon: ShieldAlert, badge: counts?.reports ?? 0 },
      { title: "Activity Log", url: "/admin/activity", icon: Activity },
    ] },
    { label: "Insights", items: [
      { title: "Analytics", url: "/admin/analytics", icon: BarChart3 },
    ] },
    { label: "AI & communication", items: [
      { title: "AI Control", url: "/admin/ai-control", icon: Brain },
      { title: "Match Engine", url: "/admin/match-engine", icon: Link2 },
      { title: "Broadcast", url: "/admin/broadcast", icon: Megaphone },
    ] },
    { label: "AI & Platform Usage", items: [
      { title: "Rate Limiting", url: "/admin/usage/rate-limiting", icon: Gauge },
      { title: "AI Usage", url: "/admin/usage/ai", icon: Brain },
      { title: "Request Logs", url: "/admin/usage/requests", icon: ScrollText },
      { title: "Usage Policies", url: "/admin/usage/policies", icon: SlidersHorizontal },
    ] },
    { label: "System", items: [{ title: "Settings", url: "/admin/settings", icon: Settings }] },
  ];
}

export function AdminSidebar() {
  const location = useLocation();
  const { state } = useSidebar();
  const { profile, signOut } = useAuth();
  const { data: counts } = usePendingCounts();
  const collapsed = state === "collapsed";
  const groups = buildAdminNav(counts);

  const isActive = (url: string) => {
    if (url === "/admin") return location.pathname === url;
    return location.pathname.startsWith(url);
  };

  const getInitials = (name: string | null) => {
    if (!name) return "A";
    return name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);
  };

  return (
    <Sidebar collapsible="icon" className="border-r border-sidebar-border">
      <SidebarContent className="bg-sidebar">
        <BrandLockup collapsed={collapsed} subtitle="Admin · Platform Control" />

        {groups.map((group) => (
          <SidebarGroup key={group.label} className="mt-2 first:mt-0">
            {!collapsed && (
              <SidebarGroupLabel className="text-sidebar-foreground/50 text-xs uppercase tracking-wider px-4">{group.label}</SidebarGroupLabel>
            )}
            <SidebarGroupContent className="mt-1">
              <SidebarMenu>
                {group.items.map((item) => (
                  <SidebarMenuItem key={item.url}>
                    <SidebarMenuButton
                      asChild
                      isActive={isActive(item.url)}
                      tooltip={item.badge ? `${item.title} (${item.badge})` : item.title}
                      className={`mx-2 rounded-lg transition-all duration-200 ${
                        isActive(item.url) ? "bg-destructive/20 text-destructive" : "text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-accent/50"
                      }`}
                    >
                      <Link to={item.url} aria-current={isActive(item.url) ? "page" : undefined} className="flex items-center gap-3 px-3 py-2.5">
                        <item.icon className={`h-5 w-5 shrink-0 ${isActive(item.url) ? "text-destructive" : ""}`} />
                        <span className="font-medium flex-1">{item.title}</span>
                        {!!item.badge && item.badge > 0 && (
                          <span aria-label={`${item.badge} waiting`} className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive text-[10px] font-bold text-primary-foreground px-1.5">
                            {item.badge > 99 ? "99+" : item.badge}
                          </span>
                        )}
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border/50 bg-sidebar/80 p-4">
        <div className={`flex items-center gap-3 ${collapsed ? "justify-center" : ""}`}>
          <Avatar className="h-10 w-10 shrink-0 ring-2 ring-destructive/30">
            <AvatarImage src={profile?.avatar_url || undefined} />
            <AvatarFallback className="bg-destructive text-primary-foreground text-sm font-medium">
              {getInitials(profile?.full_name)}
            </AvatarFallback>
          </Avatar>
          {!collapsed && (
            <>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-sidebar-foreground truncate">
                  {profile?.full_name || "Admin"}
                </p>
                <p className="text-xs text-destructive/80 flex items-center gap-1">
                  <AlertTriangle className="h-3 w-3" />
                  Administrator
                </p>
              </div>
              <Button variant="ghost" size="icon" onClick={signOut} className="shrink-0 text-sidebar-foreground/60 hover:text-sidebar-foreground hover:bg-sidebar-accent rounded-lg">
                <LogOut className="h-4 w-4" />
              </Button>
            </>
          )}
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
