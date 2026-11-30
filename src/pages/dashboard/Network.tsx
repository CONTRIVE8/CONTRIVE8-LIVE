import { Link } from "react-router-dom";
import { Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useIncomingRequests } from "@/hooks/useNetwork";
import { ConnectionRequestCard } from "@/components/network/ConnectionRequestCard";

/** /dashboard/network - My Network. For now it is about one thing: connection requests. */
export default function Network() {
  const { requests, total, isLoading, isError, refetch, accept, ignore, busy } = useIncomingRequests(50);
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">My Network</h1>
      <Card className="overflow-hidden border-border/50 bg-card/80">
        <CardHeader className="border-b pb-4">
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-5 w-5 text-primary" />
            Connection Requests{total > 0 ? ` (${total})` : ""}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-2">
          {isLoading ? (
            <div className="space-y-2 p-2" aria-busy="true">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 rounded-md" />)}</div>
          ) : isError ? (
            <p className="py-10 text-center text-sm text-destructive">Couldn't load your requests. <button className="underline" onClick={() => refetch()}>Retry</button></p>
          ) : requests.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <Users className="mx-auto mb-3 h-10 w-10 text-muted-foreground opacity-50" />
              <p className="font-medium">No new connection requests</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">Explore CONTRIVE8 and connect with innovators, students, mentors and builders.</p>
              <Button asChild variant="outline" className="mt-4"><Link to="/dashboard/search"><Search className="mr-2 h-4 w-4" />Find people</Link></Button>
            </div>
          ) : (
            <>
              {requests.map((r) => (
                <ConnectionRequestCard key={r.id} request={r} disabled={busy} onAccept={() => accept(r.id)} onIgnore={() => ignore(r.id)} />
              ))}
              {total > requests.length && <p className="px-3 py-3 text-center text-xs text-muted-foreground">Showing your {requests.length} newest of {total} requests. Answer some to see the rest.</p>}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
