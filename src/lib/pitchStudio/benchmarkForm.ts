// The admin editor's form model. Everything is text while the admin types; formToConfig turns it into the object the engine validates.
// Anything left blank stays missing (NaN / undefined) so validation names it. NOTHING is defaulted: no weight, threshold, score or scale is ever pre-filled.
import { DIMENSIONS, type CriterionSource, type BenchmarkConfig, type BenchmarkCriterion, type Band, type ConfigRow, type ContextId, type Dimension, type Category, type BandKey } from "./index";


export interface BandForm { label: string; min: string; max: string; score: string; description: string; evidence: string; guidance: string; conditions: string }
export interface CriterionForm {
  id: string; name: string; description: string; enabled: boolean; /** "cios": scored by the CIOS engine from the saved CIOS evaluation (admin sets weight and descriptive bands only) */ source: CriterionSource; category: Category; dimension: Dimension | ""; weight: string; instructions: string; evidenceRequirements: string;
  type: "qualitative" | "quantitative"; metricName: string; metricUnit: string; benchmarks: Partial<Record<BandKey, BandForm[]>>;
}
export interface ConfigForm { id: string | null; context: ContextId | ""; name: string; scaleMin: string; scaleMax: string; conf: "" | "yes" | "no"; reality: "" | "yes" | "no"; source: string; criteria: CriterionForm[] }

/** The five standard performance-band LABELS. Thresholds and scores are left blank for the admin to supply. */
export const STANDARD_BAND_LABELS = ["Poor", "Below Average", "Average", "Good", "Excellent"] as const;

export const emptyBand = (label = ""): BandForm => ({ label, min: "", max: "", score: "", description: "", evidence: "", guidance: "", conditions: "" });
export const emptyCriterion = (over: Partial<CriterionForm> = {}): CriterionForm => ({
  id: "", name: "", description: "", enabled: true, source: "pitch", category: "startup_quality", dimension: "", weight: "", instructions: "", evidenceRequirements: "", type: "qualitative", metricName: "", metricUnit: "", benchmarks: {}, ...over,
});
export const emptyForm = (context: ContextId | "" = ""): ConfigForm => ({ id: null, context, name: "", scaleMin: "", scaleMax: "", conf: "", reality: "", source: "", criteria: [] });
/** A criterion scored by one of the six CIOS dimensions: only the name and id are filled in. Its score comes from the CIOS engine, not from the admin. */
export const dimensionCriterion = (d: Dimension): CriterionForm => emptyCriterion({ id: d, name: DIMENSIONS.find((x) => x.id === d)!.label, dimension: d, source: "cios" });

const s = (v: unknown) => (v == null ? "" : String(v));
const n = (v: string) => (v.trim() === "" ? NaN : Number(v));
const opt = (v: string) => (v.trim() ? v.trim() : undefined);

const bandToForm = (b: Band): BandForm => ({ label: b.label, min: s(b.min), max: s(b.max), score: s(b.score), description: s(b.description), evidence: s(b.evidence), guidance: s(b.guidance), conditions: s(b.conditions) });
export function configToForm(r: ConfigRow): ConfigForm {
  return {
    id: r.id, context: r.context, name: r.name, scaleMin: s(r.scale_min), scaleMax: s(r.scale_max), conf: r.adjustments?.confidenceModifier ? "yes" : "no", reality: r.adjustments?.realityPenalty ? "yes" : "no", source: r.source,
    criteria: (r.criteria ?? []).map((c) => ({
      id: c.id, name: c.name, description: c.description, enabled: c.enabled, source: c.source === "cios" ? "cios" : "pitch", category: c.category, dimension: c.dimension ?? "", weight: s(Number((Number(c.weight) * 100).toFixed(6))),
      instructions: s(c.instructions), evidenceRequirements: s(c.evidenceRequirements), type: c.type, metricName: s(c.metric?.name), metricUnit: s(c.metric?.unit),
      benchmarks: Object.fromEntries(Object.entries(c.benchmarks ?? {}).map(([k, v]) => [k, (v ?? []).map(bandToForm)])) as CriterionForm["benchmarks"],
    })),
  };
}

export function formToConfig(f: ConfigForm): BenchmarkConfig {
  const criteria: BenchmarkCriterion[] = f.criteria.map((c) => {
    const benchmarks: BenchmarkCriterion["benchmarks"] = {};
    for (const [k, bands] of Object.entries(c.benchmarks)) {
      if (!bands || !bands.length) continue;
      benchmarks[k as BandKey] = bands.map((b): Band => ({
        label: b.label.trim(), min: n(b.min), max: n(b.max), ...(c.type === "quantitative" ? { score: n(b.score) } : {}),
        description: opt(b.description), evidence: opt(b.evidence), guidance: opt(b.guidance), conditions: opt(b.conditions),
      }));
    }
    return {
      id: c.id.trim(), name: c.name.trim(), description: c.description.trim(), enabled: c.enabled, ...(c.source === "cios" ? { source: "cios" as const } : {}), category: c.category, dimension: c.dimension || null,
      weight: c.enabled || c.weight.trim() !== "" ? Number((n(c.weight) / 100).toFixed(8)) : 0, instructions: opt(c.instructions), evidenceRequirements: opt(c.evidenceRequirements),
      type: c.type, metric: c.type === "quantitative" ? { name: c.metricName.trim(), ...(opt(c.metricUnit) ? { unit: c.metricUnit.trim() } : {}) } : null, benchmarks,
    };
  });
  return {
    context: f.context as ContextId, version: "draft", name: f.name.trim(), scaleMin: n(f.scaleMin), scaleMax: n(f.scaleMax), source: f.source.trim(),
    adjustments: (f.conf && f.reality ? { confidenceModifier: f.conf === "yes", realityPenalty: f.reality === "yes" } : undefined) as BenchmarkConfig["adjustments"], criteria,
  };
}

export const moveItem = <T,>(list: T[], from: number, to: number): T[] => {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list]; const [x] = next.splice(from, 1); next.splice(to, 0, x); return next;
};
/** Enabled weights as typed, in percent. Blank counts as nothing. */
export const typedTotal = (cs: CriterionForm[]) => Number(cs.filter((c) => c.enabled).reduce((t, c) => t + (Number(c.weight) || 0), 0).toFixed(6));
/** Two forms that mean the same thing (used to know if there is anything to save). */
export const sameForm = (a: ConfigForm, b: ConfigForm) => JSON.stringify(a) === JSON.stringify(b);
