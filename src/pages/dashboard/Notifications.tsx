import { profilePath } from "@/lib/profileRules";
import { motion } from "framer-motion";
import { formatDistanceToNow, isToday, isThisWeek } from "date-fns";
import { Bell, Heart, MessageCircle, CheckCheck, Trash2, Loader2, Repeat2, Radar, GraduationCap, MessageSquareHeart, Users, CheckSquare } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useNotifications, Notification } from "@/hooks/useNotifications";
import { useNotificationNavigation } from "@/hooks/useNotificationNavigation";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";

const iconMap: Record<string, React.ComponentType<{ className?: string }>> = {
  like: Heart,
  comment: MessageCircle,
  subscribe: Bell,
  mention: MessageCircle,
  repost: Repeat2,
  hackradar: Radar,
  learning: GraduationCap,
  feedback_reply: MessageSquareHeart,
  workspace_invite: Users,
  workspace_activity: Users,
  workspace_task: CheckSquare,
};

const iconColors: Record<string, string> = {
  like: "bg-destructive/10 text-destructive",
  comment: "bg-primary/10 text-primary",
  subscribe: "bg-primary/10 text-primary",
  mention: "bg-primary/10 text-primary",
  repost: "bg-success/10 text-success",
  hackradar: "bg-primary/10 text-primary",
  learning: "bg-primary/10 text-primary",
  feedback_reply: "bg-primary/10 text-primary",
  workspace_invite: "bg-primary/10 text-primary",
  workspace_activity: "bg-primary/10 text-primary",
  workspace_task: "bg-warning/10 text-warning",
};

export default function Notifications() {
  const { notifications, isLoading, unreadCount, markAsRead, markAllAsRead, deleteNotification } = useNotifications();
  const openNotification = useNotificationNavigation(markAsRead);

  const getInitials = (name: string | null) => {
    if (!name) return "U";
    return name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);
  };

  // Group notifications by time
  const groupedNotifications = {
    today: notifications.filter(n => isToday(new Date(n.created_at))),
    thisWeek: notifications.filter(n => !isToday(new Date(n.created_at)) && isThisWeek(new Date(n.created_at))),
    earlier: notifications.filter(n => !isToday(new Date(n.created_at)) && !isThisWeek(new Date(n.created_at))),
  };

  const renderNotification = (notification: Notification) => {
    const Icon = iconMap[notification.type] || Bell;
    const iconColor = iconColors[notification.type] || "bg-muted text-muted-foreground";

    return (
      <div
        key={notification.id}
        className={cn(
          "flex items-start gap-3 p-4 hover:bg-secondary/30 transition-colors",
          !notification.is_read && "bg-primary/5"
        )}
      >
        <Link to={notification.actor_id ? profilePath({ id: notification.actor_id, username: notification.actor?.username }) : "#"}>
          <Avatar className="h-10 w-10">
            <AvatarImage src={notification.actor?.avatar_url || undefined} />
            <AvatarFallback className="bg-primary/10 text-primary">
              {getInitials(notification.actor?.full_name)}
            </AvatarFallback>
          </Avatar>
        </Link>
        <div className="flex-1 min-w-0">
          <button
            type="button"
            onClick={() => openNotification(notification)}
            className="block w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
          >
            <p className="text-sm">
              <span className="font-semibold">{notification.actor?.full_name || "Someone"}</span>{" "}
              <span className="text-muted-foreground">{notification.message || notification.title}</span>
            </p>
            {notification.snippet && <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">“{notification.snippet}”</p>}
            <p className="text-xs text-muted-foreground mt-1">
              {formatDistanceToNow(new Date(notification.created_at), { addSuffix: true })}
            </p>
          </button>
        </div>
        <div className="flex items-center gap-2">
          <div className={cn("p-2 rounded-full", iconColor)}>
            <Icon className="h-4 w-4" />
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-destructive"
            onClick={() => deleteNotification.mutate(notification.id)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  };

  const renderGroup = (title: string, items: Notification[]) => {
    if (items.length === 0) return null;
    
    return (
      <div key={title}>
        <div className="px-4 py-2 bg-muted/50">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            {title}
          </p>
        </div>
        <div className="divide-y divide-border/50">
          {items.map(renderNotification)}
        </div>
      </div>
    );
  };

  if (isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
        <Card className="bg-card/80 border-border/50 overflow-hidden">
          <CardHeader className="flex flex-row items-center justify-between pb-4 border-b">
            <CardTitle className="flex items-center gap-2">
              <Bell className="h-5 w-5 text-primary" />
              Notifications
              {unreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-primary text-primary-foreground text-xs">
                  {unreadCount}
                </span>
              )}
            </CardTitle>
            {unreadCount > 0 && (
              <Button variant="ghost" size="sm" onClick={() => markAllAsRead.mutate()}>
                <CheckCheck className="h-4 w-4 mr-1" />
                Mark all read
              </Button>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {notifications.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">
                <Bell className="h-12 w-12 mx-auto mb-3 opacity-50" />
                <p className="font-medium">You're all caught up.</p>
                <p className="text-sm mt-1">Mentions and activity on your posts will show up here.</p>
              </div>
            ) : (
              <div>
                {renderGroup("Today", groupedNotifications.today)}
                {renderGroup("This Week", groupedNotifications.thisWeek)}
                {renderGroup("Earlier", groupedNotifications.earlier)}
              </div>
            )}
          </CardContent>
        </Card>
      </motion.div>
    </div>
  );
}
