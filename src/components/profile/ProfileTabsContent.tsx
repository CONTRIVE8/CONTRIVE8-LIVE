import { SkillsSection } from "@/components/profile/SkillsSection";
import { AchievementsSection } from "@/components/profile/AchievementsSection";
import { TalentSection } from "@/components/profile/TalentSection";
import { useAchievements } from "@/hooks/useAchievements";
import { useProfileTalent } from "@/hooks/useProfileTalent";
import { cleanSkills } from "@/lib/skills";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, Film, Image as ImageIcon, Loader2, PenSquare, Play } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PostCard } from "@/components/social/PostCard";
import { CreatePostModal } from "@/components/social/CreatePostModal";
import { usePosts } from "@/hooks/usePosts";
import { useShorts } from "@/hooks/useShorts";
import { ProfileData } from "@/hooks/useProfilePage";
import { safeExternalUrl } from "@/lib/profileRules";

export function EmptyState({ icon: Icon, title, hint, action }: { icon: React.ComponentType<{ className?: string }>; title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-lg border border-dashed border-border/70 px-6 py-12 text-center">
      <Icon className="mb-3 h-8 w-8 text-muted-foreground" />
      <p className="font-medium">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

const Failed = ({ retry }: { retry: () => void }) => (
  <p className="py-10 text-center text-sm text-destructive">Couldn't load this. <button className="underline" onClick={retry}>Retry</button></p>
);

// ------------------------------------------------------------------- posts
export function PostsTab({ profile, isOwner }: { profile: ProfileData; isOwner: boolean }) {
  const { posts, isLoading, error, refetch, deletePost } = usePosts(profile.id);
  const [composing, setComposing] = useState(false);
  return (
    <div className="space-y-4">
      {isOwner && (
        <>
          <div className="flex items-center gap-3 rounded-lg border border-border/60 bg-card/60 p-3">
            <Avatar className="h-10 w-10"><AvatarImage src={profile.avatar_url || undefined} /><AvatarFallback>{(profile.full_name || "U")[0].toUpperCase()}</AvatarFallback></Avatar>
            <button type="button" onClick={() => setComposing(true)}
              className="min-w-0 flex-1 truncate rounded-full border border-border bg-background/60 px-4 py-2.5 text-left text-sm text-muted-foreground transition hover:border-primary/50 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Share your ideas, progress, achievements or thoughts...
            </button>
            <Button variant="ghost" size="icon" className="hidden shrink-0 sm:inline-flex" aria-label="Write a post" onClick={() => setComposing(true)}><PenSquare className="h-4 w-4" /></Button>
            <Button variant="ghost" size="icon" className="hidden shrink-0 sm:inline-flex" aria-label="Post a photo" onClick={() => setComposing(true)}><ImageIcon className="h-4 w-4" /></Button>
            <Button variant="ghost" size="icon" className="hidden shrink-0 sm:inline-flex" aria-label="Post a video" onClick={() => setComposing(true)}><Film className="h-4 w-4" /></Button>
          </div>
          <CreatePostModal open={composing} onOpenChange={(o) => { setComposing(o); if (!o) refetch(); }} />
        </>
      )}
      {isLoading ? (
        <div className="space-y-4">{[0, 1].map((i) => <Skeleton key={i} className="h-48 w-full rounded-lg" />)}</div>
      ) : error ? (
        <Failed retry={() => refetch()} />
      ) : posts.length === 0 ? (
        <EmptyState icon={PenSquare}
          title={isOwner ? "No posts yet" : "No public posts yet"}
          hint={isOwner ? "Share your ideas, progress or innovation journey." : `${profile.full_name || "This person"} hasn't posted anything public yet.`} />
      ) : (
        posts.map((post) => <PostCard key={post.id} post={post} onDelete={isOwner ? (id: string) => deletePost.mutate(id) : undefined} />)
      )}
    </div>
  );
}

// ---------------------------------------------------------------- shorts
export function ShortsTab({ profile, isOwner }: { profile: ProfileData; isOwner: boolean }) {
  const { shorts, isLoading } = useShorts(undefined, profile.id);
  if (isLoading) return <div className="grid grid-cols-3 gap-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="aspect-[9/16] rounded-md" />)}</div>;
  if (shorts.length === 0) {
    return <EmptyState icon={Film} title={isOwner ? "No SeedShorts yet" : "No public SeedShorts yet"}
      hint={isOwner ? "Share a short video about what you're building." : `${profile.full_name || "This person"} hasn't shared any SeedShorts yet.`}
      action={isOwner ? <Button asChild><Link to="/dashboard/shorts">Open SeedShorts</Link></Button> : undefined} />;
  }
  return (
    <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
      {shorts.map((s) => (
        <Link key={s.id} to="/dashboard/shorts" aria-label={`Open SeedShort: ${s.title}`}
          className="group relative aspect-[9/16] overflow-hidden rounded-md bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {s.thumbnail_url ? <img src={s.thumbnail_url} alt="" loading="lazy" className="h-full w-full object-cover transition " /> : <div className="flex h-full items-center justify-center"><Play className="h-8 w-8 text-muted-foreground" /></div>}
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-2"><p className="line-clamp-2 text-xs font-medium text-white">{s.title}</p></div>
        </Link>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------- about
export function AboutTab({ profile, isOwner, onEdit }: { profile: ProfileData; isOwner: boolean; onEdit: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const bio = profile.bio ?? "";
  const long = bio.length > 280;
  const rows: [string, string | null][] = [
    ["Education", [profile.education, profile.branch].filter(Boolean).join(" · ") || null],
    ["College", profile.college], ["Location", profile.location],
    ["Member since", profile.created_at ? new Date(profile.created_at).toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : null],
  ];
  const links = ([["Website", profile.website], ["Portfolio", profile.portfolio_url], ["GitHub", profile.github_url], ["LinkedIn", profile.linkedin_url], ["Twitter", profile.twitter_url]] as const)
    .map(([label, url]) => ({ label, href: safeExternalUrl(url) })).filter((l): l is { label: typeof l.label; href: string } => !!l.href);
  const interests = profile.interests ?? [];
  const basicsEmpty = !bio && rows.every(([, v]) => !v) && links.length === 0 && interests.length === 0;

  // The skills / talent / achievements sections load their own data; the tab needs to know whether a VISITOR
  // would see anything at all, so it never shows a blank page.
  const achievements = useAchievements(profile.id);
  const talent = useProfileTalent(profile.id);
  const loadingExtras = achievements.isLoading || talent.isLoading;
  const hasExtras = cleanSkills(profile.skills).length > 0 || achievements.achievements.length > 0 || !!talent.data;
  const showExtras = isOwner || hasExtras;

  if (basicsEmpty && !showExtras) {
    if (loadingExtras) return <div className="rounded-lg border border-border/60 bg-card/60 p-5"><Skeleton className="h-4 w-32" /><Skeleton className="mt-3 h-16 w-full" /></div>;
    return <EmptyState icon={PenSquare} title="Nothing here yet"
      hint={`${profile.full_name || "This person"} hasn't added any details yet.`} />;
  }

  return (
    <div className="space-y-4">
      {basicsEmpty ? (
        isOwner && (
          <EmptyState icon={PenSquare} title="Tell people about yourself"
            hint="Add a short bio, your education and where you're based."
            action={<Button onClick={onEdit}>Add details</Button>} />
        )
      ) : (
        <div className="space-y-5 rounded-lg border border-border/60 bg-card/60 p-5">
          {bio ? (
            <section>
              <h2 className="mb-2 text-sm font-semibold">About</h2>
              <p className={`whitespace-pre-wrap break-words text-sm text-foreground/90 ${long && !expanded ? "line-clamp-4" : ""}`}>{bio}</p>
              {long && <button type="button" className="mt-1 py-1.5 text-sm text-primary hover:underline " onClick={() => setExpanded((e) => !e)}>{expanded ? "Show less" : "Show more"}</button>}
            </section>
          ) : isOwner ? (
            <button type="button" className="text-sm text-primary hover:underline" onClick={onEdit}>Add a bio</button>
          ) : null}
          <dl className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
            {rows.filter(([, v]) => v).map(([k, v]) => (<div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="text-sm [overflow-wrap:anywhere]">{v}</dd></div>))}
          </dl>
          {interests.length > 0 && (
            <section><h2 className="mb-2 text-sm font-semibold">Interests</h2><div className="flex flex-wrap gap-1.5">{interests.map((i) => <Badge key={i} variant="secondary">{i}</Badge>)}</div></section>
          )}
          {links.length > 0 && (
            <section><h2 className="mb-2 text-sm font-semibold">Links</h2>
              <ul className="flex flex-wrap gap-2">{links.map((l) => (
                <li key={l.label}><a href={l.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs hover:bg-muted"><ExternalLink className="h-3 w-3" />{l.label}</a></li>
              ))}</ul></section>
          )}
        </div>
      )}

      {showExtras && (
        <div className="space-y-5 rounded-lg border border-border/60 bg-card/60 p-5">
          <SkillsSection profile={profile} isOwner={isOwner} />
          <TalentSection profile={profile} isOwner={isOwner} />
          <AchievementsSection profile={profile} isOwner={isOwner} />
        </div>
      )}
    </div>
  );
}

export const TabSpinner = () => <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
