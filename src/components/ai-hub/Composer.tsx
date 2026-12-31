import { useEffect, useId, useRef, useState } from "react";
import { ArrowUp, Save, FileText, Loader2, Paperclip, X } from "lucide-react";
import { ACCEPT, formatSize, type Attachment } from "@/lib/attachments";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface Props {
  value: string; onChange: (v: string) => void; onSend: () => void; busy?: boolean; disabled?: boolean;
  workspace?: boolean; saveOnly?: boolean;
  placeholder?: string; autoFocusKey?: string | null; children?: React.ReactNode;
  /** file attachments: shown as chips; omit onFiles to hide the paperclip (e.g. in embedded chats) */
  attachments?: Attachment[]; reading?: string[]; onFiles?: (files: File[]) => void; onRemoveAttachment?: (id: string) => void;
}

/** Rounded, auto-growing message box. Enter sends, Shift+Enter adds a line, and a message is never sent mid-IME composition. */
export function Composer({ value, onChange, onSend, busy, disabled, workspace = false, saveOnly = false, placeholder, autoFocusKey, children, attachments = [], reading = [], onFiles, onRemoveAttachment }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const composerId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [value]);
  useEffect(() => { ref.current?.focus(); }, [autoFocusKey]);
  const canSend = (value.trim().length > 0 || attachments.length > 0) && reading.length === 0 && !busy && !disabled;
  return (
    <div className="w-full">
      {children}
      <form onSubmit={(e) => { e.preventDefault(); if (canSend) onSend(); }}
        onDragOver={onFiles ? (e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrag(true); } } : undefined}
        onDragLeave={() => setDrag(false)}
        onDrop={onFiles ? (e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) onFiles(Array.from(e.dataTransfer.files)); } : undefined}
        className={cn("relative border bg-card shadow-sm transition-shadow focus-within:ring-2 focus-within:ring-ring/60 focus-within:border-ring/50", workspace ? "rounded-2xl" : "rounded-lg", drag && "ring-2 ring-primary/60 border-primary/50")}>
        {(attachments.length > 0 || reading.length > 0) && (
          <ul className="flex flex-wrap gap-2 px-4 pt-3" aria-label="Attached files">
            {attachments.map((a) => (
              <li key={a.id} className="flex max-w-[260px] items-center gap-2 rounded-md border bg-secondary/60 py-1.5 pl-2.5 pr-1.5 text-xs">
                <FileText className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0"><span className="block truncate font-medium">{a.name}</span><span className="block text-[11px] text-muted-foreground">{formatSize(a.size)}{a.truncated ? " · trimmed to fit" : ""}</span></span>
                <button type="button" onClick={() => onRemoveAttachment?.(a.id)} aria-label={`Remove ${a.name}`} className="rounded-full p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="h-3.5 w-3.5" /></button>
              </li>
            ))}
            {reading.map((n) => <li key={n} className="flex items-center gap-2 rounded-md border border-dashed px-2.5 py-1.5 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />Reading {n}…</li>)}
          </ul>
        )}
        <label htmlFor={composerId} className="sr-only">Message CONTRIVER AI</label>
        <textarea id={composerId} ref={ref} rows={1} value={value} disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (canSend) onSend(); } }}
          placeholder={placeholder}
          className={cn("block w-full resize-none bg-transparent py-4 pr-14 text-[15px] leading-6 outline-none placeholder:text-muted-foreground min-h-[56px] max-h-[200px] rounded-lg disabled:opacity-60", workspace ? "min-h-[72px] pl-4 pr-4 pb-12" : onFiles ? "pl-14" : "pl-5")} />
        {onFiles && (
          <>
            <input ref={fileRef} type="file" multiple accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) onFiles(f); }} />
            <Button type="button" variant="ghost" size="icon" onClick={() => fileRef.current?.click()} disabled={disabled || busy} aria-label="Attach files" title="Attach files (txt, csv, json, PDF, Word)"
              className="absolute left-2.5 bottom-2.5 h-9 w-9 rounded-full text-muted-foreground hover:text-foreground"><Paperclip className="h-[18px] w-[18px]" /></Button>
          </>
        )}
        <Button type="submit" size="icon" disabled={!canSend} aria-label={saveOnly ? "Save message" : busy ? "Sending" : "Send message"}
          className={cn("absolute right-2.5 bottom-2.5 h-9 w-9 rounded-full transition-opacity", !canSend && "opacity-40")}>
          {busy ? <Loader2 className="h-[18px] w-[18px] animate-spin" /> : saveOnly ? <Save className="h-4 w-4" /> : <ArrowUp className="h-[18px] w-[18px]" />}
        </Button>
      </form>
      <p className="mt-2 text-center text-[11px] text-muted-foreground">{saveOnly ? "AI replies are paused. Enter saves your message in this chat. Shift+Enter adds a line." : "Enter to send · Shift+Enter for a new line · AI can make mistakes; check important facts."}</p>
    </div>
  );
}
