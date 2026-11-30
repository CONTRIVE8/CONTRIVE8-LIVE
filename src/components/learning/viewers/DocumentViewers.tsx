import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { AlertCircle, CheckCircle2, Clock, Download, ExternalLink, FileText, Loader2, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Card, CardContent } from "@/components/ui/card";
import { useMediaUrl, useRecordProgress, type LearningDetail } from "@/hooks/useLearning";
import { readingMinutes } from "@/lib/learning";
import { useAuth } from "@/contexts/AuthContext";

function Loading() { return <div className="flex h-64 items-center justify-center rounded-md bg-muted"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>; }
function Failed({ retry }: { retry: () => void }) {
  return <div role="alert" className="flex h-64 flex-col items-center justify-center gap-2 rounded-md bg-muted text-sm text-muted-foreground"><AlertCircle className="h-6 w-6" />Couldn't load the file.<Button size="sm" variant="outline" onClick={retry}>Try again</Button></div>;
}

/** "Mark as complete": the learner decides they've finished reading / studying (the server records it once). */
export function CompleteButton({ item, label = "Mark as complete" }: { item: LearningDetail; label?: string }) {
  const { user } = useAuth();
  const record = useRecordProgress(item.id);
  const done = item.my?.status === "completed" || record.isSuccess;
  if (!user || item.is_owner) return null;
  return done
    ? <span className="inline-flex items-center gap-1.5 text-sm font-medium text-success"><CheckCircle2 className="h-4 w-4" />Completed</span>
    : <Button onClick={() => record.mutate({ percent: 100, complete: true })} disabled={record.isPending}>{record.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}<CheckCircle2 className="mr-2 h-4 w-4" />{label}</Button>;
}

export function PdfViewer({ item }: { item: LearningDetail }) {
  const url = useMediaUrl(item.media_path);
  const dl = useMediaUrl(item.allow_download ? item.media_path : null, { download: `${item.title}.pdf` });
  return (
    <div className="space-y-3">
      {url.isLoading ? <Loading /> : url.isError || !url.data ? <Failed retry={() => void url.refetch()} /> : (
        <iframe title={item.title} src={`${url.data}#toolbar=${item.allow_download ? 1 : 0}&navpanes=0`} className="h-[75vh] w-full rounded-md border bg-background" />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {url.data && <Button variant="outline" size="sm" asChild><a href={url.data} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1.5 h-4 w-4" />Open in a new tab</a></Button>}
        {item.allow_download && dl.data && <Button variant="outline" size="sm" asChild><a href={dl.data}><Download className="mr-1.5 h-4 w-4" />Download</a></Button>}
        {item.page_count ? <span className="flex items-center gap-1 text-sm text-muted-foreground"><FileText className="h-4 w-4" />{item.page_count} pages</span> : null}
        <span className="flex-1" /><CompleteButton item={item} label="I've finished reading" />
      </div>
    </div>
  );
}

export function ImageViewer({ item }: { item: LearningDetail }) {
  const url = useMediaUrl(item.media_path);
  const dl = useMediaUrl(item.allow_download ? item.media_path : null, { download: item.title });
  const [zoom, setZoom] = useState(false);
  return (
    <div className="space-y-3">
      {url.isLoading ? <Loading /> : url.isError || !url.data ? <Failed retry={() => void url.refetch()} /> : (
        <div className={zoom ? "max-h-[80vh] overflow-auto rounded-md border bg-muted/30" : "flex justify-center rounded-md border bg-muted/30 p-2"}>
          <img src={url.data} alt={item.title} className={zoom ? "max-w-none cursor-zoom-out" : "max-h-[75vh] cursor-zoom-in object-contain"} onClick={() => setZoom((z) => !z)} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => setZoom((z) => !z)}>{zoom ? <ZoomOut className="mr-1.5 h-4 w-4" /> : <ZoomIn className="mr-1.5 h-4 w-4" />}{zoom ? "Fit to screen" : "Zoom"}</Button>
        {item.allow_download && dl.data && <Button variant="outline" size="sm" asChild><a href={dl.data}><Download className="mr-1.5 h-4 w-4" />Download</a></Button>}
        <span className="flex-1" /><CompleteButton item={item} label="Mark as viewed" />
      </div>
    </div>
  );
}

/** Markdown lesson with reading time and a progress bar that follows the reader down the page. */
export function ArticleViewer({ item }: { item: LearningDetail }) {
  const { user } = useAuth();
  const record = useRecordProgress(item.id);
  const box = useRef<HTMLDivElement>(null);
  const [pct, setPct] = useState(item.my?.status === "completed" ? 100 : item.my?.percent ?? 0);
  const best = useRef(pct);
  const lastSent = useRef(0);
  const doneSent = useRef(item.my?.status === "completed");
  const mins = readingMinutes(item.body);

  useEffect(() => {
    if (!user || item.is_owner) return;
    const onScroll = () => {
      const el = box.current; if (!el) return;
      const r = el.getBoundingClientRect();
      const total = r.height - window.innerHeight * 0.6;
      const read = total <= 0 ? 100 : Math.max(0, Math.min(100, Math.round(((-r.top + window.innerHeight * 0.4) / (r.height)) * 100)));
      if (read > best.current) { best.current = read; setPct(read); }
      if (best.current >= 95 && !doneSent.current) { doneSent.current = true; record.mutate({ percent: 100, complete: true }); }
      else if (best.current - lastSent.current >= 20) { lastSent.current = best.current; record.mutate({ percent: best.current }); }
    };
    window.addEventListener("scroll", onScroll, { passive: true }); onScroll();
    return () => window.removeEventListener("scroll", onScroll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, item.is_owner, item.id]);

  return (
    <article className="space-y-4">
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <span className="flex items-center gap-1"><Clock className="h-4 w-4" />{mins} min read</span>
        {user && !item.is_owner && <div className="flex flex-1 items-center gap-2"><Progress value={pct} className="h-1.5" aria-label={`${pct}% read`} /><span className="tabular-nums">{pct}%</span></div>}
      </div>
      <div ref={box} className="prose prose-neutral max-w-none dark:prose-invert prose-headings:scroll-mt-20 prose-img:rounded-lg prose-a:text-primary">
        <ReactMarkdown components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> }}>{item.body ?? ""}</ReactMarkdown>
      </div>
      <CompleteButton item={item} label="I've finished reading" />
    </article>
  );
}

export function LinkViewer({ item }: { item: LearningDetail }) {
  let host = item.external_url ?? "";
  try { host = new URL(item.external_url ?? "").hostname.replace(/^www\./, ""); } catch { /* keep the raw text */ }
  const open = useRecordProgress(item.id);
  return (
    <Card><CardContent className="flex flex-col items-start gap-4 p-6">
      <div className="flex items-center gap-3"><div className="rounded-lg bg-primary/10 p-3 text-primary"><ExternalLink className="h-6 w-6" /></div>
        <div><p className="font-medium">{item.title}</p><p className="text-sm text-muted-foreground">{host}</p></div></div>
      <p className="text-sm text-muted-foreground">This resource opens on another website. CONTRIVE8 isn't responsible for its content.</p>
      <div className="flex flex-wrap items-center gap-2">
        {item.external_url && <Button asChild onClick={() => open.mutate({ percent: 50 })}><a href={item.external_url} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-2 h-4 w-4" />Open resource</a></Button>}
        <CompleteButton item={item} label="I've finished" />
      </div>
    </CardContent></Card>
  );
}
