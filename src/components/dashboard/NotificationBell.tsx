import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { Bell, Loader2 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CountBadge } from "@/components/network/CountBadge";
import { useBellFeed } from "@/hooks/useBellFeed";
import { useSeenTracker } from "@/hooks/useSeenTracker";
import { useNotificationNavigation } from "@/hooks/useNotificationNavigation";
import { cn } from "@/lib/utils";

const initials = (name: string | null) => (name ? name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2) : "U");

/** The list inside the open panel. Mounted only while the panel is open, so nothing is "seen" while it is closed. */
function BellList({ feed }: { feed: ReturnType<typeof useBellFeed> }) {
  const listRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const openNotification = useNotificationNavigation(feed.markAsRead);
  const { notifications, isLoading, isError, hasMore, isFetchingMore } = feed;

  // a notification counts as read only once it has really been in view
  useSeenTracker({ root: listRef, version: notifications.map((n) => n.id).join(","), onSeen: feed.markSeen });

  // load the next page when the end of the list is reached
  useEffect(() => {
    const end = endRef.current; const root = listRef.current;
    if (!end || !root || !hasMore || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) feed.loadMore(); }, { root, rootMargin: "120px" });
    io.observe(end);
    return () => io.disconnect();
  }, [hasMore, notifications.length]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={listRef} data-testid="bell-list" className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-label="Unseen notifications">
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" />Loading notifications…</div>
      ) : isError && notifications.length === 0 ? (
        <div className="p-6 text-center text-sm" role="alert">
          <p className="text-muted-foreground">We couldn't load your notifications.</p>
          <Button size="sm" variant="outline" className="mt-3" onClick={() => feed.refetch()}>Try again</Button>
        </div>
      ) : notifications.length === 0 ? (
        <div className="p-6 text-center text-sm text-muted-foreground"><Bell className="mx-auto mb-2 h-8 w-8 opacity-50" />You're all caught up.</div>
      ) : (
        <>
          {notifications.map((n) => (
            <DropdownMenuItem
              key={n.id}
              data-seen-id={n.is_read ? undefined : n.id}
              className={cn("flex cursor-pointer items-start gap-3 rounded-none p-3", !n.is_read && "bg-primary/5")}
              onClick={() => openNotification(n)}
            >
              <Avatar className="h-9 w-9 shrink-0">
                <AvatarImage src={n.actor?.avatar_url || undefined} />
                <AvatarFallback className="bg-primary/10 text-xs text-primary">{initials(n.actor?.full_name ?? null)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="text-sm leading-snug">
                  <span className="font-semibold">{n.actor?.full_name || "Someone"}</span>{" "}
                  <span className="text-muted-foreground">{n.message || n.title}</span>
                </p>
                {n.snippet && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">“{n.snippet}”</p>}
                <p className="mt-1 text-xs text-muted-foreground">{formatDistanceToNow(new Date(n.created_at), { addSuffix: true })}</p>
              </div>
              {!n.is_read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
            </DropdownMenuItem>
          ))}
          <div ref={endRef} />
          {isFetchingMore && <div className="flex justify-center p-3 text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" /><span className="sr-only">Loading more</span></div>}
          {hasMore && !isFetchingMore && (
            <div className="p-2 text-center"><Button size="sm" variant="ghost" onClick={() => feed.loadMore()}>{isError ? "Couldn't load more - try again" : "Load more"}</Button></div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * The bell and its panel. The header (title and unread count) and the footer link stay put while the list in between scrolls on its own;
 * the panel never grows taller than the screen.
 */
export function NotificationBell() {
  const feed = useBellFeed();
  const { unreadCount } = feed;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative rounded-full hover:bg-secondary"
          aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}>
          <Bell className="h-5 w-5 text-muted-foreground" />
          <CountBadge count={unreadCount} label="unread notifications" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8}
        className="flex w-[min(22rem,calc(100vw-1.5rem))] flex-col overflow-hidden p-0 shadow-lg max-h-[min(34rem,var(--radix-dropdown-menu-content-available-height,34rem))]">
        <div className="flex shrink-0 items-center justify-between border-b px-3 py-2.5">
          <span className="text-sm font-semibold">Notifications</span>
          <span className="text-xs text-muted-foreground" aria-live="polite">{unreadCount > 0 ? `${unreadCount} unread` : "You're all caught up."}</span>
        </div>
        <BellList feed={feed} />
        <div className="shrink-0 border-t">
          <DropdownMenuItem asChild className="cursor-pointer justify-center rounded-none py-2.5">
            <Link to="/dashboard/notifications" className="text-sm font-medium text-primary">View all notifications</Link>
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
