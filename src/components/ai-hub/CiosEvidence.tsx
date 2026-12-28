import { useWorkspaceDetail } from "@/hooks/useIdeaWorkspace";
import { DIMENSION_IDS } from "@/lib/cios/frameworks";
import { evidenceKinds, qualityWeights, type Observation, type Portfolio } from "@/lib/cios/pilotEvidence";
import { reviewTerms, type PilotRating, type ReviewTerm } from "@/lib/cios/pilot";

const field = "block mt-1 w-full min-w-0 rounded-md border bg-background px-2 py-2 text-sm";
function Documents({
  workspaceId,
  items,
  change,
}: {
  workspaceId: string;
  items: Observation[];
  change: (i: number, v: Partial<Observation>) => void;
}) {
  const { documents, uploadDocument } = useWorkspaceDetail(workspaceId);
  return (
    <div className="space-y-2">
      <label>
        Upload a private workspace document
        <input
          className={field}
          type="file"
          disabled={uploadDocument.isPending}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) uploadDocument.mutate(file);
            e.target.value = "";
          }}
        />
      </label>
      {items.map((item, i) => (
        <label className="block" key={item.id}>
          Link document to {item.claim || "item " + (i + 1)}
          <select className={field} value={item.documentId ?? ""} onChange={(e) => change(i, { documentId: e.target.value })}>
            <option value="">No attachment</option>
            {documents.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}
export function CiosEvidence({
  value,
  onChange,
  workspaceId,
  reviewer,
}: {
  reviewer?: string;
  value: Portfolio;
  onChange: (v: Portfolio) => void;
  workspaceId?: string | null;
}) {
  const items = value.items;
  const patch = (v: Partial<Portfolio>) => onChange({ ...value, ...v });
  const change = (i: number, v: Partial<Observation>) =>
    patch({ items: items.map((item, j) => (i === j ? { ...item, ...v } : item)) });
  const updateRating = (id: ReviewTerm | "agreement" | "consistency", v: Partial<PilotRating>) => {
    const rating = {
      reviewer,
      ...(id === "agreement" || id === "consistency" ? value[id] : value.ratings?.[id]),
      ...v,
    } as PilotRating;
    if (id === "agreement" || id === "consistency") patch({ [id]: rating });
    else patch({ ratings: { ...value.ratings, [id]: rating } });
  };
  return (
    <div className="space-y-4 text-sm">
      {!reviewer && (
        <>
          {" "}
          <p>
            Attach records to the claims they support. Workspace members can see saved assessments. Remove sensitive details
            first.
          </p>
          {items.map((item, i) => (
            <fieldset key={item.id} className="min-w-0 space-y-3 rounded-lg border p-3">
              <legend>Evidence {i + 1}</legend>
              <p className="break-all text-xs">{item.id}</p>
              {Object.entries({
                dimension: DIMENSION_IDS,
                kind: evidenceKinds,
                provenance: ["Self-reported", "AI-inferred"],
                stance: ["unknown", "supports", "contradicts"],
              }).map(([k, opts]) => (
                <label className="block capitalize" key={k}>
                  {k}
                  <select
                    className={field}
                    value={String(item[k as keyof Observation])}
                    onChange={(e) => change(i, { [k]: e.target.value })}
                  >
                    {opts.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                </label>
              ))}
              {Object.entries({
                claim: "Claim",
                origin: "Original source or cohort ID",
                date: "Collection date",
                segment: "Customer segment",
                record: "Observation or supporting record",
              }).map(([k, label]) => (
                <label key={k} className="block">
                  {label}
                  <input
                    type={k === "date" ? "date" : "text"}
                    maxLength={500}
                    className={field}
                    value={String(item[k as keyof Observation] ?? "")}
                    onChange={(e) => change(i, { [k]: e.target.value })}
                  />
                </label>
              ))}
              <button type="button" className="underline" onClick={() => patch({ items: items.filter((_, j) => j !== i) })}>
                Remove evidence
              </button>
            </fieldset>
          ))}
          <button
            type="button"
            className="rounded-full border px-4 py-2"
            onClick={() =>
              patch({
                items: [
                  ...items,
                  {
                    id: crypto.randomUUID(),
                    dimension: "problem",
                    kind: "Interview",
                    provenance: "Self-reported",
                    stance: "unknown",
                    claim: "",
                    origin: "",
                    date: "",
                    record: "",
                    segment: "",
                  },
                ],
              })
            }
          >
            + Add evidence
          </button>
          {workspaceId && items.length > 0 && <Documents workspaceId={workspaceId} items={items} change={change} />}
          {!workspaceId && <p>Open this assessment in an idea workspace to attach files.</p>}
        </>
      )}
      {reviewer &&
        items.map((item, i) => (
          <div key={item.id}>
            {" "}
            <details>
              <summary>
                Rate evidence {i + 1} · {item.claim}
              </summary>

              <label>
                Claim weight
                <input
                  className={field}
                  type="number"
                  min="0"
                  value={item.weight ?? ""}
                  onChange={(e) => change(i, { weight: e.target.value ? Number(e.target.value) : undefined })}
                />
              </label>
              {Object.keys(qualityWeights).map((k) => (
                <label className="capitalize" key={k}>
                  {k} (0–100)
                  <input
                    className={field}
                    type="number"
                    min={0}
                    max={100}
                    value={item.quality?.[k as keyof typeof qualityWeights] ?? ""}
                    onChange={(e) =>
                      change(i, { quality: { ...item.quality, [k]: e.target.value ? Number(e.target.value) : undefined } })
                    }
                  />
                </label>
              ))}
            </details>
          </div>
        ))}
      {reviewer && items.length > 0 && (
        <details>
          <summary>Reviewer scores and readiness</summary>
          <p className="my-2 text-xs">
            Your authenticated account will be recorded with the review. Use evidence in the same dimension as the rating.
            Discovery and commitment quality require Market evidence. Leave unsupported ratings blank.
          </p>
          {Object.entries({
            ...reviewTerms,
            agreement: "Independent agreement",
            consistency: "Input consistency",
            readiness: "Manual readiness decision",
          }).map(([key, label]) => {
            const id = key as ReviewTerm | "agreement" | "consistency";
            const r =
              key === "readiness"
                ? value.readiness
                : id === "agreement" || id === "consistency"
                  ? value[id]
                  : value.ratings?.[id];
            const set = (k: string, v: string) =>
              key === "readiness"
                ? patch({ readiness: { reviewer, ...value.readiness, [k]: v } as Portfolio["readiness"] })
                : updateRating(id, { [k]: k === "score" ? (v ? Number(v) : undefined) : v });
            return (
              <details className="border-t py-2" key={key}>
                <summary>{label}</summary>

                <label>
                  Evidence
                  <select className={field} value={r?.evidenceId ?? ""} onChange={(e) => set("evidenceId", e.target.value)}>
                    <option value="">Select a record</option>
                    {items.map((o, i) => (
                      <option key={o.id} value={o.id}>
                        {i + 1}. {o.claim}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Reason
                  <input className={field} value={r?.rationale ?? ""} onChange={(e) => set("rationale", e.target.value)} />
                </label>
                {key === "readiness" ? (
                  <label>
                    Decision
                    <input
                      className={field}
                      value={value.readiness?.decision ?? ""}
                      onChange={(e) => set("decision", e.target.value)}
                    />
                  </label>
                ) : (
                  <label>
                    Rating (0–100)
                    <input
                      className={field}
                      type="number"
                      min={0}
                      max={100}
                      value={(r as PilotRating)?.score ?? ""}
                      onChange={(e) => set("score", e.target.value)}
                    />
                  </label>
                )}
              </details>
            );
          })}
        </details>
      )}
    </div>
  );
}
