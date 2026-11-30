import { Search, Sun, Moon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { NetworkPopover } from "@/components/network/NetworkPopover";
import { NotificationBell } from "@/components/dashboard/NotificationBell";
import { useNavigate } from "react-router-dom";
import { useTheme } from "next-themes";

export function DashboardHeader() {
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();

  return (
    <header className="sticky top-0 z-40 border-b border-border/50 bg-background">
      <div className="flex h-16 items-center gap-4 px-6">
        {/* Sidebar Toggle */}
        <SidebarTrigger className="-ml-2 text-muted-foreground hover:text-foreground" />

        {/* Search */}
        <div className="hidden sm:flex flex-1 max-w-md">
          <div className="relative w-full">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search anything..."
              className="pl-10 bg-secondary/50 border-transparent hover:border-border focus:border-primary focus:bg-card transition-all"
              onClick={() => navigate("/dashboard/search")}
              readOnly
            />
          </div>
        </div>

        <div className="flex-1 sm:hidden" />

        {/* Right side actions */}
        <div className="flex items-center gap-3">
          {/* Mobile Search Button */}
          <Button 
            variant="ghost" 
            size="icon" 
            className="sm:hidden rounded-full"
            aria-label="Search"
            onClick={() => navigate("/dashboard/search")}
          >
            <Search className="h-5 w-5" />
          </Button>

          {/* Dark Mode Toggle */}
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full hover:bg-secondary"
            aria-label="Toggle theme"
            aria-pressed={theme !== "light"}
            title={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            <Sun className="h-5 w-5 text-muted-foreground rotate-0 scale-100 transition-transform dark:-rotate-90 dark:scale-0" />
            <Moon className="absolute h-5 w-5 text-muted-foreground rotate-90 scale-0 transition-transform dark:rotate-0 dark:scale-100" />
          </Button>

          {/* My Network: pending connection requests */}
          <NetworkPopover />

          {/* Notifications: mentions and other social activity (not messages, not connection requests). Scrolls on its own and reads only what was seen. */}
          <NotificationBell />

          {/* No user menu here: Profile, Settings and Sign out live in the sidebar footer. */}
        </div>
      </div>
    </header>
  );
}
