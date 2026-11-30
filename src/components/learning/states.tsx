import { AlertCircle, Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export function GridSkeleton({ n = 8 }: { n?: number }) {
  return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-busy="true" aria-label="Loading">{Array.from({ length: n }).map((_, i) => <div key={i} className="space-y-2"><Skeleton className="aspect-video w-full rounded-md" /><Skeleton className="h-4 w-3/4" /><Skeleton className="h-3 w-1/2" /></div>)}</div>;
}
export function ErrorState({ message = "Something went wrong while loading this.", retry }: { message?: string; retry?: () => void }) {
  return <div role="alert" className="flex flex-col items-center gap-3 rounded-md border border-dashed p-10 text-center"><AlertCircle className="h-8 w-8 text-destructive" /><p className="text-sm text-muted-foreground">{message}</p>{retry && <Button variant="outline" size="sm" onClick={retry}>Try again</Button>}</div>;
}
export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) {
  return <div className="flex flex-col items-center gap-2 rounded-md border border-dashed p-10 text-center"><Inbox className="h-8 w-8 text-muted-foreground" /><p className="font-medium">{title}</p>{hint && <p className="max-w-md text-sm text-muted-foreground">{hint}</p>}{action}</div>;
}
