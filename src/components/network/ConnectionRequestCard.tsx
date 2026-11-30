import { Link } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { Check } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { IncomingRequest } from "@/hooks/useNetwork";
import { profilePath } from "@/lib/profileRules";

/** One incoming connection request: the whole identity area opens their profile. */
export function ConnectionRequestCard({
  request, onAccept, onIgnore, disabled, onNavigate,
}: { request: IncomingRequest; onAccept: () => void; onIgnore: () => void; disabled?: boolean; onNavigate?: () => void }) {
  const { sender } = request;
  const name = sender.full_name || "CONTRIVE8 member";
  return (
    <div className="flex items-center gap-3 rounded-md p-3 transition-colors hover:bg-secondary/40">
      <Link
        to={profilePath({ id: sender.id, username: sender.username })}
        onClick={onNavigate}
        aria-label={`Open ${name}'s profile`}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Avatar className="h-12 w-12 shrink-0">
          <AvatarImage src={sender.avatar_url || undefined} alt="" />
          <AvatarFallback className="bg-primary/10 text-primary">{name[0]?.toUpperCase()}</AvatarFallback>
        </Avatar>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{name}</span>
          {sender.username && <span className="block truncate text-xs text-muted-foreground">@{sender.username}</span>}
          {sender.headline && <span className="block truncate text-xs text-muted-foreground">{sender.headline}</span>}
          {request.created_at && <span className="block text-[11px] text-muted-foreground/80">{formatDistanceToNow(new Date(request.created_at), { addSuffix: true })}</span>}
        </span>
      </Link>
      <div className="flex shrink-0 items-center gap-2">
        <Button variant="outline" size="sm" disabled={disabled} onClick={onIgnore} aria-label={`Ignore connection request from ${name}`}>Ignore</Button>
        <Button size="sm" disabled={disabled} onClick={onAccept} aria-label={`Accept connection request from ${name}`}><Check className="mr-1 h-4 w-4" />Accept</Button>
      </div>
    </div>
  );
}
