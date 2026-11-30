import { useState } from "react";
import { Link } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { Pin, Search, Star } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TypeIcon } from "@/components/learning/TypeIcon";
import { useAdminList, type LearningCardData, type ModerateAction } from "@/hooks/useLearning";
import { LEARNING_TYPES, STATUS_LABEL, typeLabel } from "@/lib/learning";
import { MODERATION_LABEL } from "@/lib/learningModeration";
import { ModerationDialog } from "./ModerationDialog";
import { ContentActions } from "./ContentActions";
import { EmptyBlock, ErrorBlock, LoadingBlock, ModerationBadge, Pager, PersonCell, StatusBadge } from "./adminShared";
import { itemPath, num } from "./adminUtils";

const PAGE = 20;
const ALL = "all";

const when = (i: LearningCardData) => {
  const d = i.updated_at ?? i.published_at;
  return d ? formatDistanceToNow(new Date(d), { addSuffix: true }) : "-";
};

export function TitleCell({ item }: { item: LearningCardData }) {
  return (
    <div className="min-w-0">
      <Link to={itemPath(item.id)} className="font-medium hover:underline line-clamp-2 break-words">{item.title}</Link>
      <div className="flex items-center gap-1 mt-0.5 text-xs text-muted-foreground">
        {item.is_featured && <span className="inline-flex items-center gap-0.5"><Star className="h-3 w-3" aria-hidden />Featured</span>}
        {item.is_pinned && <span className="inline-flex items-center gap-0.5"><Pin className="h-3 w-3" aria-hidden />Pinned</span>}
      </div>
      {item.moderation_reason && item.moderation_status && item.moderation_status !== "none" && (
        <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">Reason: {item.moderation_reason}</p>
      )}
    </div>
  );
}

/** Searchable, filterable, paginated moderation list. `fixedType` pins the type filter (used by Courses). */
export function ContentList({ fixedType, initialQuery = "" }: { fixedType?: string; initialQuery?: string }) {
  const [q, setQ] = useState(initialQuery);
  const [status, setStatus] = useState(ALL);
  const [type, setType] = useState(ALL);
  const [moderation, setModeration] = useState(ALL);
  const [reported, setReported] = useState(false);
  const [offset, setOffset] = useState(0);
  const [target, setTarget] = useState<{ item: LearningCardData; action: ModerateAction } | null>(null);

  const effectiveType = fixedType ?? (type === ALL ? null : type);
  const list = useAdminList({ q, status: status === ALL ? null : status, type: effectiveType, moderation: moderation === ALL ? null : moderation, reported, offset, limit: PAGE });
  const items = list.data?.items ?? [];
  const act = (item: LearningCardData, action: ModerateAction) => setTarget({ item, action });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input aria-label="Search content" className="pl-9" placeholder="Search by title" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
        </div>
        <Select value={status} onValueChange={(v) => { setStatus(v); setOffset(0); }}>
          <SelectTrigger className="sm:w-[160px]" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All statuses</SelectItem>
            {Object.entries(STATUS_LABEL).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={moderation} onValueChange={(v) => { setModeration(v); setOffset(0); }}>
          <SelectTrigger className="sm:w-[180px]" aria-label="Filter by moderation"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any moderation</SelectItem>
            {Object.entries(MODERATION_LABEL).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2 sm:px-1">
          <Switch id="only-reported" checked={reported} onCheckedChange={(v) => { setReported(v); setOffset(0); }} />
          <Label htmlFor="only-reported" className="whitespace-nowrap text-sm">Reported only</Label>
        </div>
        {!fixedType && (
          <Select value={type} onValueChange={(v) => { setType(v); setOffset(0); }}>
            <SelectTrigger className="sm:w-[180px]" aria-label="Filter by type"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All types</SelectItem>
              {LEARNING_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>

      {list.isLoading ? <LoadingBlock label="Loading content" />
        : list.isError ? <ErrorBlock error={list.error} onRetry={() => list.refetch()} />
        : items.length === 0 ? <EmptyBlock>No content matches these filters.</EmptyBlock>
        : (
          <>
            <div className="hidden md:block rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Title</TableHead><TableHead>Type</TableHead><TableHead>Mentor</TableHead><TableHead>Status</TableHead>
                    <TableHead className="text-right">Views</TableHead><TableHead className="text-right">Likes</TableHead><TableHead className="text-right">Comments</TableHead>
                    <TableHead>Updated</TableHead><TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((i) => (
                    <TableRow key={i.id}>
                      <TableCell className="max-w-[280px]"><TitleCell item={i} /></TableCell>
                      <TableCell><span className="inline-flex items-center gap-1.5 text-sm"><TypeIcon type={i.type} />{typeLabel(i.type)}</span></TableCell>
                      <TableCell className="max-w-[160px]"><PersonCell person={i.creator} /></TableCell>
                      <TableCell><div className="flex flex-wrap gap-1"><StatusBadge status={i.status} /><ModerationBadge status={i.moderation_status} />{(i.open_reports ?? 0) > 0 && <span className="text-xs text-destructive">{i.open_reports} report{i.open_reports === 1 ? "" : "s"}</span>}</div></TableCell>
                      <TableCell className="text-right">{num(i.views)}</TableCell>
                      <TableCell className="text-right">{num(i.likes)}</TableCell>
                      <TableCell className="text-right">{num(i.comments)}</TableCell>
                      <TableCell className="text-sm text-muted-foreground whitespace-nowrap">{when(i)}</TableCell>
                      <TableCell><ContentActions item={i} onAct={act} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <ul className="md:hidden space-y-3">
              {items.map((i) => (
                <li key={i.id}>
                  <Card><CardContent className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <TitleCell item={i} />
                      <ContentActions item={i} onAct={act} />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1"><TypeIcon type={i.type} />{typeLabel(i.type)}</span>
                      <StatusBadge status={i.status} /><ModerationBadge status={i.moderation_status} />
                      {(i.open_reports ?? 0) > 0 && <span className="text-destructive">{i.open_reports} report{i.open_reports === 1 ? "" : "s"}</span>}
                      <span>{when(i)}</span>
                    </div>
                    <PersonCell person={i.creator} />
                    <p className="text-xs text-muted-foreground">{num(i.views)} views · {num(i.likes)} likes · {num(i.comments)} comments</p>
                  </CardContent></Card>
                </li>
              ))}
            </ul>
            <Pager offset={offset} limit={PAGE} total={list.data?.total ?? 0} onChange={setOffset} />
          </>
        )}

      <ModerationDialog open={!!target} onOpenChange={(o) => { if (!o) setTarget(null); }} item={target?.item ?? null} action={target?.action ?? "hide"} />
    </div>
  );
}
