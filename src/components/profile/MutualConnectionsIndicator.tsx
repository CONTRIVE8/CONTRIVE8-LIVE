import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { mutualSummary, useMutualPreview } from "@/hooks/useMutualConnections";

const initials = (name: string | null) => (name || "?").split(/\s+/).filter(Boolean).map((n) => n[0]).join("").toUpperCase().slice(0, 2) || "?";

/**
 * The LinkedIn-style line under the Connections count: a few avatars and "Ana, Ben and 26 other mutual connections".
 * Shown ONLY to a visitor, ONLY when there really are mutual connections. While loading, on error, or with none, it
 * renders nothing at all (never a misleading empty section). Clicking it opens the full list.
 */
export function MutualConnectionsIndicator({ profileId, enabled, onOpen }: { profileId: string; enabled: boolean; onOpen: () => void }) {
  const preview = useMutualPreview(profileId, enabled);
  const data = preview.data;
  if (!data || data.total <= 0) return null;

  const text = mutualSummary(data.total, data.people);
  return (
    <button type="button" onClick={onOpen} aria-haspopup="dialog" title={text}
      className="mt-3 flex min-h-11 w-full max-w-full items-center gap-2.5 rounded-lg py-1 text-left text-sm text-muted-foreground transition-colors hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto">
      <span className="flex shrink-0 -space-x-2" aria-hidden>
        {data.people.map((p) => (
          <Avatar key={p.id} className="h-7 w-7 border-2 border-card">
            <AvatarImage src={p.avatar_url || undefined} alt="" />
            <AvatarFallback className="bg-primary/10 text-[10px] font-semibold text-primary ">{initials(p.full_name)}</AvatarFallback>
          </Avatar>
        ))}
      </span>
      <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{text}</span>
    </button>
  );
}
