import { useState } from "react";
import { Bookmark, BookmarkCheck, Flag, Heart, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { ConnectButton } from "@/components/connections/ConnectButton";
import { ShareLearningDialog } from "@/components/learning/ShareLearningDialog";
import { useAuth } from "@/contexts/AuthContext";
import { useReportLearning, useToggleLearningLike, useToggleSave, type LearningDetail } from "@/hooks/useLearning";
import { compactCount, learningUrl } from "@/lib/learning";
import { REPORT_CATEGORIES, validateReport, type ReportCategory } from "@/lib/learningModeration";
import { cn } from "@/lib/utils";

/** Like, save, share, report and (optionally) connect with the mentor - none of them is required to learn. */
export function ActionBar({ item }: { item: LearningDetail }) {
  const { user } = useAuth();
  const like = useToggleLearningLike(item.id);
  const save = useToggleSave(item.id);
  const report = useReportLearning(item.id);
  const [shareOpen, setShareOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState<ReportCategory>("inappropriate");
  const [details, setDetails] = useState("");
  const liked = !!item.my?.liked; const saved = !!item.my?.saved;
  const published = item.status === "published";
  const invalid = validateReport(reason, details);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant={liked ? "default" : "outline"} size="sm" disabled={!user || !published || like.isPending} onClick={() => like.mutate(liked)} aria-pressed={liked} title={user ? undefined : "Sign in to like"}>
        <Heart className={cn("mr-1.5 h-4 w-4", liked && "fill-current")} />{compactCount(item.likes)}
      </Button>
      <Button variant={saved ? "default" : "outline"} size="sm" disabled={!user || !published || save.isPending} onClick={() => save.mutate(saved)} aria-pressed={saved} title={user ? undefined : "Sign in to save"}>
        {saved ? <BookmarkCheck className="mr-1.5 h-4 w-4" /> : <Bookmark className="mr-1.5 h-4 w-4" />}{saved ? "Saved" : "Save"}
      </Button>
      <Button variant="outline" size="sm" onClick={() => setShareOpen(true)} disabled={!published && !item.is_owner}><Share2 className="mr-1.5 h-4 w-4" />Share</Button>
      {user && !item.is_owner && published && <Button variant="ghost" size="sm" onClick={() => setReportOpen(true)}><Flag className="mr-1.5 h-4 w-4" />Report</Button>}
      {user && item.creator && item.creator.id !== user.id && <ConnectButton userId={item.creator.id} variant="outline" size="sm" name={item.creator.full_name} />}
      <ShareLearningDialog open={shareOpen} onOpenChange={setShareOpen} title={item.title} url={learningUrl(item.id)} />
      <Dialog open={reportOpen} onOpenChange={setReportOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Report this content</DialogTitle><DialogDescription>Tell us what's wrong. A moderator will review it.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div role="radiogroup" aria-label="What is wrong with this content" className="space-y-2">
              {REPORT_CATEGORIES.map((c) => (
                <label key={c.code} className="flex cursor-pointer items-start gap-2 text-sm">
                  <input type="radio" name="reason" className="mt-1" checked={reason === c.code} onChange={() => setReason(c.code)} />
                  <span><span className="font-medium">{c.label}</span><span className="block text-xs text-muted-foreground">{c.hint}</span></span>
                </label>
              ))}
            </div>
            <Textarea
              value={details} onChange={(e) => setDetails(e.target.value.slice(0, 1000))} rows={3}
              aria-label={reason === "other" ? "Explain the problem" : "Details (optional)"}
              placeholder={reason === "other" ? "Explain the problem (required)" : "Anything else we should know? (optional)"}
              aria-invalid={reason === "other" && !!invalid}
            />
            <p className="text-xs text-muted-foreground">Reporting never removes content by itself. A moderator reviews every report.</p>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setReportOpen(false)}>Cancel</Button>
            <Button disabled={report.isPending || !!invalid} onClick={() => report.mutate({ reason, description: details }, { onSuccess: () => { setReportOpen(false); setDetails(""); } })}>Send report</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
