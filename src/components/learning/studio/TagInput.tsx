import { useId, useState } from "react";
import { X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { splitTags } from "@/lib/learning";

/** Type a tag and press Enter or comma. Pasting "a, b, c" adds all three. Backspace on an empty box removes the last tag. */
export function TagInput({ label, value, onChange, placeholder, hint, disabled }: {
  label: string; value: string[]; onChange: (tags: string[]) => void; placeholder?: string; hint?: string; disabled?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState("");

  const commit = (raw: string) => {
    const add = splitTags(raw);
    if (add.length) onChange(splitTags([...value, ...add].join(",")));
    setText("");
  };

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => (e.target.value.includes(",") ? commit(e.target.value) : setText(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); commit(text); }
          else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => commit(text)}
      />
      {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={`${label} added`}>
          {value.map((t) => (
            <li key={t}>
              <Badge variant="secondary" className="gap-1 pr-1">
                {t}
                <button type="button" disabled={disabled} className="rounded-full p-0.5 hover:bg-background/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                  aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((x) => x !== t))}>
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
