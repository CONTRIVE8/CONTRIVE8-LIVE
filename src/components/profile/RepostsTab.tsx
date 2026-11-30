import { Link } from "react-router-dom";
import { Loader2, Play, Repeat2 } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { PostCard } from "@/components/social/PostCard";
import { MentionText } from "@/components/social/MentionText";
import { RepostButton } from "@/components/social/RepostButton";
import { EmptyState } from "@/components/profile/ProfileTabsContent";
import { useAuth } from "@/contexts/AuthContext";
import { useUserReposts } from "@/hooks/useReposts";
import { profilePath } from "@/lib/profileRules";
import type { ProfileData } from "@/hooks/useProfilePage";

/** Profile -> Reposts: what this person reposted. Every item shows the reposter, their thoughts, and the ORIGINAL with its author. */
export function RepostsTab({ profile, isOwner }: { profile: ProfileData; isOwner: boolean }) {
  const { user } = useAuth();
  const q = useUserReposts(profile.id);
  const who = isOwner ? "You" : profile.full_name || "They";

  if (q.isLoading) return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-primary" aria-label="Loading reposts" /></div>;
  if (q.isError) return <p className="py-10 text-center text-sm text-destructive">Couldn't load reposts. <button className="underline" onClick={() => q.refetch()}>Retry</button></p>;
  const items = q.data ?? [];
  if (items.length === 0) {
    return <EmptyState icon={Repeat2} title={isOwner ? "No reposts yet" : "No reposts to show"}
      hint={isOwner ? "Repost public posts and SeedShorts from Home and SeedShorts and they'll collect here." : `${profile.full_name || "This person"} hasn't reposted anything you can see.`}
      action={isOwner ? <Button asChild><Link to="/dashboard">Browse Home</Link></Button> : undefined} />;
  }
  return (
    <ul className="space-y-6" aria-label="Reposts">
      {items.map((r) => (
        <li key={r.id} className="space-y-2">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Repeat2 className="h-3.5 w-3.5" aria-hidden />{who} reposted</p>
          {r.caption && <p className="whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-sm [overflow-wrap:anywhere]"><MentionText text={r.caption} /></p>}
          {r.kind === "post" ? (
            <PostCard post={r.post} hideRepostBanner />
          ) : (
            <div className="relative overflow-hidden rounded-lg border border-border/60 bg-card/60">
              <Link to="/dashboard/shorts" aria-label={`Open SeedShort: ${r.short.title}`} className="flex gap-3 p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <div className="relative aspect-[9/16] w-24 shrink-0 overflow-hidden rounded-lg bg-muted">
                  {r.short.thumbnail_url ? <img src={r.short.thumbnail_url} alt="" loading="lazy" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><Play className="h-6 w-6 text-muted-foreground" /></div>}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 font-semibold">{r.short.title}</p>
                  {r.short.description && <p className="mt-1 line-clamp-3 text-sm text-muted-foreground">{r.short.description}</p>}
                </div>
              </Link>
              <div className="flex items-center gap-2 border-t border-border/50 px-3 py-2">
                <Link to={r.short.creator_id === user?.id ? "/dashboard/profile" : profilePath({ id: r.short.creator_id, username: r.short.creator?.username })} className="flex min-w-0 items-center gap-2 hover:underline">
                  <Avatar className="h-6 w-6"><AvatarImage src={r.short.creator?.avatar_url || undefined} /><AvatarFallback className="text-[10px]">{(r.short.creator?.full_name || "U")[0].toUpperCase()}</AvatarFallback></Avatar>
                  <span className="truncate text-sm font-medium">{r.short.creator?.full_name || "Unknown"}</span>
                  {r.short.creator?.username && <span className="truncate text-xs text-muted-foreground">@{r.short.creator.username}</span>}
                </Link>
                <div className="ml-auto"><RepostButton kind="short" id={r.short.id} ownerId={r.short.creator_id} /></div>
              </div>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
