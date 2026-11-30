import { useRef } from "react";
import { Bookmark } from "lucide-react";
import { cn } from "@/lib/utils";
import { SAVED_SUBS, type SavedSub } from "@/lib/profileRules";
import { SavedContentTab, SavedHackathonsTab, SavedIdeasTab } from "@/components/profile/ProfileActivityTabs";

/**
 * The owner's Saved area: three sub-sections (Saved Content, Saved Ideas, Saved Hackathons) behind one Saved tab.
 * Everything here is a REFERENCE to the original record (nothing is copied, nothing is transferred to you), and only you can see it.
 */
export function SavedSection({ sub, onSub }: { sub: SavedSub; onSub: (s: SavedSub) => void }) {
  const refs = useRef<Partial<Record<SavedSub, HTMLButtonElement | null>>>({});
  const onKeyDown = (e: React.KeyboardEvent) => {
    const i = SAVED_SUBS.findIndex((x) => x.key === sub);
    const next = e.key === "ArrowRight" ? (i + 1) % SAVED_SUBS.length : e.key === "ArrowLeft" ? (i - 1 + SAVED_SUBS.length) % SAVED_SUBS.length : -1;
    if (next < 0) return;
    e.preventDefault();
    onSub(SAVED_SUBS[next].key);
    refs.current[SAVED_SUBS[next].key]?.focus();
  };
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2"><Bookmark className="h-4 w-4 text-primary" /><h2 className="text-base font-semibold">Saved</h2><span className="text-xs text-muted-foreground">Only you can see this</span></div>
      <div role="tablist" aria-label="Saved sections" onKeyDown={onKeyDown} className="grid grid-cols-3 gap-1 rounded-md bg-muted/40 p-1">
        {SAVED_SUBS.map((x) => (
          <button key={x.key} role="tab" type="button" id={`saved-tab-${x.key}`} aria-selected={sub === x.key} aria-controls="saved-panel" tabIndex={sub === x.key ? 0 : -1}
            ref={(el) => { refs.current[x.key] = el; }} onClick={() => onSub(x.key)}
            className={cn("rounded-lg px-2 py-2 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm",
              sub === x.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            {x.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="saved-panel" aria-labelledby={`saved-tab-${sub}`}>
        {sub === "content" && <SavedContentTab />}
        {sub === "ideas" && <SavedIdeasTab />}
        {sub === "hackathons" && <SavedHackathonsTab />}
      </div>
    </div>
  );
}
