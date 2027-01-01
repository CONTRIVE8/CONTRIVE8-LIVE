import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { useActiveWorkspace } from "@/contexts/ActiveWorkspaceContext";
import { useLatestCiosEvaluation } from "@/hooks/useCiosEvaluations";
import { WorkspaceContextPicker } from "./WorkspaceContextPicker";

const dimensions = ["problem", "market", "feasibility", "differentiation", "traction", "team"] as const;
const stages = ["Ideation", "Validation", "Market", "MVP", "Business Model", "Pitch"];

export function InnovationPanel() {
  const { activeWorkspace: startup } = useActiveWorkspace();
  const latest = useLatestCiosEvaluation(startup?.id ?? null, startup?.updated_at, !!startup);
  const record = startup && latest.data?.workspace_id === startup.id ? latest.data : null;
  return <div className="h-full overflow-y-auto p-5 text-sm space-y-6">
    <div className="space-y-3">
      <h2 className="font-semibold text-base tracking-tight">Innovation dashboard</h2>
      <WorkspaceContextPicker />
      <p className="text-xs text-muted-foreground">Startup data stays separate from your general chats.</p>
    </div>
    <section className="border-y py-5 space-y-3">
      <h3 className="font-semibold">CIOS assessment</h3>
      <p className="text-xs text-muted-foreground">{!startup ? "Select a startup to see its assessment." : latest.isLoading ? "Loading…" : !record ? "No assessment available." : (record.stale ? "Out of date · " : "Saved · ") + new Date(record.created_at).toLocaleDateString()}</p>
      {dimensions.map(key => {
        const score = record?.result?.dimensions?.[key];
        const valid = typeof score === "number" && Number.isFinite(score) && score >= 0 && score <= 100;
        return <div key={key}>
          <div className="flex justify-between text-xs mb-1.5"><span className="capitalize">{key}</span><span className="tabular-nums">{valid ? score.toFixed(1) : "—"}</span></div>
          <div className="h-1 rounded-full bg-white/10">{valid && <div className="rounded-full h-full bg-emerald-400" style={{width: score+"%"}}/>}</div>
        </div>;
      })}
      <Link className="flex items-center justify-between text-emerald-300" to="/dashboard/ai/market">Open CIOS <ArrowUpRight size={16}/></Link>
    </section>
    <section><h3 className="font-semibold mb-3">Startup journey</h3>
      {startup && <p className="text-xs mb-3">Recorded stage · {startup.stage || "Unspecified"}</p>}
      <ol className="grid gap-2">{stages.map((stage,i) => <li key={stage} className="flex items-center gap-3 text-muted-foreground aria-[current=step]:text-emerald-300" aria-current={startup?.stage?.toLowerCase() === stage.toLowerCase() ? "step" : undefined}><span className="text-xs tabular-nums">0{i+1}</span>{stage}</li>)}</ol>
    </section>
    <Link className="flex justify-between rounded-xl border px-4 py-3 hover:bg-white/5" to="/dashboard/pitch-evaluation">Pitch Studio <ArrowUpRight size={16}/></Link>
  </div>;
}
