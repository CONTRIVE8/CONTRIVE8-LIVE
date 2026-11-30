import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { PersonLink } from "@/components/profile/PersonLink";
import { MUTUAL_PEOPLE_SHOWN, type MutualResult } from "@/hooks/useMutualConnections";

const initials = (name: string | null) => (name || "?").split(/\s+/).filter(Boolean).map((n) => n[0]).join("").toUpperCase().slice(0, 2) || "?";

/** Visitors only: the people you and this person are both connected to. */
export function MutualConnectionsCard({ data, firstName }: { data: MutualResult; firstName: string }) {
  const more = data.count - data.people.length;
  return (
    <section aria-labelledby="mutual-connections-title" className="rounded-lg border border-border/60 bg-card/60 p-5">
      <h2 id="mutual-connections-title" className="text-sm font-semibold">Mutual connections</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {data.count}{data.truncated ? "+" : ""} {data.count === 1 && !data.truncated ? "person" : "people"} you and {firstName} both know
      </p>
      <ul className="mt-3 space-y-1">
        {data.people.map((p) => (
          <li key={p.id}>
            <PersonLink person={{ id: p.id, username: p.username, full_name: p.full_name }} className="flex min-h-11 items-center gap-3 rounded-lg p-1 transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Avatar className="h-9 w-9 shrink-0"><AvatarImage src={p.avatar_url || undefined} alt="" /><AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary ">{initials(p.full_name)}</AvatarFallback></Avatar>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.full_name || "CONTRIVE8 member"}</span>
                {p.headline && <span className="block truncate text-xs text-muted-foreground">{p.headline}</span>}
              </span>
            </PersonLink>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="mt-2 text-xs text-muted-foreground">and {more}{data.truncated ? "+" : ""} more (showing {MUTUAL_PEOPLE_SHOWN})</p>}
    </section>
  );
}
