// Read-only view of Layer 1: the canonical CIOS core benchmark engine (CIOS Final). Its formulas, bands and weights are version-controlled code
// (src/lib/cios/*), not administrator data, so nothing here can be edited. It exists so an administrator can see exactly which rules come from CIOS Final,
// which version is running, and which specification gaps are still open (an open gap blocks the numbers that depend on it; nothing is invented).
import { Lock, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CIOS_BENCHMARK_VERSION } from "@/lib/cios/bands";
import { DEFAULT_CIOS_CONFIG } from "@/lib/cios/config";
import { FRAMEWORK_REGISTRY } from "@/lib/cios/frameworks";
import { SPEC_GAPS } from "@/lib/cios/gaps";
import { CIOS_COMPLETENESS_POLICY_VERSION, CIOS_CONSISTENCY_POLICY_VERSION, CIOS_EVIDENCE_POLICY_VERSION, CIOS_FORMULA_VERSION, CIOS_REALITY_POLICY_VERSION } from "@/lib/cios/versions";

/** A gap is only closed by approved data in the CIOS config (or an approved decision). Gaps the specification itself settles through a recorded decision are marked as such. */
const DECIDED: Record<string, string> = { "GAP-09": "decision D-06 (largest single penalty)", "GAP-10": "decision D-03 (the tables win over the examples)" };
const needsConfig: Record<string, keyof typeof DEFAULT_CIOS_CONFIG> = { "GAP-01": "problemParts", "GAP-02": "impactBands", "GAP-05": "customerTables", "GAP-06": "noveltyFallback", "GAP-08": "frameworks" };

export function CiosCorePanel() {
  const closed = (id: string) => (DECIDED[id] ? "decided" : needsConfig[id] && DEFAULT_CIOS_CONFIG[needsConfig[id]] != null ? "closed" : "open");
  const open = SPEC_GAPS.filter((g) => closed(g.id) === "open");
  return (
    <Card data-testid="cios-core"><CardHeader className="pb-2">
      <CardTitle className="flex flex-wrap items-center gap-2 text-base"><Lock className="h-4 w-4" />CIOS core benchmark engine<Badge variant="secondary" className="gap-1"><ShieldCheck className="h-3 w-3" />CIOS Final</Badge></CardTitle>
      <CardDescription>Layer 1 · read-only. These formulas, benchmark tables and weights are defined by the CIOS specification and kept in version-controlled code. You do not re-enter them here, and changing a Pitch Studio weight never changes them. Pitch Studio criteria set to “CIOS Final” read their scores from here.</CardDescription></CardHeader>
      <CardContent className="space-y-4 text-sm">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3" data-testid="cios-versions">
          {[["Formula", CIOS_FORMULA_VERSION], ["Benchmarks", CIOS_BENCHMARK_VERSION], ["Evidence policy", CIOS_EVIDENCE_POLICY_VERSION], ["Completeness policy", CIOS_COMPLETENESS_POLICY_VERSION], ["Consistency policy", CIOS_CONSISTENCY_POLICY_VERSION], ["Reality policy", CIOS_REALITY_POLICY_VERSION]]
            .map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-medium">{v}</dd></div>)}
        </dl>
        <div><p className="mb-1 font-medium">Frameworks</p>
          <ul className="space-y-1" data-testid="cios-frameworks">{FRAMEWORK_REGISTRY.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2"><span className="font-medium">{f.name}</span><Badge variant={f.status === "active" ? "default" : "outline"}>{f.status}</Badge>
              <span className="text-xs text-muted-foreground">{f.weights ? Object.entries(f.weights).map(([d, w]) => `${d} ${Number(((w as number) * 100).toFixed(2))}%`).join(" · ") : f.inactiveReason ?? "No weights defined"}</span></li>))}</ul></div>
        <div><p className="mb-1 font-medium">Specification gaps <span className="font-normal text-muted-foreground">· {open.length} open of {SPEC_GAPS.length}. A number that depends on an open gap is not produced; no value is guessed.</span></p>
          <details><summary className="cursor-pointer text-muted-foreground">Show the gaps</summary>
            <ul className="mt-2 space-y-1.5" data-testid="cios-gaps">{SPEC_GAPS.map((g) => (
              <li key={g.id} className="rounded border p-2"><div className="flex flex-wrap items-center gap-2"><Badge variant={closed(g.id) === "open" ? "outline" : "secondary"}>{g.id}</Badge>
                <span className="text-xs">{closed(g.id) === "open" ? "Open" : closed(g.id) === "decided" ? `Decided: ${DECIDED[g.id]}` : "Closed"}</span></div>
                <p className="mt-1">{g.title}</p><p className="text-xs text-muted-foreground">Affects: {g.affects}. Needs: {g.needs}.</p></li>))}</ul></details></div>
      </CardContent></Card>
  );
}
