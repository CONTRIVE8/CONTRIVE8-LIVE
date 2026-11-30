// A quiet note near the AI input: shown only when a person is close to (80%+) or at one of their own request allowances. It shows request counts and the reset time only:
// never admin settings, tokens, costs or which rule applies. If the numbers cannot be loaded the note simply does not appear; the server still enforces the limits.
import { Hourglass } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useMyQuota } from "@/hooks/useAiQuotas";
import { allowanceNotice, nearestLimit } from "@/lib/aiQuotas";
import { cn } from "@/lib/utils";

export function AiQuotaNotice({ feature, className }: { feature: string; className?: string }) {
  const { user } = useAuth();
  const q = useMyQuota(feature, !!user);
  if (q.data?.suspended) return <span role="status" className={cn("inline-flex items-center gap-1 rounded-full border border-destructive/40 px-2 py-0.5 text-destructive", className)}><Hourglass className="h-3 w-3" aria-hidden />AI access is paused on your account.</span>;
  const near = nearestLimit(q.data);
  if (!near) return null;
  const n = allowanceNotice(near);
  return <span role="status" className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5", n.atLimit ? "border-destructive/40 text-destructive" : "border-warning/40 text-warning ", className)}><Hourglass className="h-3 w-3" aria-hidden />{n.text}</span>;
}
