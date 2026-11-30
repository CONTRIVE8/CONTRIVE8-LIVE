import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useLike } from "@/hooks/useLikes";
import { useSavedPosts } from "@/hooks/useSavedPosts";
import { errorMessage } from "@/lib/errors";
import { refreshInteractions } from "@/lib/interactionCache";

export type PostActionKind = "post" | "short";

interface Args {
  kind: PostActionKind;
  id: string;
  /** Author of the item. Kept for callers; likes are announced by the database, not the browser. */
  ownerId?: string;
  /** What the feed says right now (re-read after every refetch, so the card never drifts from the server). */
  liked?: boolean;
  likes: number;
}

type SavedIds = { posts: Set<string>; shorts: Set<string> };

/**
 * ONE place for what the buttons under a post or SeedShort do: Like, Save and Share (Repost lives in
 * useRepostActions / RepostButton and shares the same query cache, so all four always agree).
 *
 *  - needs a signed-in user: otherwise a short message, never a silent no-op
 *  - a click while the same action is still running is ignored (no double likes, no double saves)
 *  - the UI updates immediately; if the database says no, it goes back and says why
 *  - after a change, the feed / saved lists are refreshed
 */
export function usePostActions({ kind, id, liked = false, likes }: Args) {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const { toggleLike: likeMutation } = useLike();
  const { isSaved, toggleSave: saveToggle } = useSavedPosts();

  const [isLiked, setIsLiked] = useState(liked);
  const [likesCount, setLikesCount] = useState(likes);
  const [shareOpen, setShareOpen] = useState(false);
  const busy = useRef({ like: false, save: false });
  const [pending, setPending] = useState({ like: false, save: false });

  // Follow the server whenever the feed refetches - but never in the middle of our own change.
  useEffect(() => { if (!busy.current.like) { setIsLiked(liked); setLikesCount(likes); } }, [liked, likes, id]);

  const needSignIn = useCallback((what: string) => {
    toast({ title: "Sign in required", description: `Sign in to ${what}.`, variant: "destructive" });
  }, [toast]);

  const setBusy = (k: "like" | "save", v: boolean) => { busy.current[k] = v; setPending((p) => ({ ...p, [k]: v })); };

  const toggleLike = useCallback(async () => {
    if (!user) { needSignIn("like this"); return; }
    if (busy.current.like) return;
    setBusy("like", true);
    const was = isLiked;
    setIsLiked(!was);
    setLikesCount((n) => Math.max(0, n + (was ? -1 : 1)));
    try {
      await likeMutation.mutateAsync({ targetId: id, targetType: kind, isLiked: was });
    } catch (e) {
      setIsLiked(was);
      setLikesCount((n) => Math.max(0, n + (was ? 1 : -1)));
      toast({ title: "Couldn't update your like", description: errorMessage(e), variant: "destructive" });
    } finally {
      setBusy("like", false);
    }
  }, [user, isLiked, id, kind, likeMutation, needSignIn, toast]);

  const saved = isSaved(id, kind);
  const toggleSave = useCallback(async () => {
    if (!user) { needSignIn("save this"); return; }
    if (busy.current.save) return;
    setBusy("save", true);
    // Optimistic: flip the cached set the bookmark icon reads from.
    const key = ["saved-post-ids", user.id];
    const before = qc.getQueryData<SavedIds>(key);
    if (before) {
      const next: SavedIds = { posts: new Set(before.posts), shorts: new Set(before.shorts) };
      const set = kind === "post" ? next.posts : next.shorts;
      if (set.has(id)) set.delete(id); else set.add(id);
      qc.setQueryData(key, next);
    }
    try {
      await saveToggle(id, kind);
    } catch (e) {
      if (before) qc.setQueryData(key, before);
      // useSavedPosts already shows the save error; unsave has no toast of its own
      if (before?.[kind === "post" ? "posts" : "shorts"].has(id)) toast({ title: "Couldn't remove it from saved", description: errorMessage(e), variant: "destructive" });
    } finally {
      setBusy("save", false);
      refreshInteractions(qc); // Home, SeedShorts and the Saved screen all re-read the same records
    }
  }, [user, id, kind, qc, saveToggle, needSignIn, toast]);

  return {
    isLiked, likesCount, toggleLike, likePending: pending.like,
    saved, toggleSave, savePending: pending.save,
    shareOpen, setShareOpen, openShare: () => setShareOpen(true),
    canAct: !!user,
  };
}
