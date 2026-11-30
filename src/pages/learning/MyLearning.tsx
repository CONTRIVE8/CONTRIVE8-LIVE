import { NavLink, useParams, Navigate } from "react-router-dom";
import { Award, Trash2 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { CardGrid, LearningCard } from "@/components/learning/LearningCard";
import { CertificateButton } from "@/components/learning/CertificateButton";
import { EmptyState, ErrorState, GridSkeleton } from "@/components/learning/states";
import { useLearningHistory, useMyCertificates, useMyLibrary, type LibraryKind } from "@/hooks/useLearning";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";

const SECTIONS = [
  { key: "in-progress", label: "In progress" }, { key: "completed", label: "Completed" }, { key: "saved", label: "Saved" },
  { key: "liked", label: "Liked" }, { key: "history", label: "History" }, { key: "certificates", label: "Certificates" },
] as const;
const KIND: Record<string, LibraryKind> = { "in-progress": "in_progress", completed: "completed", saved: "saved", liked: "liked" };
const EMPTY: Record<string, [string, string]> = {
  "in-progress": ["Nothing in progress", "Open a course, video or quiz and it will show up here so you can pick it up again."],
  completed: ["Nothing completed yet", "Finish a lesson, quiz or course and it appears here."],
  saved: ["Nothing saved", "Tap the bookmark on any card to keep it for later. Only you can see your saved items."],
  liked: ["No likes yet", "Content you like will be collected here."],
};

function Library({ section }: { section: string }) {
  const q = useMyLibrary(KIND[section]);
  if (q.isLoading) return <GridSkeleton n={4} />;
  if (q.isError) return <ErrorState retry={() => void q.refetch()} />;
  if (!q.data?.length) return <EmptyState title={EMPTY[section][0]} hint={EMPTY[section][1]} />;
  return <CardGrid items={q.data} />;
}

function History() {
  const h = useLearningHistory();
  if (h.isLoading) return <GridSkeleton n={4} />;
  if (h.isError) return <ErrorState retry={() => void h.refetch()} />;
  const rows = h.data ?? [];
  if (!rows.length) return <EmptyState title="Your history is empty" hint="Things you open, watch, read or attempt are listed here. Only you can see it." />;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Only you can see this. Clearing it does not change your progress or saved items.</p>
        <AlertDialog>
          <AlertDialogTrigger asChild><Button variant="outline" size="sm"><Trash2 className="mr-1.5 h-4 w-4" />Clear all</Button></AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader><AlertDialogTitle>Clear your learning history?</AlertDialogTitle><AlertDialogDescription>This removes every entry from this list. Your progress, certificates and saved items stay.</AlertDialogDescription></AlertDialogHeader>
            <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => h.clearAll.mutate()}>Clear history</AlertDialogAction></AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3">
            <LearningCard item={r.item} className="max-w-md" />
            <div className="flex flex-col items-start gap-1 text-xs text-muted-foreground">
              <span className="capitalize">{r.action}</span><span>{formatDistanceToNow(new Date(r.created_at), { addSuffix: true })}</span>
              <Button size="sm" variant="ghost" className="-ml-2 h-7 px-2" onClick={() => h.removeOne.mutate(r.id)} aria-label={`Remove ${r.item.title} from history`}><Trash2 className="mr-1 h-3.5 w-3.5" />Remove</Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Certificates() {
  const c = useMyCertificates();
  if (c.isLoading) return <GridSkeleton n={3} />;
  if (c.isError) return <ErrorState retry={() => void c.refetch()} />;
  if (!c.data?.length) return <EmptyState title="No certificates yet" hint="Pass a test or finish a course or learning path to earn one." />;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {c.data.map((x) => (
        <Card key={x.id}><CardContent className="space-y-3 p-5">
          <div className="flex items-center gap-3"><div className="rounded-full bg-primary/10 p-2.5 text-primary"><Award className="h-5 w-5" /></div><div className="min-w-0"><p className="truncate font-semibold">{x.title}</p><p className="text-xs capitalize text-muted-foreground">{x.kind} · {new Date(x.issued_at).toLocaleDateString()}</p></div></div>
          <p className="text-xs text-muted-foreground">Certificate ID <span className="font-mono">{x.code}</span>{x.score_percent != null ? ` · ${Math.round(Number(x.score_percent))}%` : ""}</p>
          <CertificateButton cert={x} />
        </CardContent></Card>
      ))}
    </div>
  );
}

export default function MyLearning() {
  const { section = "in-progress" } = useParams();
  const { user } = useAuth();
  if (!user) return <EmptyState title="Sign in to see your learning" />;
  if (!SECTIONS.some((s) => s.key === section)) return <Navigate to="/dashboard/learning/my" replace />;
  return (
    <div className="space-y-5">
      <h2 className="text-xl font-semibold">My learning</h2>
      <nav aria-label="My learning sections" className="-mx-4 overflow-x-auto px-4"><ul className="flex min-w-max gap-2">
        {SECTIONS.map((s) => <li key={s.key}><NavLink to={`/dashboard/learning/my/${s.key}`} className={({ isActive }) => cn("rounded-full border px-3 py-1.5 text-sm", isActive ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary/50")}>{s.label}</NavLink></li>)}
      </ul></nav>
      {section === "history" ? <History /> : section === "certificates" ? <Certificates /> : <Library section={section} />}
    </div>
  );
}
