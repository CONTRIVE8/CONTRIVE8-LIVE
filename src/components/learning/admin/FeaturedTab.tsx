import { useState } from "react";
import { Pin, PinOff, Search, Star, StarOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAdminList, useModerate, type LearningCardData } from "@/hooks/useLearning";
import { typeLabel } from "@/lib/learning";
import { EmptyBlock, ErrorBlock, LoadingBlock, PersonCell } from "./adminShared";
import { TitleCell } from "./ContentList";

function Row({ item, busy, onFeature, onPin }: { item: LearningCardData; busy: boolean; onFeature: () => void; onPin: () => void }) {
  return (
    <li className="flex items-start justify-between gap-3 py-3 border-b last:border-0">
      <div className="min-w-0 space-y-1">
        <TitleCell item={item} />
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span>{typeLabel(item.type)}</span><PersonCell person={item.creator} /></div>
      </div>
      <div className="flex shrink-0 gap-1">
        <Button size="sm" variant="outline" disabled={busy} onClick={onFeature} aria-label={`${item.is_featured ? "Unfeature" : "Feature"} ${item.title}`}>
          {item.is_featured ? <StarOff className="h-4 w-4 sm:mr-1" aria-hidden /> : <Star className="h-4 w-4 sm:mr-1" aria-hidden />}
          <span className="hidden sm:inline">{item.is_featured ? "Unfeature" : "Feature"}</span>
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onPin} aria-label={`${item.is_pinned ? "Unpin" : "Pin"} ${item.title}`}>
          {item.is_pinned ? <PinOff className="h-4 w-4 sm:mr-1" aria-hidden /> : <Pin className="h-4 w-4 sm:mr-1" aria-hidden />}
          <span className="hidden sm:inline">{item.is_pinned ? "Unpin" : "Pin"}</span>
        </Button>
      </div>
    </li>
  );
}

export function FeaturedTab() {
  const [q, setQ] = useState("");
  const moderate = useModerate();
  const featured = useAdminList({ status: "published", limit: 60 });
  const search = useAdminList({ q, status: "published", limit: 10 });
  const featuredItems = (featured.data?.items ?? []).filter((i) => i.is_featured);
  const candidates = q.trim() ? (search.data?.items ?? []).filter((i) => !i.is_featured) : [];
  const toggleFeature = (i: LearningCardData) => moderate.mutate({ id: i.id, action: i.is_featured ? "unfeature" : "feature" });
  const togglePin = (i: LearningCardData) => moderate.mutate({ id: i.id, action: i.is_pinned ? "unpin" : "pin" });

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader><CardTitle className="text-base">Featured now</CardTitle></CardHeader>
        <CardContent>
          {featured.isLoading ? <LoadingBlock label="Loading featured" />
            : featured.isError ? <ErrorBlock error={featured.error} onRetry={() => featured.refetch()} />
            : featuredItems.length === 0 ? <EmptyBlock>Nothing is featured yet. Search to feature something.</EmptyBlock>
            : <ul>{featuredItems.map((i) => <Row key={i.id} item={i} busy={moderate.isPending} onFeature={() => toggleFeature(i)} onPin={() => togglePin(i)} />)}</ul>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">Feature more</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden />
            <Input aria-label="Search published content to feature" className="pl-9" placeholder="Search published content" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {!q.trim() ? <EmptyBlock>Type a title to find published content.</EmptyBlock>
            : search.isLoading ? <LoadingBlock label="Searching" />
            : search.isError ? <ErrorBlock error={search.error} onRetry={() => search.refetch()} />
            : candidates.length === 0 ? <EmptyBlock>No matching published content that is not already featured.</EmptyBlock>
            : <ul>{candidates.map((i) => <Row key={i.id} item={i} busy={moderate.isPending} onFeature={() => toggleFeature(i)} onPin={() => togglePin(i)} />)}</ul>}
        </CardContent>
      </Card>
    </div>
  );
}
