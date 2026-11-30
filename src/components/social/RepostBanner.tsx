import { Link } from "react-router-dom";
import { Repeat2 } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { MentionText } from "@/components/social/MentionText";
import { useAuth } from "@/contexts/AuthContext";
import { useRepostInfo } from "@/hooks/useReposts";
import { featuredThoughts, repostHeadline, type RepostKind } from "@/lib/repostRules";
import { profilePath } from "@/lib/profileRules";
import { cn } from "@/lib/utils";

/**
 * "↻ Aditya Pandey and 6 others reposted" shown ABOVE the original (so the reposter never looks like the author),
 * plus the newest reposter's thoughts when they wrote some. Renders nothing when nobody reposted.
 */
export function RepostBanner({ kind, id, tone = "default" }: { kind: RepostKind; id: string; tone?: "default" | "onVideo" }) {
  const { user } = useAuth();
  const info = useRepostInfo(kind, id);
  const headline = repostHeadline(info, user?.id);
  if (!headline) return null;
  const thoughts = featuredThoughts(info);
  const muted = tone === "onVideo" ? "text-white/80" : "text-muted-foreground";
  return (
    <div className={cn("text-xs", muted)} data-testid="repost-banner">
      <p className="flex items-center gap-1.5 font-medium"><Repeat2 className="h-3.5 w-3.5 shrink-0" aria-hidden /><span>{headline}</span></p>
      {thoughts && (
        <div className={cn("mt-2 flex items-start gap-2 rounded-md p-3", tone === "onVideo" ? "bg-black/40 text-white" : "bg-muted/40 text-foreground")}>
          <Link to={thoughts.id === user?.id ? "/dashboard/profile" : profilePath({ id: thoughts.id, username: thoughts.username })}>
            <Avatar className="h-7 w-7"><AvatarImage src={thoughts.avatar_url || undefined} /><AvatarFallback className="text-[10px]">{(thoughts.full_name || "U")[0].toUpperCase()}</AvatarFallback></Avatar>
          </Link>
          <div className="min-w-0 text-sm">
            <span className="font-semibold">{thoughts.id === user?.id ? "You" : thoughts.full_name || "Someone"}</span>
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]"><MentionText text={thoughts.caption ?? ""} /></p>
          </div>
        </div>
      )}
    </div>
  );
}
