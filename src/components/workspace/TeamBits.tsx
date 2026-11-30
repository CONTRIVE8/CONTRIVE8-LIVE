import { AlertTriangle, Check, CloudOff, Loader2, Radio } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { ROLE_META, initialsOf, memberCountLabel, personName, saveLabel, syncLabel, type PersonLite, type SaveState, type SyncState, type WorkspaceRole } from "@/lib/teamWorkspace";

export function PersonAvatar({ person, className }: { person: Pick<PersonLite, "full_name" | "username" | "avatar_url"> | null | undefined; className?: string }) {
  return (
    <Avatar className={cn("h-8 w-8", className)}>
      {person?.avatar_url ? <AvatarImage src={person.avatar_url} alt="" /> : null}
      <AvatarFallback className="text-xs">{initialsOf(person)}</AvatarFallback>
    </Avatar>
  );
}

export function RoleBadge({ role, owner, className }: { role: WorkspaceRole; owner?: boolean; className?: string }) {
  const m = ROLE_META[role];
  return (
    <Badge variant="outline" className={cn("text-xs", m.badge, className)} title={m.description} data-testid="role-badge">
      {owner ? "Owner · " : ""}{m.label}
    </Badge>
  );
}

/** Up to `max` overlapping avatars plus the member count. */
export function AvatarStack({ people, count, max = 4 }: { people?: PersonLite[]; count?: number; max?: number }) {
  const shown = (people ?? []).slice(0, max);
  const total = count ?? shown.length;
  return (
    <div className="flex items-center gap-2" aria-label={memberCountLabel(total)}>
      <div className="flex -space-x-2">
        {shown.map((p, i) => <PersonAvatar key={p.id ?? p.user_id ?? i} person={p} className="h-6 w-6 border-2 border-card" />)}
      </div>
      <span className="text-xs text-muted-foreground">{memberCountLabel(total)}</span>
    </div>
  );
}

/** "Live" (everyone's changes arrive by themselves) + "Saving… / All changes saved / Couldn't save". Announced politely to screen readers. */
export function SyncSaveIndicator({ sync, save, className }: { sync: SyncState; save: SaveState; className?: string }) {
  return (
    <div className={cn("flex items-center gap-3 text-xs text-muted-foreground", className)} role="status" aria-live="polite" data-testid="sync-indicator">
      <span className={cn("inline-flex items-center gap-1", sync === "live" ? "text-success" : sync === "offline" ? "text-destructive" : "")}>
        {sync === "live" ? <Radio className="h-3.5 w-3.5" /> : sync === "offline" ? <CloudOff className="h-3.5 w-3.5" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {syncLabel(sync)}
      </span>
      {save !== "idle" && (
        <span className={cn("inline-flex items-center gap-1", save === "error" ? "text-destructive" : "")}>
          {save === "saving" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : save === "saved" ? <Check className="h-3.5 w-3.5 text-success" /> : <AlertTriangle className="h-3.5 w-3.5" />}
          {saveLabel(save)}
        </span>
      )}
    </div>
  );
}

export const nameOf = personName;
