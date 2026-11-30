import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, FileX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PostCard } from "@/components/social/PostCard";
import { usePost } from "@/hooks/usePost";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** /dashboard/post/:postId - one post (where a mention notification leads). ?comments=1 opens the comments. */
export default function PostView() {
  const { postId } = useParams<{ postId: string }>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const valid = !!postId && UUID_RE.test(postId);
  const { data: post, isLoading, isError, refetch } = usePost(valid ? postId : undefined);

  const back = (
    <Button variant="ghost" size="sm" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/dashboard/feed"))} className="-ml-2">
      <ArrowLeft className="mr-1 h-4 w-4" />Back
    </Button>
  );

  return (
    <div className="mx-auto max-w-2xl space-y-3">
      {back}
      {isLoading ? (
        <Skeleton className="h-72 w-full rounded-lg" aria-busy="true" />
      ) : isError ? (
        <div className="rounded-lg border border-dashed p-10 text-center">
          <p className="font-medium">Couldn't load this post</p>
          <Button className="mt-3" onClick={() => refetch()}>Retry</Button>
        </div>
      ) : !valid || !post ? (
        <div className="flex flex-col items-center rounded-lg border border-dashed px-6 py-14 text-center">
          <FileX className="mb-3 h-8 w-8 text-muted-foreground" />
          <p className="font-medium">This post isn't available</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">It may have been deleted, or it's only visible to its author's connections.</p>
          <Button asChild className="mt-4"><Link to="/dashboard/feed">Go to Home</Link></Button>
        </div>
      ) : (
        <PostCard post={post} defaultShowComments={params.get("comments") === "1"} />
      )}
    </div>
  );
}
