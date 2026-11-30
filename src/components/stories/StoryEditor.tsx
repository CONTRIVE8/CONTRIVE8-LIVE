import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle, ArrowLeft, Bold, CheckCircle2, Code2, Eye, Heading1, Heading2, Heading3, ImagePlus, Italic, Link2, List, ListOrdered, Loader2, Minus, Pencil,
  Plus, Quote, Save, Send, Trash2, Video, X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { useSaveStory, useSetStoryStatus, useStoryCategories, useUploadStoryImage, type StoryFull } from "@/hooks/useStories";
import { ArticleBody } from "@/components/stories/ArticleBody";
import { StoryAuthorLine, StoryCover } from "@/components/stories/StoryCard";
import {
  MAX_REFS, MAX_TAGS, STORY_SUBTITLE_MAX, STORY_TITLE_MAX, isHttps, normaliseTags, parseVideoUrl, plainText, publishProblems, validateDraft, type StoryDraftInput,
} from "@/lib/stories";
import { applyFormat, imageMarkdown, insertBlock, insertLink, videoMarkdown, type Format } from "@/lib/storyEditor";

interface Props {
  mentorId: string;
  author: { name: string; avatar_url: string | null; headline: string | null };
  story?: StoryFull;
}

const TOOLS: { f?: Format; id: string; label: string; Icon: typeof Bold }[] = [
  { f: "h1", id: "h1", label: "Heading 1", Icon: Heading1 }, { f: "h2", id: "h2", label: "Heading 2", Icon: Heading2 }, { f: "h3", id: "h3", label: "Heading 3", Icon: Heading3 },
  { f: "bold", id: "b", label: "Bold", Icon: Bold }, { f: "italic", id: "i", label: "Italic", Icon: Italic },
  { f: "ul", id: "ul", label: "Bulleted list", Icon: List }, { f: "ol", id: "ol", label: "Numbered list", Icon: ListOrdered }, { f: "quote", id: "q", label: "Quote", Icon: Quote },
  { f: "code", id: "c", label: "Code block", Icon: Code2 }, { f: "divider", id: "d", label: "Divider", Icon: Minus },
];

/** The writing screen: a distraction-free editor with a formatting toolbar, a live preview of the finished article, a publish checklist, and drafts that are never published by accident. */
export function StoryEditor({ mentorId, author, story }: Props) {
  const nav = useNavigate(); const { toast } = useToast();
  const cats = useStoryCategories(); const save = useSaveStory(); const setStatus = useSetStoryStatus(); const upload = useUploadStoryImage();
  const [id, setId] = useState(story?.id);
  const [status, setSt] = useState(story?.status ?? "draft");
  const [title, setTitle] = useState(story?.title ?? ""); const [subtitle, setSubtitle] = useState(story?.subtitle ?? "");
  const [content, setContent] = useState(story?.content ?? ""); const [category, setCategory] = useState(story?.category ?? "");
  const [tagText, setTagText] = useState((story?.tags ?? []).join(", ")); const [cover, setCover] = useState<string | null>(story?.cover_url ?? null);
  const [refs, setRefs] = useState<{ title: string; url: string }[]>(story?.source_links ?? []);
  const [tab, setTab] = useState<"write" | "preview">("write");
  const [dirty, setDirty] = useState(false);
  const [dlg, setDlg] = useState<null | "image" | "video" | "link" | "publish">(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const touch = <T,>(set: (v: T) => void) => (v: T) => { set(v); setDirty(true); };

  const tags = useMemo(() => normaliseTags(tagText), [tagText]);
  const input: StoryDraftInput = { title, subtitle, content, category, tags, refs, cover_url: cover };
  const problems = useMemo(() => publishProblems(input), [title, subtitle, content, category, cover, refs]); // eslint-disable-line react-hooks/exhaustive-deps
  const blocking = problems.filter((p) => !p.startsWith("Add a cover"));
  const words = plainText(content).split(/\s+/).filter(Boolean).length;
  const isLive = status === "published";

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const edit = useCallback((fn: (t: string, s: number, e: number) => { text: string; start: number; end: number }) => {
    const el = ta.current; const s = el?.selectionStart ?? content.length; const e = el?.selectionEnd ?? content.length;
    const r = fn(content, s, e); setContent(r.text); setDirty(true);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(r.start, r.end); });
  }, [content]);

  const titleRef = useRef<HTMLInputElement>(null);
  const doSave = (target: "draft" | "published" | "archived", then?: () => void) => {
    // A draft should never be lost for want of a title: borrow one from the subtitle or the first line of the body, and show it.
    let t = title;
    if (target === "draft" && !t.trim()) {
      const guess = (subtitle.trim() || content.split("\n").map((l) => l.replace(/^[#>\-*\d.\s]+/, "").trim()).find(Boolean) || "").slice(0, STORY_TITLE_MAX);
      if (guess) { t = guess; setTitle(guess); }
    }
    const e = validateDraft({ ...input, title: t });
    if (e) { toast({ title: "Can't save yet", description: e, variant: "destructive" }); if (!title.trim()) { setTab("write"); requestAnimationFrame(() => titleRef.current?.focus()); } return; }
    if (target === "published" && blocking.length) { setDlg("publish"); return; }
    save.mutate({ id, mentorId, title: t, subtitle, content, category: category || "other", tags, cover_url: cover, source_links: refs.filter((r) => r.url), status: target }, {
      onSuccess: (r) => { setId(r.id); setSt(target); setDirty(false); then?.(); if (!id && target !== "published") nav(`/dashboard/mentor/stories/${r.id}/edit`, { replace: true }); },
    });
  };

  const pickCover = async (f: File | undefined) => {
    if (!f) return;
    try { setCover(await upload.mutateAsync(f)); setDirty(true); } catch (e) { toast({ title: "Couldn't use that image", description: (e as Error).message, variant: "destructive" }); }
  };

  const preview = (
    <article className="mx-auto max-w-3xl space-y-6">
      <div className="aspect-[2/1] overflow-hidden rounded-lg border bg-muted"><StoryCover story={{ cover_url: cover, category_label: cats.data?.find((c) => c.slug === category)?.label ?? "Story", title }} /></div>
      <div className="space-y-3">
        <Badge variant="secondary" className="bg-primary/10 text-primary">{cats.data?.find((c) => c.slug === category)?.label ?? "Choose a category"}</Badge>
        <h1 className="font-display text-3xl font-bold leading-tight sm:text-4xl">{title || "Your title"}</h1>
        {subtitle && <p className="text-lg text-muted-foreground">{subtitle}</p>}
        <StoryAuthorLine story={{ mentor_id: mentorId, author: { ...author, username: null, verified: true }, published_at: new Date().toISOString(), reading_minutes: Math.max(1, Math.round(words / 220)) }} linkProfile={false} showWhen={false} />
        <p className="text-xs text-muted-foreground">{Math.max(1, Math.round(words / 220))} min read</p>
      </div>
      {content.trim() ? <ArticleBody content={content} /> : <p className="text-muted-foreground">Nothing to preview yet. Start writing.</p>}
      {tags.length > 0 && <ul className="flex flex-wrap gap-2">{tags.map((t) => <li key={t} className="rounded-full bg-secondary/60 px-3 py-1 text-sm text-muted-foreground">#{t}</li>)}</ul>}
      {refs.filter((r) => r.url).length > 0 && <section aria-label="References" className="rounded-md border p-4"><h2 className="mb-2 text-sm font-semibold">References</h2><ul className="list-disc space-y-1 pl-5 text-sm">{refs.filter((r) => r.url).map((r, i) => <li key={i}><a className="text-primary underline" href={isHttps(r.url) ? r.url : undefined} target="_blank" rel="noopener noreferrer nofollow">{r.title || r.url}</a></li>)}</ul></section>}
    </article>
  );

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" size="sm" className="gap-2" onClick={() => { if (!dirty || window.confirm("You have unsaved changes. Leave without saving?")) nav("/dashboard/mentor/stories"); }}><ArrowLeft className="h-4 w-4" />My stories</Button>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={isLive ? "border-success/50 text-success" : ""}>{isLive ? "Published" : status === "archived" ? "Archived" : "Draft"}{dirty ? " · unsaved changes" : ""}</Badge>
          <div role="tablist" aria-label="Editor view" className="inline-flex rounded-full border p-0.5">
            <Button role="tab" aria-selected={tab === "write"} size="sm" variant={tab === "write" ? "default" : "ghost"} className="h-8 rounded-full" onClick={() => setTab("write")}><Pencil className="mr-1 h-3.5 w-3.5" />Write</Button>
            <Button role="tab" aria-selected={tab === "preview"} size="sm" variant={tab === "preview" ? "default" : "ghost"} className="h-8 rounded-full" onClick={() => setTab("preview")}><Eye className="mr-1 h-3.5 w-3.5" />Preview</Button>
          </div>
          {!isLive && <Button variant="secondary" size="sm" disabled={save.isPending} onClick={() => doSave("draft")}>{save.isPending && !setStatus.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}Save draft</Button>}
          {isLive && id && <Button variant="outline" size="sm" disabled={save.isPending} onClick={() => doSave("archived", () => nav("/dashboard/mentor/stories"))}>Archive</Button>}
          <Button size="sm" disabled={save.isPending} onClick={() => doSave("published")}><Send className="mr-1 h-4 w-4" />{isLive ? "Update published story" : "Publish story"}</Button>
        </div>
      </div>

      {tab === "preview" ? preview : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="space-y-4">
            <div className="space-y-3 rounded-lg border bg-card/40 p-4">
              <div className="space-y-1.5">
                <label htmlFor="ed-title" className="text-sm font-semibold">Title <span className="text-destructive" aria-hidden="true">*</span></label>
                <Input id="ed-title" ref={titleRef} autoFocus={!story} value={title} onChange={(e) => touch(setTitle)(e.target.value)} maxLength={STORY_TITLE_MAX} placeholder="e.g. How I built my first startup from zero" aria-required="true" className="h-14 font-display text-xl font-bold sm:text-2xl" />
                <p className="text-xs text-muted-foreground">{title.trim().length}/{STORY_TITLE_MAX} · required</p>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="ed-sub" className="text-sm font-semibold">Subtitle <span className="font-normal text-muted-foreground">(optional)</span></label>
                <Input id="ed-sub" value={subtitle} onChange={(e) => touch(setSubtitle)(e.target.value)} maxLength={STORY_SUBTITLE_MAX} placeholder="A short description shown on the feed card" />
              </div>
            </div>
            <TooltipProvider delayDuration={200}>
              <div role="toolbar" aria-label="Formatting" className="sticky top-14 z-10 flex flex-wrap items-center gap-0.5 rounded-md border bg-card p-1">
                {TOOLS.map(({ f, id: tid, label, Icon }) => (
                  <Tooltip key={tid}><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={label} onMouseDown={(e) => e.preventDefault()} onClick={() => edit((t, s, e) => applyFormat(t, s, e, f!))}><Icon className="h-4 w-4" /></Button></TooltipTrigger><TooltipContent>{label}</TooltipContent></Tooltip>
                ))}
                <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
                <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Link" onClick={() => setDlg("link")}><Link2 className="h-4 w-4" /></Button></TooltipTrigger><TooltipContent>Link</TooltipContent></Tooltip>
                <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Image with caption" onClick={() => setDlg("image")}><ImagePlus className="h-4 w-4" /></Button></TooltipTrigger><TooltipContent>Image with caption</TooltipContent></Tooltip>
                <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Video" onClick={() => setDlg("video")}><Video className="h-4 w-4" /></Button></TooltipTrigger><TooltipContent>Video (YouTube, Vimeo, Loom)</TooltipContent></Tooltip>
              </div>
            </TooltipProvider>
            <Textarea ref={ta} value={content} onChange={(e) => touch(setContent)(e.target.value)} aria-label="Story content" placeholder={"Tell your story…\n\nUse the toolbar for headings, lists, quotes, images and video. Select text first to format it."}
              className="min-h-[28rem] resize-y rounded-md bg-card p-5 font-sans text-base leading-relaxed" />
            <p className="text-xs text-muted-foreground">{words.toLocaleString()} words · about {Math.max(1, Math.round(words / 220))} min read</p>
          </div>

          <aside className="space-y-5" aria-label="Story details">
            <section className="space-y-2 rounded-lg border bg-card p-4">
              <Label>Cover image</Label>
              <div className="aspect-[16/9] overflow-hidden rounded-md border bg-muted"><StoryCover story={{ cover_url: cover, category_label: "Cover", title }} /></div>
              <div className="flex gap-2">
                <Button asChild variant="outline" size="sm" className="flex-1"><label className="cursor-pointer">{upload.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ImagePlus className="mr-1 h-4 w-4" />}{cover ? "Replace" : "Upload"}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" onChange={(e) => { void pickCover(e.target.files?.[0]); e.target.value = ""; }} /></label></Button>
                {cover && <Button variant="ghost" size="sm" onClick={() => touch(setCover)(null)} aria-label="Remove the cover image"><X className="h-4 w-4" /></Button>}
              </div>
              <p className="text-xs text-muted-foreground">JPG, PNG, WebP or GIF, up to 5 MB.</p>
            </section>
            <section className="space-y-2 rounded-lg border bg-card p-4">
              <Label htmlFor="ed-cat">Category *</Label>
              <Select value={category} onValueChange={touch(setCategory)}><SelectTrigger id="ed-cat"><SelectValue placeholder="Choose a category" /></SelectTrigger>
                <SelectContent>{(cats.data ?? []).map((c) => <SelectItem key={c.slug} value={c.slug}>{c.label}</SelectItem>)}</SelectContent></Select>
              <Label htmlFor="ed-tags" className="pt-2">Tags</Label>
              <Input id="ed-tags" value={tagText} onChange={(e) => touch(setTagText)(e.target.value)} placeholder="hiring, fundraising, saas" />
              <p className="text-xs text-muted-foreground">Separate with commas. Up to {MAX_TAGS}.{tags.length ? ` Using: ${tags.map((t) => "#" + t).join(" ")}` : ""}</p>
            </section>
            <section className="space-y-2 rounded-lg border bg-card p-4">
              <div className="flex items-center justify-between"><Label>References (optional)</Label>
                <Button type="button" variant="ghost" size="sm" disabled={refs.length >= MAX_REFS} onClick={() => touch(setRefs)([...refs, { title: "", url: "" }])}><Plus className="mr-1 h-3 w-3" />Add</Button></div>
              {refs.length === 0 && <p className="text-xs text-muted-foreground">Link to sources, talks or articles you mention.</p>}
              {refs.map((r, i) => (
                <div key={i} className="space-y-1 rounded-lg border p-2">
                  <Input value={r.title} onChange={(e) => touch(setRefs)(refs.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} placeholder="Title" maxLength={120} aria-label={`Reference ${i + 1} title`} />
                  <div className="flex gap-1"><Input value={r.url} onChange={(e) => touch(setRefs)(refs.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} placeholder="https://…" aria-label={`Reference ${i + 1} link`} aria-invalid={!!r.url && !isHttps(r.url)} />
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove reference ${i + 1}`} onClick={() => touch(setRefs)(refs.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button></div>
                  {r.url && !isHttps(r.url) && <p className="text-xs text-destructive">Links must start with https://</p>}
                </div>
              ))}
            </section>
            <section className="space-y-2 rounded-lg border bg-card p-4" aria-live="polite">
              <h2 className="text-sm font-semibold">Before you publish</h2>
              {problems.length === 0 ? <p className="flex items-center gap-2 text-sm text-success"><CheckCircle2 className="h-4 w-4" />Ready to publish.</p> : (
                <ul className="space-y-1.5 text-sm">{problems.map((p) => <li key={p} className="flex gap-2 text-muted-foreground"><AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${p.startsWith("Add a cover") ? "text-muted-foreground" : "text-warning"}`} />{p}</li>)}</ul>
              )}
              <p className="text-xs text-muted-foreground">Nothing goes live until you press Publish. Drafts are private to you.</p>
            </section>
          </aside>
        </div>
      )}

      {dlg === "image" && <ImageDialog upload={upload} onClose={() => setDlg(null)} onInsert={(url, cap) => { edit((t, s, e) => insertBlock(t, s, e, imageMarkdown(url, cap))); setDlg(null); }} />}
      {dlg === "video" && <VideoDialog onClose={() => setDlg(null)} onInsert={(url) => { edit((t, s, e) => insertBlock(t, s, e, videoMarkdown(url))); setDlg(null); }} />}
      {dlg === "link" && <LinkDialog onClose={() => setDlg(null)} selected={ta.current ? content.slice(ta.current.selectionStart, ta.current.selectionEnd) : ""} onInsert={(url, label) => { edit((t, s, e) => insertLink(t, s, e, url, label)); setDlg(null); }} />}
      <Dialog open={dlg === "publish"} onOpenChange={(o) => !o && setDlg(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Almost there</DialogTitle><DialogDescription>A few things need finishing before this story can go live. Your work is safe: save it as a draft any time.</DialogDescription></DialogHeader>
          <ul className="space-y-2 text-sm">{blocking.map((p) => <li key={p} className="flex gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />{p}</li>)}</ul>
          <DialogFooter><Button variant="outline" onClick={() => setDlg(null)}>Keep editing</Button>{!isLive && <Button onClick={() => { setDlg(null); doSave("draft"); }}>Save as draft</Button>}</DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ImageDialog({ upload, onClose, onInsert }: { upload: ReturnType<typeof useUploadStoryImage>; onClose: () => void; onInsert: (url: string, caption: string) => void }) {
  const { toast } = useToast(); const [url, setUrl] = useState(""); const [cap, setCap] = useState("");
  const pick = async (f?: File) => { if (!f) return; try { setUrl(await upload.mutateAsync(f)); } catch (e) { toast({ title: "Couldn't use that image", description: (e as Error).message, variant: "destructive" }); } };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Add an image</DialogTitle><DialogDescription>Upload a picture and give it a caption. The caption is also its description for screen readers.</DialogDescription></DialogHeader>
        {url ? <img src={url} alt="" className="max-h-48 w-full rounded-lg border object-contain" /> : (
          <Button asChild variant="outline"><label className="cursor-pointer">{upload.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ImagePlus className="mr-2 h-4 w-4" />}Choose an image<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} /></label></Button>
        )}
        <div className="space-y-1"><Label htmlFor="im-cap">Caption</Label><Input id="im-cap" value={cap} onChange={(e) => setCap(e.target.value)} maxLength={200} placeholder="What does this show?" /></div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!url} onClick={() => onInsert(url, cap)}>Insert image</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
function VideoDialog({ onClose, onInsert }: { onClose: () => void; onInsert: (url: string) => void }) {
  const [url, setUrl] = useState(""); const e = url.trim() ? parseVideoUrl(url) : null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Embed a video</DialogTitle><DialogDescription>Paste a YouTube, Vimeo or Loom link.</DialogDescription></DialogHeader>
        <Input value={url} onChange={(x) => setUrl(x.target.value)} placeholder="https://www.youtube.com/watch?v=…" aria-label="Video link" aria-invalid={!!url.trim() && !e} autoFocus />
        {url.trim() && !e && <p role="alert" className="text-sm text-destructive">That isn't a supported video link. Use YouTube, Vimeo or Loom.</p>}
        {e && <p className="text-sm text-success">{e.provider} video found.</p>}
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!e} onClick={() => onInsert(url)}>Insert video</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
function LinkDialog({ onClose, onInsert, selected }: { onClose: () => void; onInsert: (url: string, label?: string) => void; selected: string }) {
  const [url, setUrl] = useState("https://"); const [label, setLabel] = useState(selected); const ok = isHttps(url) && url.trim().length > 10;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Add a link</DialogTitle><DialogDescription>Links must start with https://</DialogDescription></DialogHeader>
        <div className="space-y-1"><Label htmlFor="ln-url">Address</Label><Input id="ln-url" value={url} onChange={(e) => setUrl(e.target.value)} aria-invalid={!ok} autoFocus /></div>
        <div className="space-y-1"><Label htmlFor="ln-l">Text to show</Label><Input id="ln-l" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Optional" /></div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!ok} onClick={() => onInsert(url.trim(), label.trim() || undefined)}>Insert link</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
