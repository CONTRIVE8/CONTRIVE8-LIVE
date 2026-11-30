import { useState } from "react";
import { Check, Loader2, Repeat2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/contexts/AuthContext";
import { useRepostActions, useRepostInfo } from "@/hooks/useReposts";
import { MAX_THOUGHTS, type RepostKind } from "@/lib/repostRules";
import { formatCount } from "@/lib/profileRules";
import { RepostersDialog } from "@/components/social/RepostersDialog";
import { cn } from "@/lib/utils";

interface Props {
  kind: RepostKind;
  id: string;
  /** the author: nobody reposts their own content */
  ownerId: string;
  /** "row" = Home post action row; "rail" = SeedShorts side rail */
  variant?: "row" | "rail";
}

/**
 *  ↻ Repost            -> menu: Repost / Repost with your thoughts
 *  ↻ Reposted ✓        -> menu: Undo repost
 *  the number          -> opens the real list of people who reposted
 * Repost lives right in the action row (not hidden in Share) on Home AND SeedShorts.
 */
export function RepostButton({ kind, id, ownerId, variant = "row" }: Props) {
  const { user } = useAuth();
  const info = useRepostInfo(kind, id);
  const { repost, undoRepost, pending } = useRepostActions(kind, id);
  const [thoughtsOpen, setThoughtsOpen] = useState(false);
  const [thoughts, setThoughts] = useState("");
  const [listOpen, setListOpen] = useState(false);

  const isOwn = user?.id === ownerId;
  const reposted = info.byMe;
  const label = isOwn ? "You can't repost your own post" : reposted ? "Reposted. Open repost options" : "Repost";

  const doRepost = async (text?: string) => { try { await repost(text); setThoughtsOpen(false); setThoughts(""); } catch { /* the hook already told the user */ } };
  const doUndo = async () => { try { await undoRepost(); } catch { /* handled in the hook */ } };

  const icon = pending ? <Loader2 className={variant === "rail" ? "h-7 w-7 animate-spin text-white" : "h-5 w-5 animate-spin"} />
    : <Repeat2 className={cn(variant === "rail" ? "h-7 w-7 text-white" : "h-5 w-5", reposted && (variant === "rail" ? "text-clay" : "text-success "))} />;

  const trigger = variant === "rail" ? (
    <button type="button" disabled={!user || isOwn || pending} aria-label={label} className="flex flex-col items-center gap-1 disabled:opacity-60" onClick={(e) => e.stopPropagation()}>
      <span className="[&_svg]:drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)]">{icon}</span>
    </button>
  ) : (
    <Button type="button" variant="ghost" size="sm" disabled={!user || isOwn || pending} aria-label={label} className={cn("gap-1.5", reposted && "text-success ")}>
      {icon}
      {reposted && <span className="flex items-center gap-0.5 text-xs font-medium">Reposted<Check className="h-3 w-3" aria-hidden /></span>}
    </Button>
  );

  const count = info.count > 0 ? (
    <button type="button" onClick={(e) => { e.stopPropagation(); setListOpen(true); }} aria-label={`${info.count} ${info.count === 1 ? "repost" : "reposts"}. Show who reposted`}
      className={variant === "rail" ? "text-xs font-semibold text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.55)] hover:underline" : "min-h-6 min-w-6 px-1 text-sm font-medium hover:underline"}>
      {formatCount(info.count)}
    </button>
  ) : null;

  return (
    <>
      <div className={variant === "rail" ? "flex flex-col items-center gap-1" : "flex items-center"} onClick={variant === "rail" ? (e) => e.stopPropagation() : undefined}>
        {isOwn || !user ? trigger : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-60">
              {reposted ? (
                <DropdownMenuItem onSelect={() => void doUndo()} className="gap-2 text-destructive focus:text-destructive"><Undo2 className="h-4 w-4" />Undo repost</DropdownMenuItem>
              ) : (
                <>
                  <DropdownMenuItem onSelect={() => void doRepost()} className="gap-2"><Repeat2 className="h-4 w-4" />Repost</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setThoughtsOpen(true)} className="gap-2"><Repeat2 className="h-4 w-4" />Repost with your thoughts</DropdownMenuItem>
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-muted-foreground">Cancel</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {count}
      </div>

      <Dialog open={thoughtsOpen} onOpenChange={(o) => { setThoughtsOpen(o); if (!o) setThoughts(""); }}>
        <DialogContent className="sm:max-w-md" onClick={(e) => e.stopPropagation()}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Repeat2 className="h-5 w-5" />Repost with your thoughts</DialogTitle>
            <DialogDescription>Your words appear above the original. The original author stays credited.</DialogDescription>
          </DialogHeader>
          <div>
            <label htmlFor={`thoughts-${id}`} className="sr-only">Your thoughts</label>
            <Textarea id={`thoughts-${id}`} autoFocus value={thoughts} maxLength={MAX_THOUGHTS} onChange={(e) => setThoughts(e.target.value)} placeholder="Add your thoughts..." className="min-h-[110px]" />
            <p className="mt-1 text-right text-xs text-muted-foreground">{thoughts.length}/{MAX_THOUGHTS}</p>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => setThoughtsOpen(false)} disabled={pending}>Cancel</Button>
            <Button type="button" onClick={() => void doRepost(thoughts)} disabled={pending}>{pending ? <Loader2 className="h-4 w-4 animate-spin" aria-label="Reposting" /> : "Repost"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <RepostersDialog open={listOpen} onOpenChange={setListOpen} kind={kind} id={id} />
    </>
  );
}
