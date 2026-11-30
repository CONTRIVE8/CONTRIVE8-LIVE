import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { MentionSuggestion } from "@/hooks/useMentionAutocomplete";

export function MentionSuggestions({
  suggestions,
  onSelect,
}: {
  suggestions: MentionSuggestion[];
  onSelect: (username: string) => void;
}) {
  if (suggestions.length === 0) return null;

  const getInitials = (name: string | null) => {
    if (!name) return "U";
    return name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);
  };

  return (
    <div className="absolute z-50 bottom-full mb-1 left-0 right-0 max-w-xs bg-popover border border-border rounded-lg shadow-lg overflow-hidden">
      {suggestions.map((s) => (
        <button
          key={s.id}
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            if (s.username) onSelect(s.username);
          }}
          className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted/70 transition-colors text-left"
        >
          <Avatar className="h-6 w-6">
            <AvatarImage src={s.avatar_url || undefined} />
            <AvatarFallback className="text-[10px]">{getInitials(s.full_name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="text-sm font-medium truncate">{s.full_name || "User"}</p>
            <p className="text-xs text-muted-foreground truncate">@{s.username}</p>
          </div>
        </button>
      ))}
    </div>
  );
}
