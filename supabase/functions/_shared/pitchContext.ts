// A short, bounded summary of the person's latest Pitch Studio evaluation, for the shared AI context (the AI Co-Founder can then help improve the pitch).
// Pure: no imports. The caller reads the row as the verified user only, so one person's evaluation never reaches another person's chat.
export interface PitchContextRow {
  context: string; score_status: string | null; final_score: number | null; benchmark_version: string | null; pitch_title: string | null; created_at: string;
  qualitative: { executiveAssessment?: string; strengths?: string[]; weaknesses?: string[]; priorityImprovements?: string[]; missingInformation?: string[]; unsupportedClaims?: string[] } | null;
}
const LABEL: Record<string, string> = { investor: "Investor", mentor: "Mentor", startup: "Startup", competition: "Startup Competition (legacy)", hackathon: "Hackathon", general: "General" };
const clip = (s: unknown, n: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n) : "");
const list = (a: unknown, n: number, each: number) => (Array.isArray(a) ? a.slice(0, n).map((x) => `- ${clip(x, each)}`).filter((x) => x.length > 2).join("\n") : "");

export function pitchContextPrompt(row: PitchContextRow | null): string {
  if (!row || !row.qualitative) return "";
  const q = row.qualitative;
  const score = row.score_status === "scored" && row.final_score != null ? `final score ${Number(row.final_score).toFixed(1)} (benchmark v${clip(row.benchmark_version, 40)})`
    : row.score_status === "rubric_pending" ? "no score (benchmark configuration was pending for this context)" : "no score (it was withheld for missing evidence)";
  const parts = [
    `\n\nLATEST PITCH STUDIO EVALUATION (saved by this user): "${clip(row.pitch_title, 120) || "Untitled pitch"}", ${LABEL[row.context] ?? row.context} context, ${row.created_at.slice(0, 10)}, ${score}.`,
    `Summary: ${clip(q.executiveAssessment, 600)}`,
    list(q.strengths, 4, 160) && `Strengths:\n${list(q.strengths, 4, 160)}`,
    list(q.weaknesses, 4, 160) && `Weaknesses:\n${list(q.weaknesses, 4, 160)}`,
    list(q.missingInformation, 4, 160) && `Missing information:\n${list(q.missingInformation, 4, 160)}`,
    list(q.unsupportedClaims, 3, 160) && `Unsupported claims:\n${list(q.unsupportedClaims, 3, 160)}`,
    list(q.priorityImprovements, 4, 160) && `Priority improvements:\n${list(q.priorityImprovements, 4, 160)}`,
    "Use this to help the person improve their pitch. It is a saved AI opinion: do not recalculate or change any score, never merge it with the CIOS score, and never present it as a prediction of a real investor, mentor or judge.",
  ];
  return parts.filter(Boolean).join("\n");
}
