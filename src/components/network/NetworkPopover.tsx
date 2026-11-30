import { useState } from "react";
import { Link } from "react-router-dom";
import { Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { useIncomingRequests } from "@/hooks/useNetwork";
import { CountBadge } from "./CountBadge";
import { ConnectionRequestCard } from "./ConnectionRequestCard";

/** The My Network icon in the top bar: a badge for pending requests, and a quick view of the latest five. */
export function NetworkPopover() {
  const [open, setOpen] = useState(false);
  const { requests, total, isLoading, isError, refetch, accept, ignore, busy } = useIncomingRequests(5);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative rounded-full hover:bg-secondary"
          aria-label={total > 0 ? `My Network, ${total} pending connection ${total === 1 ? "request" : "requests"}` : "My Network"}>
          <Users className="h-5 w-5 text-muted-foreground" />
          <CountBadge count={total} label="pending connection requests" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,calc(100vw-1.5rem))] p-0 shadow-lg">
        <div className="flex items-center justify-between border-b border-border/60 px-4 py-3">
          <h2 className="text-sm font-semibold">Connection Requests{total > 0 ? ` (${total})` : ""}</h2>
        </div>
        <div className="max-h-96 overflow-y-auto p-1">
          {isLoading ? (
            <div className="space-y-2 p-3">{[0, 1].map((i) => <Skeleton key={i} className="h-14 rounded-lg" />)}</div>
          ) : isError ? (
            <p className="p-6 text-center text-sm text-destructive">Couldn't load requests. <button className="underline" onClick={() => refetch()}>Retry</button></p>
          ) : requests.length === 0 ? (
            <div className="px-6 py-8 text-center">
              <Users className="mx-auto mb-2 h-8 w-8 text-muted-foreground opacity-50" />
              <p className="text-sm font-medium">No new connection requests</p>
              <p className="mt-1 text-xs text-muted-foreground">Explore CONTRIVE8 and connect with innovators, students, mentors and builders.</p>
            </div>
          ) : (
            requests.map((r) => (
              <ConnectionRequestCard key={r.id} request={r} disabled={busy} onNavigate={() => setOpen(false)}
                onAccept={() => accept(r.id)} onIgnore={() => ignore(r.id)} />
            ))
          )}
        </div>
        <div className="border-t border-border/60 p-1">
          <Link to="/dashboard/network" onClick={() => setOpen(false)}
            className="block rounded-md px-3 py-2 text-center text-sm font-medium text-primary hover:bg-secondary/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {total > requests.length ? `See all ${total} requests` : "Open My Network"}
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
