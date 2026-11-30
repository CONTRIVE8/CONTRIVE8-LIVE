import { useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, ArrowRight, Award, Clock, Eye, Layers, Lock, PenSquare } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PersonLink } from "@/components/profile/PersonLink";
import { ActionBar } from "@/components/learning/ActionBar";
import { CommentsSection } from "@/components/learning/CommentsSection";
import { CardGrid } from "@/components/learning/LearningCard";
import { TypeIcon, typeGradient } from "@/components/learning/TypeIcon";
import { ErrorState, GridSkeleton } from "@/components/learning/states";
import { VideoViewer } from "@/components/learning/viewers/VideoViewer";
import { ArticleViewer, ImageViewer, LinkViewer, PdfViewer } from "@/components/learning/viewers/DocumentViewers";
import { QuizRunner } from "@/components/learning/viewers/QuizRunner";
import { ProjectPanel } from "@/components/learning/viewers/ProjectPanel";
import { ContainerOutline } from "@/components/learning/viewers/ContainerOutline";
import { CertificateButton } from "@/components/learning/CertificateButton";
import { thumbnailUrl, useLearningItem, useOpenLearning, useRelatedLearning, type LearningDetail } from "@/hooks/useLearning";
import { useAuth } from "@/contexts/AuthContext";
import { compactCount, difficultyLabel, formatDuration, isContainerType, isVideoType, learningPath, typeLabel } from "@/lib/learning";

const initials = (n?: string | null) => (n ? n.split(" ").map((x) => x[0]).join("").toUpperCase().slice(0, 2) : "U");

function Viewer({ item }: { item: LearningDetail }) {
  if (isVideoType(item.type)) return <VideoViewer item={item} />;
  switch (item.type) {
    case "pdf": return <PdfViewer item={item} />;
    case "image": return <ImageViewer item={item} />;
    case "article": return <ArticleViewer item={item} />;
    case "link": return <LinkViewer item={item} />;
    case "quiz": case "test": return <QuizRunner item={item} />;
    case "project": case "assignment": return <ProjectPanel item={item} />;
    case "course": case "path": return <ContainerOutline item={item} />;
    default: return null;
  }
}

function StatusBanner({ item }: { item: LearningDetail }) {
  const mod = item.moderation_status && item.moderation_status !== "none";
  if (item.status === "published" && !(mod && item.is_owner)) return null;
  const rejected = item.moderation_status === "rejected" || item.status === "deleted";
  const headline = mod
    ? ({ changes_requested: "A moderator asked for changes", hidden: "A moderator temporarily hid this content", rejected: "A moderator rejected this content" } as Record<string, string>)[rejected ? "rejected" : item.moderation_status!]
    : `This is a ${item.status}: only you ${item.is_admin && !item.is_owner ? "and other admins " : ""}can see it`;
  const soft = item.moderation_status === "changes_requested";
  return (
    <div role="status" className={`flex flex-wrap items-start gap-3 rounded-md border p-4 text-sm ${mod && !soft ? "border-destructive/40 bg-destructive/5" : "border-warning/40 bg-warning/5"}`}>
      <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${mod && !soft ? "text-destructive" : "text-warning"}`} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{headline}</p>
        {mod && item.moderation_reason && <p className="mt-1 text-muted-foreground">Reason: {item.moderation_reason}</p>}
      </div>
      {item.is_owner && !rejected && <Button size="sm" variant="outline" asChild><Link to={`/dashboard/learning/studio/${item.id}${mod ? "?step=6" : ""}`}><PenSquare className="mr-1.5 h-4 w-4" />{soft ? "Edit and finish" : "Edit"}{!mod && item.status !== "published" ? " & republish" : ""}</Link></Button>}
    </div>
  );
}

function CourseNav({ courseId, currentId }: { courseId: string; currentId: string }) {
  const course = useLearningItem(courseId);
  const kids = useMemo(() => (course.data?.children ?? []).filter((c) => c.status === "published" || course.data?.is_owner), [course.data]);
  if (!course.data) return null;
  const i = kids.findIndex((c) => c.id === currentId);
  const prev = i > 0 ? kids[i - 1] : null; const next = i >= 0 && i < kids.length - 1 ? kids[i + 1] : null;
  return (
    <nav aria-label="Course navigation" className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card p-3 text-sm">
      <Link to={learningPath(courseId)} className="flex min-w-0 items-center gap-2 font-medium hover:text-primary"><Layers className="h-4 w-4 shrink-0" /><span className="truncate">{course.data.title}</span>{i >= 0 && <span className="shrink-0 text-muted-foreground">· {i + 1} of {kids.length}</span>}</Link>
      <div className="flex gap-2">
        {prev && <Button asChild size="sm" variant="outline"><Link to={`${learningPath(prev.id)}?in=${courseId}`}><ArrowLeft className="mr-1 h-4 w-4" />Previous</Link></Button>}
        {next ? <Button asChild size="sm"><Link to={`${learningPath(next.id)}?in=${courseId}`}>Next<ArrowRight className="ml-1 h-4 w-4" /></Link></Button>
          : <Button asChild size="sm" variant="outline"><Link to={learningPath(courseId)}>Back to {course.data.type}</Link></Button>}
      </div>
    </nav>
  );
}

/** One content page for every type. `publicMode` is the signed-out share page: details only, no player (files are for signed-in learners). */
export default function LearningItem({ publicMode = false }: { publicMode?: boolean }) {
  const { id } = useParams();
  const [params] = useSearchParams();
  const inCourse = params.get("in");
  const { user } = useAuth();
  const q = useLearningItem(id);
  const related = useRelatedLearning(id);
  const item = q.data;
  useOpenLearning(id, !!item && item.status === "published" && !publicMode);

  if (q.isLoading) return <GridSkeleton n={4} />;
  if (q.isError) return <ErrorState retry={() => void q.refetch()} />;
  if (!item) return (
    <div className="mx-auto max-w-md space-y-3 py-16 text-center"><Lock className="mx-auto h-8 w-8 text-muted-foreground" /><h1 className="text-xl font-semibold">This content isn't available</h1>
      <p className="text-sm text-muted-foreground">It may have been unpublished, removed, or the link is wrong.</p><Button asChild variant="outline"><Link to="/dashboard/learning">Browse Learning</Link></Button></div>
  );

  const thumb = thumbnailUrl(item.thumbnail_path);
  const container = isContainerType(item.type);
  const showViewer = !publicMode || !user;
  const meta = [difficultyLabel(item.difficulty), formatDuration(item.duration_minutes)].filter(Boolean);

  return (
    <div className="space-y-6">
      {!publicMode && <Link to="/dashboard/learning" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Learning</Link>}
      <StatusBanner item={item} />
      {inCourse && !container && !publicMode && <CourseNav courseId={inCourse} currentId={item.id} />}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          {publicMode && !user ? (
            <div className={`relative flex aspect-video items-center justify-center overflow-hidden rounded-md ${typeGradient(item.type)} bg-muted/40`}>
              {thumb ? <img src={thumb} alt="" className="h-full w-full object-cover" /> : <TypeIcon type={item.type} className="h-16 w-16 text-foreground/40" />}
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background p-4 text-center">
                <Lock className="h-6 w-6" /><p className="font-medium">Sign in to start learning</p><p className="max-w-sm text-sm text-muted-foreground">It's free to join CONTRIVE8. Your progress, certificates and saved items live in your account.</p>
                <Button asChild><Link to="/auth">Sign in or join</Link></Button>
              </div>
            </div>
          ) : showViewer ? <Viewer item={item} /> : null}

          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary" className="gap-1"><TypeIcon type={item.type} className="h-3 w-3" />{typeLabel(item.type)}</Badge>
              {item.is_featured && <Badge>Featured</Badge>}
              {item.category && <Badge variant="outline">{item.category.name}</Badge>}
            </div>
            <h1 className="text-2xl font-bold leading-tight tracking-tight md:text-3xl">{item.title}</h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
              {meta.map((m) => <span key={m} className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{m}</span>)}
              <span className="flex items-center gap-1"><Eye className="h-3.5 w-3.5" />{compactCount(item.views)} views</span>
              {item.completions > 0 && <span>{compactCount(item.completions)} completed</span>}
            </div>
            {item.creator && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card p-3">
                <PersonLink person={item.creator} className="flex min-w-0 items-center gap-3 hover:text-primary">
                  <Avatar className="h-11 w-11"><AvatarImage src={item.creator.avatar_url ?? undefined} alt="" /><AvatarFallback>{initials(item.creator.full_name)}</AvatarFallback></Avatar>
                  <div className="min-w-0"><p className="truncate font-semibold">{item.creator.full_name || item.creator.username}</p><p className="truncate text-xs text-muted-foreground">{item.creator.username ? `@${item.creator.username}` : ""}{item.creator.headline ? ` · ${item.creator.headline}` : ""}</p></div>
                </PersonLink>
                <span className="text-xs text-muted-foreground">Connecting is optional: you can learn without it.</span>
              </div>
            )}
            <ActionBar item={item} />
            {item.certificate && <CertificateButton cert={item.certificate} />}
          </div>

          <Tabs defaultValue="about">
            <TabsList>
              <TabsTrigger value="about">About</TabsTrigger>
              {isVideoType(item.type) && item.transcript && <TabsTrigger value="transcript">Transcript</TabsTrigger>}
              <TabsTrigger value="comments">Comments{item.comments ? ` (${item.comments})` : ""}</TabsTrigger>
            </TabsList>
            <TabsContent value="about" className="space-y-4 pt-4">
              {item.description ? <p className="whitespace-pre-wrap text-sm leading-relaxed">{item.description}</p> : <p className="text-sm text-muted-foreground">No description.</p>}
              {item.skills.length > 0 && <div><p className="mb-1.5 text-sm font-medium">Skills</p><div className="flex flex-wrap gap-1.5">{item.skills.map((s) => <Link key={s} to={`/dashboard/learning/courses?skill=${encodeURIComponent(s)}`}><Badge variant="secondary" className="hover:bg-primary/10">{s}</Badge></Link>)}</div></div>}
              {item.topics.length > 0 && <div><p className="mb-1.5 text-sm font-medium">Topics</p><div className="flex flex-wrap gap-1.5">{item.topics.map((s) => <Badge key={s} variant="outline">{s}</Badge>)}</div></div>}
            </TabsContent>
            {isVideoType(item.type) && item.transcript && <TabsContent value="transcript" className="pt-4"><Card><CardContent className="max-h-96 overflow-y-auto whitespace-pre-wrap p-4 text-sm leading-relaxed">{item.transcript}</CardContent></Card></TabsContent>}
            <TabsContent value="comments" className="pt-4"><CommentsSection contentId={item.id} allowed={item.allow_comments && item.status === "published"} isAdmin={item.is_admin} /></TabsContent>
          </Tabs>
        </div>

        <aside className="space-y-4" aria-label="Related content">
          <h2 className="flex items-center gap-2 text-base font-semibold"><Award className="h-4 w-4 text-primary" />More like this</h2>
          {related.isLoading ? <GridSkeleton n={2} /> : (related.data?.length ? <div className="grid gap-4 [&>*]:w-full"><CardGrid items={related.data.slice(0, 5)} /></div> : <p className="text-sm text-muted-foreground">Nothing related yet.</p>)}
        </aside>
      </div>
    </div>
  );
}
