import { CheckCircle2, Loader2, PauseCircle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { friendlyError } from "@/lib/mentorPlatform";
import { useAvailabilityStatus, useSetAvailabilityStatus, type AvailabilityStatus } from "@/hooks/useMentorPlatform";

const OPTIONS: { value: AvailabilityStatus; label: string; hint: string; icon: typeof CheckCircle2 }[] = [
  { value: "available", label: "Available", hint: "Accepting new mentoring requests.", icon: CheckCircle2 },
  { value: "unavailable", label: "Unavailable", hint: "Not accepting new mentoring requests.", icon: PauseCircle },
];

/**
 * The one place a mentor changes their availability. It saves the moment it is changed and then stays that way until the mentor changes it again:
 * nothing resets it by day, week, logout, inactivity or a finished session. Weekly hours are separate (a booking needs both).
 */
export function AvailabilityStatusCard({ className }: { className?: string }) {
  const q = useAvailabilityStatus();
  const set = useSetAvailabilityStatus();
  const current = q.data?.availability;

  return (
    <Card className={className} data-testid="availability-status-card">
      <CardHeader>
        <CardTitle>Availability status</CardTitle>
        <CardDescription>Your availability stays active until you change it. You don&apos;t need to update it every day.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {q.isError ? (
          <p role="alert" className="text-sm text-destructive">Couldn&apos;t load your status: {friendlyError(q.error)} <button type="button" className="underline" onClick={() => q.refetch()}>Retry</button></p>
        ) : (
          <RadioGroup value={current ?? ""} onValueChange={(v) => { if (v !== current) set.mutate(v as AvailabilityStatus); }} disabled={q.isLoading || set.isPending}
            className="grid gap-2 sm:grid-cols-2" aria-label="Availability status">
            {OPTIONS.map((o) => (
              <Label key={o.value} htmlFor={`avail-${o.value}`}
                className={cn("flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors", current === o.value ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40")}>
                <RadioGroupItem id={`avail-${o.value}`} value={o.value} className="mt-0.5" aria-label={o.label} />
                <span className="space-y-0.5">
                  <span className="flex items-center gap-1.5 text-sm font-medium"><o.icon className={cn("h-4 w-4", o.value === "available" ? "text-success" : "text-muted-foreground")} />{o.label}</span>
                  <span className="block text-xs font-normal text-muted-foreground">{o.hint}</span>
                </span>
              </Label>
            ))}
          </RadioGroup>
        )}
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
          {set.isPending && <Loader2 className="h-3 w-3 animate-spin" />}
          {current === "unavailable"
            ? "Students can't send new requests. Sessions you've already accepted are not affected."
            : "Students can request times that fall inside your weekly hours."}
        </p>
      </CardContent>
    </Card>
  );
}
