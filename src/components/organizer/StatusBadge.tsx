import { Badge } from "@/components/ui/badge";
import { APP_STATUS_META, STATUS_META, type AppStatus, type SubmissionStatus } from "@/lib/organizerRules";

const TONE: Record<string, string> = {
  muted: "bg-muted text-muted-foreground border-transparent",
  warning: "bg-warning/10 text-warning border-transparent",
  success: "bg-success/10 text-success border-transparent",
  danger: "bg-destructive/10 text-destructive border-transparent",
  info: "bg-primary/10 text-primary border-transparent",
};
export function SubmissionStatusBadge({ status }: { status: SubmissionStatus }) {
  const m = STATUS_META[status]; return <Badge variant="outline" className={`${TONE[m.tone]} font-medium`} data-testid="submission-status">{m.label}</Badge>;
}
export function AppStatusBadge({ status }: { status: AppStatus }) {
  const m = APP_STATUS_META[status]; return <Badge variant="outline" className={`${TONE[m.tone]} font-medium`} data-testid="application-status">{m.label}</Badge>;
}
