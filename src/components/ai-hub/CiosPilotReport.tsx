import { CiosFinance } from "./CiosFinance";
import type { CiosInputs, CiosResult } from "@/lib/cios/engine";
import { pilotFrameworks } from "@/lib/cios/frameworks";
const fmt = (v?: number | null) => (v == null ? "Pending" : Number(v.toFixed(3)).toString());
export function CiosPilotReport({
  result: r,
  inputs,
  savedAt,
}: {
  result: CiosResult;
  inputs?: CiosInputs | null;
  savedAt?: string | null;
}) {
  const p = inputs?.pilot,
    e = r.pilotEvidence,
    fw = pilotFrameworks.find((f) => f.id === r.framework.id);
  const quick = p?.mode === "Quick Check";
  const lowest = r.framework.contributions.filter((c) => c.score != null).sort((a, b) => a.score! - b.score!)[0];
  const experiments = {
    idea_validation: "Interview a target customer about the last incident and document their workaround and cost.",
    hackathon: "Watch a new user try the critical prototype task without coaching. Record where they stop.",
    startup_execution: "Request a dated paid pilot and measure repeat use in the same cohort.",
  };
  return (
    <article className="min-w-0 space-y-4 break-words text-sm">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-primary">
          CIOS 2.0 · {p?.mode} · {r.framework.name}
        </p>
        <h3 className="mt-1 text-lg font-semibold">{quick ? "Preliminary assessment" : fw?.purpose}</h3>
        <p className="text-xs text-muted-foreground">
          {savedAt && new Date(savedAt).toLocaleString()} · {r.versions.formula} · {r.framework.version} · {r.versions.benchmark}
        </p>
      </header>
      <div className="grid gap-2 sm:grid-cols-3">
        {[
          ["Assessment", fmt(r.framework.score)],
          ["Evidence confidence", fmt(e?.confidence)],
          ["Decision readiness", e?.readiness ?? "Awaiting review"],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl border bg-muted/30 p-3">
            <p className="text-xs text-muted-foreground">{k}</p>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      <p>
        {quick
          ? "This check identifies what to validate. Standard collects the supporting measurements."
          : "The assessment sums weighted contributions. Missing inputs stay open. Confidence does not change the score."}
      </p>
      <p>Evidence to collect · {fw?.requiredInputs.join(", ")}</p>
      {!quick &&
        r.framework.contributions.map((c) => {
          const d = r.dimensionDetails[c.dimension];
          return (
            <details key={c.dimension} className="rounded-lg border p-3">
              <summary className="cursor-pointer">
                {d.label} · {fmt(c.score)} × {fmt(c.weight * 100)}% → {fmt(c.points)} points
              </summary>
              <progress
                className="mt-2 w-full accent-primary"
                max="100"
                value={c.score ?? 0}
                aria-label={d.label + " score"}
                hidden={c.score == null}
              />
              <p className="my-2">{d.formula}</p>
              {d.warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
              {d.nodeIds
                .map((id) => r.nodes[id])
                .filter(Boolean)
                .map((n) => (
                  <div className="border-t py-2 text-xs" key={n.id}>
                    <b>
                      {n.label} · {fmt(n.value)}
                    </b>
                    <p>
                      {n.formula} {n.band}
                    </p>
                    <p>
                      {Object.entries(n.inputs)
                        .map(([k, v]) => k + " = " + (v ?? "unknown"))
                        .join(" · ")}
                    </p>
                    <p>{n.missing.join(", ")}</p>
                  </div>
                ))}
            </details>
          );
        })}
      {lowest && (
        <p>
          Lowest measured dimension · {lowest.dimension} ({fmt(lowest.score)}). Review the supporting records before deciding what
          to change.
        </p>
      )}
      {!quick && (
        <details>
          <summary>Adoption and conversion diagnostics</summary>
          {[
            "registered",
            "active",
            "paying",
            "pilots",
            "interviewed",
            "taskCompletion",
            "paidConversion",
            "activation",
            "retention",
            "churn",
            "mrr",
          ]
            .map((id) => r.nodes[id])
            .filter((n) => n?.value != null)
            .map((n) => (
              <p key={n.id}>
                {n.label} · {fmt(n.value)} · {n.formula} ·{" "}
                {Object.entries(n.inputs)
                  .map(([k, v]) => k + " = " + v)
                  .join(", ")}
              </p>
            ))}
        </details>
      )}
      <section className="space-y-2">
        <h4 className="font-medium">Evidence and risks</h4>
        <p>Search and community metrics come from founder entries. No external data feed is connected.</p>
        <p>Market comparison · {e?.reality}. Correct the source or scope before reassessing. No penalty applied.</p>
        {p?.portfolio?.items.map((i) => (
          <div key={i.id} className="rounded-md border p-2 text-xs">
            <b>
              {i.dimension} · {i.claim}
            </b>{" "}
            · {i.date} · {i.kind} · {i.origin} · {i.segment} · {i.provenance}
            <p>{i.record}</p>
            <p>
              {i.documentId && "Workspace document " + i.documentId + " · "}Record {i.id} · Quality {fmt(e?.trace[i.id])}
            </p>
          </div>
        ))}
        {e && (
          <details>
            <summary>Confidence calculation</summary>
            <p>
              30% completeness ({fmt(e.completeness)}) + 45% evidence quality ({fmt(e.quality)}) + 15% independent agreement (
              {fmt(e.agreement)}) + 10% input consistency ({fmt(e.consistency)})
            </p>
            <p>
              Item quality uses 25% credibility, 25% relevance, 15% freshness, 20% verification and 15% directness. Average
              independent sources per claim, then divide the weighted sum by the sum of claim weights.
            </p>
            {e.breakdown.map((x) => (
              <p key={x.claim}>
                {x.claim} · mean {fmt(x.mean)} × weight {fmt(x.weight)}
              </p>
            ))}
            <p>
              Repeated records excluded · {e.duplicates.length}. Conflicting claims · {e.conflicts.join(", ") || "none flagged"}
            </p>
            <p>{r.confidence.missing.join(" · ")}</p>
          </details>
        )}
      </section>
      <aside className="rounded-xl bg-primary/5 p-4">
        <h4 className="font-semibold">Next experiment</h4>
        <p>{experiments[r.framework.id as keyof typeof experiments] ?? "Verify the obtainable market with a channel test."}</p>
        <p className="mt-2">Still open · {r.framework.missing.join(", ") || "No missing dimensions"}</p>
        {p?.portfolio?.experiments && <p>Completed · {p.portfolio.experiments}</p>}
      </aside>
      <CiosFinance />
    </article>
  );
}
