import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Archive, ClipboardCheck, Copy, Eye, EyeOff, Heart, MessageSquare, MoreVertical, Pencil, Rocket, RotateCcw, Trash2, Trophy, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TypeIcon, typeGradient } from "@/components/learning/TypeIcon";
import { thumbnailUrl, type LearningCardData } from "@/hooks/useLearning";
import { compactCount, isSubmissionType, learningPath, typeLabel } from "@/lib/learning";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "./ConfirmDialog";
import { StatusBadge } from "./StatusBadge";
import { studioEditPath } from "./studioModel";
import { ModerationNotice, isHidden, isModerated, isRejected } from "./ModerationNotice";

export interface RowHandlers {
  onSetStatus: (id: string, status: "draft" | "published" | "unpublished" | "archived") => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  busyId: string | null;
}

const formatDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
const isRemoved = isRejected;

function Thumb({ item, className }: { item: LearningCardData; className?: string }) {
  const src = thumbnailUrl(item.thumbnail_path);
  return (
    <div className={cn("relative flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted/40", typeGradient(item.type), className)}>
      {src ? <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" /> : <TypeIcon type={item.type} className="h-5 w-5 text-foreground/60" />}
    </div>
  );
}

/** The moderator's decision and reason (see ModerationNotice). */
export function ModerationRowNotice({ item }: { item: LearningCardData }) {
  return <ModerationNotice item={item} editHref={`${studioEditPath(item.id)}?step=6`} />;
}

function RowActions({ item, handlers, onAskDelete }: { item: LearningCardData; handlers: RowHandlers; onAskDelete: (item: LearningCardData) => void }) {
  const removed = isRemoved(item);
  const hidden = isHidden(item);
  const busy = handlers.busyId === item.id;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={`Actions for ${item.title}`} disabled={busy}><MoreVertical className="h-4 w-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem asChild><Link to={studioEditPath(item.id)}><Pencil className="mr-2 h-4 w-4" />{removed ? "Open (read only)" : "Edit"}</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link to={learningPath(item.id)} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-2 h-4 w-4" />Preview</Link></DropdownMenuItem>
        {isSubmissionType(item.type) && item.status === "published" && (
          <DropdownMenuItem asChild><Link to={studioEditPath(item.id, "submissions")}><ClipboardCheck className="mr-2 h-4 w-4" />Review submissions</Link></DropdownMenuItem>
        )}
        {!removed && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => handlers.onDuplicate(item.id)}><Copy className="mr-2 h-4 w-4" />Duplicate</DropdownMenuItem>
            {item.status === "published" && <DropdownMenuItem onSelect={() => handlers.onSetStatus(item.id, "unpublished")}><EyeOff className="mr-2 h-4 w-4" />Unpublish</DropdownMenuItem>}
            {!hidden && (item.status === "draft" || item.status === "unpublished") && <DropdownMenuItem onSelect={() => handlers.onSetStatus(item.id, "published")}><Rocket className="mr-2 h-4 w-4" />{item.published_at ? "Republish" : "Publish"}</DropdownMenuItem>}
            {item.status === "archived" && <DropdownMenuItem onSelect={() => handlers.onSetStatus(item.id, "draft")}><RotateCcw className="mr-2 h-4 w-4" />Restore as draft</DropdownMenuItem>}
            {item.status !== "archived" && <DropdownMenuItem onSelect={() => handlers.onSetStatus(item.id, "archived")}><Archive className="mr-2 h-4 w-4" />Archive</DropdownMenuItem>}
            {item.status === "draft" && (
              <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => onAskDelete(item)}><Trash2 className="mr-2 h-4 w-4" />Delete draft</DropdownMenuItem>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Metric({ icon: Icon, value, label }: { icon: React.ElementType; value: number; label: string }) {
  return <span className="inline-flex items-center gap-1" title={label}><Icon className="h-3.5 w-3.5" aria-hidden /><span aria-hidden>{compactCount(value)}</span><span className="sr-only">{value} {label}</span></span>;
}

/** The mentor's content: a table from tablet width up, stacked cards on phones. */
export function StudioContentTable({ items, handlers }: { items: LearningCardData[]; handlers: RowHandlers }) {
  const [toDelete, setToDelete] = useState<LearningCardData | null>(null);
  const review = (r: LearningCardData) => isSubmissionType(r.type) && r.status === "published";

  return (
    <>
      {/* tablet and up */}
      <Card className="hidden overflow-hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[40%]">Content</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Views</TableHead>
              <TableHead className="text-right">Likes</TableHead>
              <TableHead className="text-right">Comments</TableHead>
              <TableHead className="text-right">Completions</TableHead>
              <TableHead>Updated</TableHead>
              <TableHead className="w-12"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((r) => (
              <Fragment key={r.id}>
                <TableRow>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <Thumb item={r} className="h-12 w-20" />
                      <div className="min-w-0">
                        <Link to={studioEditPath(r.id)} className="line-clamp-2 font-medium hover:text-primary hover:underline">{r.title}</Link>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1"><TypeIcon type={r.type} className="h-3 w-3" />{typeLabel(r.type)}</span>
                          {review(r) && <Link to={studioEditPath(r.id, "submissions")} className="inline-flex items-center gap-1 font-medium text-primary hover:underline"><ClipboardCheck className="h-3 w-3" />Review submissions</Link>}
                        </div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell><StatusBadge status={r.status} /></TableCell>
                  <TableCell className="text-right tabular-nums">{compactCount(r.views)}</TableCell>
                  <TableCell className="text-right tabular-nums">{compactCount(r.likes)}</TableCell>
                  <TableCell className="text-right tabular-nums">{compactCount(r.comments)}</TableCell>
                  <TableCell className="text-right tabular-nums">{compactCount(r.completions)}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{formatDate(r.updated_at)}</TableCell>
                  <TableCell><RowActions item={r} handlers={handlers} onAskDelete={setToDelete} /></TableCell>
                </TableRow>
                {isModerated(r) && (
                  <TableRow className="hover:bg-transparent"><TableCell colSpan={8} className="pt-0"><ModerationRowNotice item={r} /></TableCell></TableRow>
                )}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </Card>

      {/* phones */}
      <ul className="space-y-3 md:hidden">
        {items.map((r) => (
          <li key={r.id}>
            <Card className="space-y-3 p-3">
              <div className="flex items-start gap-3">
                <Thumb item={r} className="h-14 w-24" />
                <div className="min-w-0 flex-1">
                  <Link to={studioEditPath(r.id)} className="line-clamp-2 font-medium hover:text-primary">{r.title}</Link>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1"><TypeIcon type={r.type} className="h-3 w-3" />{typeLabel(r.type)}</span>
                    <StatusBadge status={r.status} />
                  </div>
                </div>
                <RowActions item={r} handlers={handlers} onAskDelete={setToDelete} />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <Metric icon={Eye} value={r.views} label="views" />
                <Metric icon={Heart} value={r.likes} label="likes" />
                <Metric icon={MessageSquare} value={r.comments} label="comments" />
                <Metric icon={Trophy} value={r.completions} label="completions" />
                {r.updated_at && <span className="ml-auto">Updated {formatDate(r.updated_at)}</span>}
              </div>
              {review(r) && <Button asChild size="sm" variant="outline" className="w-full"><Link to={studioEditPath(r.id, "submissions")}><ClipboardCheck className="mr-1.5 h-4 w-4" />Review submissions</Link></Button>}
              {isModerated(r) && <ModerationRowNotice item={r} />}
            </Card>
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(o) => { if (!o) setToDelete(null); }}
        title="Delete this draft?"
        description={`“${toDelete?.title ?? ""}” will be deleted permanently. This can't be undone.`}
        confirmLabel="Delete draft"
        onConfirm={() => { if (toDelete) handlers.onDelete(toDelete.id); setToDelete(null); }}
      />
    </>
  );
}
