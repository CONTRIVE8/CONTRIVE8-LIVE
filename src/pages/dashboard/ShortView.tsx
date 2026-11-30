import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, FileX, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ShortPlayer } from "@/components/social";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { type Short } from "@/hooks/useShorts";
import { useExposure } from "@/hooks/useFeed";
import { isUuid } from "@/lib/sharedContent";

/**
 * /dashboard/short/:shortId - ONE SeedShort, opened by its real id (where a shared reel, a saved SeedShort or a link leads).
 * It reads the original through the same row-level security as the feed, so a deleted, unpublished or private reel shows
 * "isn't available" instead of a broken page. Refresh and opening in a new tab work: nothing depends on client state.
 */
export default function ShortView() {
  const { shortId } = useParams();
  const { user } = useAuth();
  const { record } = useExposure();
  const valid = isUuid(shortId);

  const q = useQuery({
    queryKey: ["short", shortId, user?.id],
    enabled: valid && !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shorts")
        .select("*, creator:profiles!shorts_creator_id_fkey(id, full_name, username, avatar_url, headline)")
        .eq("id", shortId as string)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const { data: liked } = await supabase.from("likes").select("target_id").eq("user_id", user!.id).eq("target_type", "short").eq("target_id", data.id).maybeSingle();
      return { ...data, source: "short" as const, is_liked: !!liked } as unknown as Short;
    },
  });

  return (
    <div className="mx-auto flex h-[calc(100vh-6rem)] max-w-md flex-col gap-3">
      <Button asChild variant="ghost" size="sm" className="w-fit"><Link to="/dashboard/shorts"><ArrowLeft className="mr-2 h-4 w-4" />All SeedShorts</Link></Button>
      {q.isLoading ? (
        <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading SeedShort"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
      ) : q.isError ? (
        <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-muted-foreground">
          <p>Couldn't load this SeedShort.</p>
          <Button variant="outline" onClick={() => q.refetch()}>Try again</Button>
        </div>
      ) : !valid || !q.data ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-muted-foreground">
          <FileX className="h-8 w-8" />
          <p className="font-medium text-foreground">This SeedShort isn't available</p>
          <p className="max-w-xs text-sm">It may have been deleted, or it is no longer shared with you.</p>
          <Button asChild className="mt-2" variant="outline"><Link to="/dashboard/shorts">Browse SeedShorts</Link></Button>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden rounded-lg">
          <ShortPlayer short={q.data} isActive onViewed={() => record({ t: "short", id: q.data!.id, k: "viewed" })} />
        </div>
      )}
    </div>
  );
}
