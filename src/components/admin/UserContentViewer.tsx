import { useState, useEffect, useCallback } from "react";
import { Eye, FileText, Lightbulb, Video, Loader2, Trash2, EyeOff, EyeIcon, ExternalLink, Heart, MessageCircle, Share2, Calendar, Tag } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { formatDistanceToNow, format } from "date-fns";
import { useToast } from "@/hooks/use-toast";
import { ConfirmDialog, ErrorBlock } from "@/components/admin/AdminUI";
import { deleteContent, setContentPublished, cleanMessage, type ContentKind } from "@/lib/adminApi";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
// The content tables are read generically, so the generated per-table types do not apply here.
type AnyClient = { from: (t: string) => any; rpc: (n: string, a?: object) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

interface UserContentViewerProps {
  userId: string;
  userName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function UserContentViewer({ userId, userName, open, onOpenChange }: UserContentViewerProps) {
  type Kind = "posts" | "ideas" | "shorts";
  const PAGE = 20;
  const SOURCES: Record<Kind, { table: string; owner: string; kind: ContentKind }> = {
    posts: { table: "posts", owner: "user_id", kind: "post" },
    ideas: { table: "ideas", owner: "user_id", kind: "idea" },
    shorts: { table: "shorts", owner: "creator_id", kind: "short" },
  };
  const empty = { rows: [] as Row[], total: 0 };
  const [lists, setLists] = useState<Record<Kind, { rows: Row[]; total: number }>>({ posts: empty, ideas: empty, shorts: empty });
  const posts = lists.posts.rows, ideas = lists.ideas.rows, shorts = lists.shorts.rows;
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState<Kind | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: ContentKind; id: string; label: string } | null>(null);
  const [hideTarget, setHideTarget] = useState<{ kind: ContentKind; id: string; label: string } | null>(null);
  const [acting, setActing] = useState(false);
  const [viewItem, setViewItem] = useState<{ type: "post" | "idea" | "short"; data: Row } | null>(null);
  const { toast } = useToast();

  // one page of one kind; the database reports the real total, so nothing is silently cut off at 50
  const loadPage = useCallback(async (k: Kind, offset: number) => {
    const src = SOURCES[k];
    const { data, error, count } = await (supabase as unknown as AnyClient).from(src.table).select("*", { count: "exact" }).eq(src.owner, userId)
      .order("created_at", { ascending: false }).range(offset, offset + PAGE - 1);
    if (error) throw new Error(cleanMessage(error.message));
    return { rows: data ?? [], total: count ?? (data?.length ?? 0) };
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchContent = useCallback(async () => {
    if (!userId) return;
    setLoading(true); setLoadError(null);
    try {
      const [p, i, sh] = await Promise.all((["posts", "ideas", "shorts"] as Kind[]).map((k) => loadPage(k, 0)));
      setLists({ posts: p, ideas: i, shorts: sh });
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load this person's content");
    } finally { setLoading(false); }
  }, [userId, loadPage]);

  const loadMore = async (k: Kind) => {
    setLoadingMore(k);
    try {
      const next = await loadPage(k, lists[k].rows.length);
      setLists((cur) => ({ ...cur, [k]: { rows: [...cur[k].rows, ...next.rows], total: next.total } }));
    } catch (e) {
      toast({ title: "Could not load more", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    } finally { setLoadingMore(null); }
  };

  useEffect(() => {
    if (open && userId) void fetchContent();
  }, [open, userId, fetchContent]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setActing(true);
    try { await fn(); toast({ title: ok }); await fetchContent(); return true; }
    catch (e) { toast({ title: "That did not work", description: e instanceof Error ? e.message : undefined, variant: "destructive" }); return false; }
    finally { setActing(false); }
  };

  const handleTogglePublish = (table: "posts" | "ideas" | "shorts", id: string, currentStatus: boolean, label: string) => {
    const kind = SOURCES[table].kind as ContentKind;
    if (currentStatus) { setHideTarget({ kind, id, label }); return; }   // hiding needs a reason
    void run(() => setContentPublished(kind, id, true), "Republished");
  };

  const handleDelete = async (reason: string) => {
    if (!deleteTarget) return;
    const ok = await run(() => deleteContent(deleteTarget.kind, deleteTarget.id, reason), "Deleted");
    if (ok) setDeleteTarget(null);
  };
  const handleHide = async (reason: string) => {
    if (!hideTarget) return;
    const ok = await run(() => setContentPublished(hideTarget.kind, hideTarget.id, false, reason), "Unpublished");
    if (ok) setHideTarget(null);
  };

  const totalContent = lists.posts.total + lists.ideas.total + lists.shorts.total;

  const ActionButtons = ({ table, id, isPublished, label, type, data }: { table: string; id: string; isPublished?: boolean; label: string; type: "post" | "idea" | "short"; data: Row }) => (
    <div className="flex gap-1.5 shrink-0">
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2 text-xs"
        onClick={() => setViewItem({ type, data })}
      >
        <Eye className="h-3 w-3 mr-1" />View
      </Button>
      {isPublished !== undefined && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          onClick={() => handleTogglePublish(table as "posts" | "ideas" | "shorts", id, isPublished, label)}
        >
          {isPublished ? <><EyeOff className="h-3 w-3 mr-1" />Unpublish</> : <><EyeIcon className="h-3 w-3 mr-1" />Publish</>}
        </Button>
      )}
      <Button
        size="sm"
        variant="destructive"
        className="h-7 px-2 text-xs"
        onClick={() => setDeleteTarget({ kind: SOURCES[table as Kind].kind, id, label })}
      >
        <Trash2 className="h-3 w-3 mr-1" />Delete
      </Button>
    </div>
  );

  const DetailRow = ({ label, value }: { label: string; value: React.ReactNode }) => {
    if (!value) return null;
    return (
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{label}</span>
        <span className="text-sm text-foreground">{value}</span>
      </div>
    );
  };

  const renderViewDialog = () => {
    if (!viewItem) return null;
    const { type, data } = viewItem;

    return (
      <Dialog open={!!viewItem} onOpenChange={(o) => !o && setViewItem(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {type === "post" && <FileText className="h-5 w-5 text-primary" />}
              {type === "idea" && <Lightbulb className="h-5 w-5 text-warning" />}
              {type === "short" && <Video className="h-5 w-5 text-accent" />}
              {type === "post" ? (data.caption || "Post") : type === "idea" ? data.title : data.title}
            </DialogTitle>
            <DialogDescription>
              Full content details for admin review
            </DialogDescription>
          </DialogHeader>

          <ScrollArea className="flex-1 pr-4">
            <div className="space-y-4 pb-4">
              {/* Media preview */}
              {(type === "post" || type === "short") && data.media_url && (
                <div className="rounded-lg overflow-hidden border border-border bg-muted">
                  {data.content_type === "video" || type === "short" ? (
                    <video src={data.media_url} controls className="w-full max-h-72 object-contain bg-black" />
                  ) : (
                    <img src={data.media_url} alt="Content media" className="w-full max-h-72 object-contain" />
                  )}
                </div>
              )}

              {/* Thumbnail for shorts */}
              {type === "short" && data.thumbnail_url && !data.media_url && (
                <div className="rounded-lg overflow-hidden border border-border">
                  <img src={data.thumbnail_url} alt="Thumbnail" className="w-full max-h-48 object-contain" />
                </div>
              )}

              {/* Status badges */}
              <div className="flex flex-wrap gap-2">
                {data.is_published === false && <Badge variant="destructive">Unpublished</Badge>}
                {data.is_published === true && <Badge className="bg-success/10 text-success border-0">Published</Badge>}
                {type === "post" && data.content_type && <Badge variant="outline">{data.content_type}</Badge>}
                {type === "short" && data.category && <Badge variant="outline">{data.category}</Badge>}
                {type === "idea" && data.domain && <Badge variant="secondary">{data.domain}</Badge>}
                {type === "idea" && data.is_ai_generated && <Badge variant="outline">AI Generated</Badge>}
              </div>

              <Separator />

              {/* Content body */}
              {type === "post" && (
                <div className="space-y-3">
                  <DetailRow label="Caption" value={data.caption} />
                  <DetailRow label="Description" value={data.description} />
                </div>
              )}

              {type === "idea" && (
                <div className="space-y-3">
                  <DetailRow label="Description" value={data.description} />
                  <DetailRow label="Problem Statement" value={data.problem_statement} />
                  <DetailRow label="Solution" value={data.solution} />
                  <DetailRow label="Target Market" value={data.target_market} />
                </div>
              )}

              {type === "short" && (
                <div className="space-y-3">
                  <DetailRow label="Description" value={data.description} />
                  <DetailRow label="Duration" value={data.duration_seconds ? `${data.duration_seconds}s` : null} />
                  {data.video_url && (
                    <DetailRow label="Video URL" value={
                      <a href={data.video_url} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline flex items-center gap-1">
                        Open video <ExternalLink className="h-3 w-3" />
                      </a>
                    } />
                  )}
                </div>
              )}

              <Separator />

              {/* Engagement stats */}
              <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                {data.likes_count !== undefined && (
                  <span className="flex items-center gap-1"><Heart className="h-3.5 w-3.5" />{data.likes_count} likes</span>
                )}
                {data.comments_count !== undefined && (
                  <span className="flex items-center gap-1"><MessageCircle className="h-3.5 w-3.5" />{data.comments_count} comments</span>
                )}
                {data.shares_count !== undefined && (
                  <span className="flex items-center gap-1"><Share2 className="h-3.5 w-3.5" />{data.shares_count} shares</span>
                )}
                {data.views_count !== undefined && (
                  <span className="flex items-center gap-1"><Eye className="h-3.5 w-3.5" />{data.views_count} views</span>
                )}
                {data.votes_count !== undefined && (
                  <span className="flex items-center gap-1"><Tag className="h-3.5 w-3.5" />{data.votes_count} votes</span>
                )}
              </div>

              {/* Timestamps */}
              <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                {data.created_at && (
                  <span className="flex items-center gap-1">
                    <Calendar className="h-3 w-3" />Created: {format(new Date(data.created_at), "PPp")}
                  </span>
                )}
                {data.updated_at && (
                  <span className="flex items-center gap-1">
                    <Calendar className="h-3 w-3" />Updated: {format(new Date(data.updated_at), "PPp")}
                  </span>
                )}
              </div>
            </div>
          </ScrollArea>
        </DialogContent>
      </Dialog>
    );
  };

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <Eye className="h-5 w-5 text-primary" />
              {userName}'s Content
            </SheetTitle>
          </SheetHeader>

          {loadError ? (
            <div className="mt-4"><ErrorBlock error={new Error(loadError)} onRetry={() => void fetchContent()} /></div>
          ) : loading ? (
            <div className="flex items-center justify-center h-48" role="status" aria-label="Loading">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
          ) : (
            <div className="mt-4">
              <p className="text-sm text-muted-foreground mb-4">{totalContent} total items</p>
              <Tabs defaultValue="posts" className="space-y-4">
                <TabsList className="w-full">
                  <TabsTrigger value="posts" className="flex-1 gap-1"><FileText className="h-3.5 w-3.5" />Posts ({lists.posts.total})</TabsTrigger>
                  <TabsTrigger value="ideas" className="flex-1 gap-1"><Lightbulb className="h-3.5 w-3.5" />Ideas ({lists.ideas.total})</TabsTrigger>
                  <TabsTrigger value="shorts" className="flex-1 gap-1"><Video className="h-3.5 w-3.5" />Shorts ({lists.shorts.total})</TabsTrigger>
                </TabsList>

                <TabsContent value="posts" className="space-y-3">
                  {posts.length === 0 && <p className="text-sm text-muted-foreground text-center py-8">No posts</p>}
                  {posts.map((post) => (
                    <Card key={post.id} className="border-border/50">
                      <CardContent className="p-4 space-y-2">
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className="text-xs">{post.content_type}</Badge>
                            {!post.is_published && <Badge variant="destructive" className="text-xs">Unpublished</Badge>}
                          </div>
                          <ActionButtons table="posts" id={post.id} isPublished={post.is_published} label={post.caption || "Post"} type="post" data={post} />
                        </div>
                        {post.media_url && (
                          <div className="rounded-md overflow-hidden border border-border h-20 w-full">
                            {post.content_type === "video" ? (
                              <video src={post.media_url} className="w-full h-full object-cover" />
                            ) : (
                              <img src={post.media_url} alt="" className="w-full h-full object-cover" />
                            )}
                          </div>
                        )}
                        <p className="text-sm text-foreground line-clamp-3">{post.caption || post.description || "No text"}</p>
                        <p className="text-xs text-muted-foreground">
                          {post.likes_count} likes · {post.comments_count} comments · {post.created_at && formatDistanceToNow(new Date(post.created_at), { addSuffix: true })}
                        </p>
                      </CardContent>
                    </Card>
                  ))}
                  {lists.posts.rows.length < lists.posts.total && (
                    <Button variant="outline" className="w-full" disabled={loadingMore === "posts"} onClick={() => void loadMore("posts")}>
                      {loadingMore === "posts" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}Load more ({lists.posts.total - lists.posts.rows.length} left)
                    </Button>
                  )}
                </TabsContent>

                <TabsContent value="ideas" className="space-y-3">
                  {ideas.length === 0 && <p className="text-sm text-muted-foreground text-center py-8">No ideas</p>}
                  {ideas.map((idea) => (
                    <Card key={idea.id} className="border-border/50">
                      <CardContent className="p-4 space-y-2">
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <h4 className="font-semibold text-sm text-foreground truncate">{idea.title}</h4>
                          <ActionButtons table="ideas" id={idea.id} isPublished={idea.is_published} label={idea.title} type="idea" data={idea} />
                        </div>
                        {!idea.is_published && <Badge variant="destructive" className="text-xs">Unpublished</Badge>}
                        <p className="text-sm text-muted-foreground line-clamp-2">{idea.description}</p>
                        <div className="flex gap-2">
                          <Badge variant="secondary" className="text-xs">{idea.domain}</Badge>
                          <span className="text-xs text-muted-foreground">{idea.votes_count} votes</span>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                  {lists.ideas.rows.length < lists.ideas.total && (
                    <Button variant="outline" className="w-full" disabled={loadingMore === "ideas"} onClick={() => void loadMore("ideas")}>
                      {loadingMore === "ideas" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}Load more ({lists.ideas.total - lists.ideas.rows.length} left)
                    </Button>
                  )}
                </TabsContent>

                <TabsContent value="shorts" className="space-y-3">
                  {shorts.length === 0 && <p className="text-sm text-muted-foreground text-center py-8">No shorts</p>}
                  {shorts.map((short) => (
                    <Card key={short.id} className="border-border/50">
                      <CardContent className="p-4 space-y-2">
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <h4 className="font-semibold text-sm text-foreground truncate">{short.title}</h4>
                          <ActionButtons table="shorts" id={short.id} isPublished={short.is_published} label={short.title} type="short" data={short} />
                        </div>
                        {!short.is_published && <Badge variant="destructive" className="text-xs">Unpublished</Badge>}
                        <p className="text-sm text-muted-foreground line-clamp-2">{short.description}</p>
                        <p className="text-xs text-muted-foreground">
                          {short.views_count} views · {short.likes_count} likes · {short.category}
                        </p>
                      </CardContent>
                    </Card>
                  ))}
                  {lists.shorts.rows.length < lists.shorts.total && (
                    <Button variant="outline" className="w-full" disabled={loadingMore === "shorts"} onClick={() => void loadMore("shorts")}>
                      {loadingMore === "shorts" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}Load more ({lists.shorts.total - lists.shorts.rows.length} left)
                    </Button>
                  )}
                </TabsContent>

              </Tabs>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {renderViewDialog()}

      <ConfirmDialog
        open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)} destructive requireReason busy={acting}
        title="Delete content" confirmLabel="Delete for good" reasonLabel="Why is it being deleted?"
        description={<>Permanently delete "{deleteTarget?.label}"? This cannot be undone. The owner is told and the action is saved in the activity log.</>}
        onConfirm={(reason) => void handleDelete(reason)}
      />
      <ConfirmDialog
        open={!!hideTarget} onOpenChange={(o) => !o && setHideTarget(null)} requireReason busy={acting}
        title="Unpublish content" confirmLabel="Unpublish" reasonLabel="Why is it being hidden?"
        description={<>"{hideTarget?.label}" will no longer be visible to others. The owner is told why.</>}
        onConfirm={(reason) => void handleHide(reason)}
      />
    </>
  );
}
