import { Star } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { PersonLink } from "@/components/profile/PersonLink";
import { STATUS_TONE, initialsOf, statusLabel, type PersonRef } from "@/lib/platformFeedback";
import { cn } from "@/lib/utils";

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant="outline" className={cn("border-transparent font-medium", STATUS_TONE[status])}>{statusLabel(status)}</Badge>;
}

export function RatingStars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)} role="img" aria-label={`Rated ${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={cn("h-4 w-4", n <= value ? "fill-warning text-warning" : "text-muted-foreground/30")} aria-hidden />)}
    </span>
  );
}

/** Avatar, full name and @username, all opening the person's public profile through the existing canonical route. */
export function FeedbackIdentity({ person, role }: { person: PersonRef; role?: string }) {
  const known = !!person.id && person.name !== "Former member";
  const body = (
    <>
      <Avatar className="h-10 w-10 shrink-0"><AvatarImage src={person.avatar_url || undefined} alt="" /><AvatarFallback>{initialsOf(person.name)}</AvatarFallback></Avatar>
      <span className="min-w-0 text-left">
        <span className="block truncate text-sm font-semibold">{person.name}</span>
        {person.username && <span className="block truncate text-xs text-muted-foreground">@{person.username}</span>}
      </span>
    </>
  );
  return (
    <div className="flex min-w-0 items-center gap-2">
      {known ? (
        <PersonLink person={{ id: person.id, username: person.username, full_name: person.name }} label className="flex min-w-0 items-center gap-2 rounded-lg hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{body}</PersonLink>
      ) : <div className="flex min-w-0 items-center gap-2">{body}</div>}
      {role && <Badge variant="secondary" className="shrink-0">{role}</Badge>}
    </div>
  );
}
