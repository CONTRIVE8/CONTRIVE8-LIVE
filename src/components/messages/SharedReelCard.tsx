import { Link } from "react-router-dom";
import { Play, Clapperboard, FileX, RefreshCw } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useSharedReel } from "@/hooks/useSharedReels";
import { reelPath, safeImageUrl, type ReelRef } from "@/lib/sharedContent";

const initials = (n: string | null) => (n || "U").split(" ").map((x) => x[0]).join("").toUpperCase().slice(0, 2);

/**
 * A shared SeedShort inside a chat bubble: a compact vertical poster (never the video itself: nothing is preloaded),
 * creator, caption, play icon, "SeedShorts" label. The whole card opens the real SeedShort page.
 * `ref === null` with `unavailable` means the message says "a reel was shared" but the original was deleted.
 */
export function SharedReelCard({ reel, unavailable = false, isOwn = false }: { reel: ReelRef | null; unavailable?: boolean; isOwn?: boolean }) {
  const q = useSharedReel(reel);
  const frame = "w-48 sm:w-52 max-w-full";

  if (!reel || unavailable) return <Unavailable isOwn={isOwn} />;
  if (q.isLoading) return <Skeleton className={cn(frame, "aspect-[9/16] rounded-lg")} aria-busy="true" aria-label="Loading shared reel" />;
  if (q.isError) {
    return (
      <button type="button" onClick={() => q.refetch()} className={cn(frame, "flex aspect-[9/16] flex-col items-center justify-center gap-2 rounded-lg border border-border/60 bg-background/40 p-3 text-xs text-muted-foreground")}>
        <RefreshCw className="h-5 w-5" />Couldn't load this reel. Tap to retry
      </button>
    );
  }
  if (!q.data) return <Unavailable isOwn={isOwn} />;

  const r = q.data;
  const thumb = safeImageUrl(r.thumbnail_url);
  const title = r.title?.trim() || "SeedShort";
  return (
    <Link to={reelPath(reel)} aria-label={`Open SeedShort by ${r.creator_name || "a member"}: ${title}`}
      className={cn(frame, "group relative block aspect-[9/16] overflow-hidden rounded-lg bg-black text-white shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
      {thumb
        ? <img src={thumb} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 " />
        : <div className="absolute inset-0 bg-primary/40" />}
      <div className="absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-black/70 to-transparent p-2.5">
        <Avatar className="h-6 w-6 border border-white/40"><AvatarImage src={safeImageUrl(r.creator_avatar) || undefined} /><AvatarFallback className="text-[9px] text-foreground">{initials(r.creator_name)}</AvatarFallback></Avatar>
        <span className="min-w-0 flex-1 truncate text-xs font-semibold">{r.creator_username ? `@${r.creator_username}` : r.creator_name || "CONTRIVE8 member"}</span>
        <Clapperboard className="h-4 w-4 shrink-0 opacity-90" aria-hidden />
      </div>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="rounded-full bg-black/45 p-3 transition-transform "><Play className="h-6 w-6 fill-white" aria-hidden /></span>
      </div>
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-2.5">
        <p className="line-clamp-2 text-xs font-medium">{title}</p>
        <p className="mt-0.5 text-[10px] uppercase tracking-wide opacity-75">SeedShorts</p>
      </div>
    </Link>
  );
}

function Unavailable({ isOwn }: { isOwn: boolean }) {
  return (
    <div role="status" className={cn("flex w-48 max-w-full items-center gap-2 rounded-lg border border-dashed px-3 py-4 text-xs sm:w-52", isOwn ? "border-primary-foreground/40 text-primary-foreground/80" : "border-border text-muted-foreground")}>
      <FileX className="h-5 w-5 shrink-0" />
      <span>This SeedShort is no longer available.</span>
    </div>
  );
}
