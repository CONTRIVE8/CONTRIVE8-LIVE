import { useEffect } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { FileX, Heart, MessageCircle } from "lucide-react";
import { BrandWordmark } from "@/components/brand/BrandMark";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import { usePublicItem } from "@/hooks/usePublicItem";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const initials = (n: string | null) => (n || "U").split(" ").map((x) => x[0]).join("").toUpperCase().slice(0, 2);

/**
 * /post/:id and /short/:id - what a shared link opens. Anyone can read a PUBLIC item; liking, commenting, reposting
 * or connecting needs an account, so those ask the visitor to sign in (and bring them back here afterwards).
 * Signed-in people opening a post link go straight to the full in-app view.
 */
export default function PublicPost({ kind }: { kind: "post" | "short" }) {
  const { postId, shortId } = useParams();
  const id = kind === "post" ? postId : shortId;
  const location = useLocation();
  const { user, isLoading: authLoading } = useAuth();
  const valid = !!id && UUID_RE.test(id);
  const { data: item, isLoading, isError, refetch } = usePublicItem(kind, valid ? id : undefined);

  useEffect(() => {
    const prev = document.title;
    if (item) document.title = `${item.caption?.slice(0, 60) || "Post"} · ${item.author.name ?? "CONTRIVE8"}`;
    return () => { document.title = prev; };
  }, [item]);

  // signed-in people go on into the app, to the real page of that post / SeedShort
  if (!authLoading && user && valid) return <Navigate to={kind === "post" ? `/dashboard/post/${id}` : `/dashboard/short/${id}`} replace />;

  const signIn = (label: string) => (
    <Button asChild size="sm"><Link to="/auth" state={{ from: location }}>{label}</Link></Button>
  );

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/50">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-3">
          <Link to="/" aria-label="CONTRIVE8 home"><BrandWordmark markClassName="h-7" textClassName="text-lg" /></Link>
          {!user && <div className="flex gap-2">{signIn("Sign in")}</div>}
          {user && <Button asChild size="sm" variant="outline"><Link to={kind === "short" ? "/dashboard/shorts" : "/dashboard"}>Open CONTRIVE8</Link></Button>}
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-6">
        {isLoading || authLoading ? (
          <Skeleton className="h-80 w-full rounded-lg" aria-busy="true" />
        ) : isError ? (
          <div className="rounded-lg border border-dashed p-10 text-center">
            <p className="font-medium">Couldn't load this {kind === "post" ? "post" : "SeedShort"}</p>
            <Button className="mt-3" onClick={() => refetch()}>Retry</Button>
          </div>
        ) : !valid || !item ? (
          <div className="flex flex-col items-center rounded-lg border border-dashed px-6 py-14 text-center">
            <FileX className="mb-3 h-8 w-8 text-muted-foreground" />
            <p className="font-medium">This {kind === "post" ? "post" : "SeedShort"} isn't available</p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">It may have been deleted, or it isn't public.</p>
            <Button asChild className="mt-4" variant="outline"><Link to="/">Go to CONTRIVE8</Link></Button>
          </div>
        ) : (
          <Card className="overflow-hidden border-border/50">
            <CardContent className="space-y-4 p-5">
              <div className="flex items-center gap-3">
                <Avatar className="h-11 w-11"><AvatarImage src={item.author.avatar || undefined} /><AvatarFallback>{initials(item.author.name)}</AvatarFallback></Avatar>
                <div className="min-w-0">
                  <p className="truncate font-semibold">{item.author.name || "CONTRIVE8 member"}</p>
                  <p className="truncate text-xs text-muted-foreground">{[item.author.headline, formatDistanceToNow(new Date(item.createdAt), { addSuffix: true })].filter(Boolean).join(" · ")}</p>
                </div>
              </div>
              {item.caption && <p className="whitespace-pre-wrap break-words text-base">{item.caption}</p>}
              {item.description && item.description !== item.caption && <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{item.description}</p>}
              {item.mediaUrl && item.contentType === "image" && <img src={item.mediaUrl} alt={item.caption ?? "Post image"} className="max-h-[70vh] w-full rounded-md object-contain" loading="lazy" />}
              {item.mediaUrl && item.contentType === "video" && <video src={item.mediaUrl} poster={item.thumbnailUrl ?? undefined} controls playsInline className="max-h-[70vh] w-full rounded-md bg-black" />}
              <div className="flex items-center gap-5 text-sm text-muted-foreground">
                <span className="flex items-center gap-1.5"><Heart className="h-4 w-4" />{item.likes}</span>
                <span className="flex items-center gap-1.5"><MessageCircle className="h-4 w-4" />{item.comments}</span>
              </div>
              {!user && (
                <div className="flex flex-col items-start gap-2 rounded-md bg-secondary/40 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm">Sign in to like, comment, repost or connect with {item.author.name?.split(" ")[0] || "this member"}.</p>
                  {signIn("Sign in to join")}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
