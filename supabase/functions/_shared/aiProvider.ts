// Phase A2: service-only configuration resolution. No runtime activation or fallback.
import type { Usage } from "./usage.ts";

export const WORKLOADS = [
  "general_chat", "coding", "startup_intelligence", "idea_generator", "idea_validator",
  "idea_explorer_evolution", "pitch_studio", "pitch_deck", "strategy_builder",
  "role_intelligence", "hackradar", "admin_intelligence", "mentor_ai",
] as const;
export type Workload = typeof WORKLOADS[number];
// Bind configured workloads to their existing authenticated capability checks.
const FEATURE_WORKLOADS: Record<string, readonly Workload[]> = {
  "ai-chat": ["general_chat","coding","startup_intelligence"],
  "idea-generator": ["idea_generator"], "idea-validator": ["idea_validator"],
  "idea-explorer": ["idea_explorer_evolution"], "idea-evolution": ["idea_explorer_evolution"],
  "pitch-evaluate": ["pitch_studio"], "pitch-feedback": ["pitch_studio"],
  "pitch-regenerate": ["pitch_studio"], "pitch-regenerator": ["pitch_studio"],
  "pitch-deck-generator": ["pitch_deck"], "strategy-builder": ["strategy_builder"],
  "role-intelligence": ["role_intelligence"], "hackradar-ingest": ["hackradar"],
  "admin-intelligence": ["admin_intelligence"], "ai-mentor": ["mentor_ai"],
};
export function defaultWorkload(feature: string): Workload {
  if (!Object.hasOwn(FEATURE_WORKLOADS, feature)) throw new Error("Unregistered AI feature");
  return FEATURE_WORKLOADS[feature][0];
}
export function workloadPermitted(feature: string, workload: Workload): boolean {
  return Object.hasOwn(FEATURE_WORKLOADS, feature) && FEATURE_WORKLOADS[feature].includes(workload);
}
export type Completion = {
  messages: { role: string; content: string }[];
  max_tokens?: number;
  stream?: boolean;
  tools?: { function: { name: string; description?: string; parameters: Record<string, unknown> } }[];
  tool_choice?: { function: { name: string } };
  response_format?: { type: string };
};
export type CallResult = {
  status: "succeeded" | "failed" | "cancelled";
  usage: Usage | null;
  completedText?: string;
  errorCategory?: string;
};
export type Candidate = {
  version: number; workload: Workload; provider?: string; model?: string;
  account_verified?: boolean; generation_allowed: false; reason: string;
  streaming?: boolean; structured_json?: boolean; tool_calling?: boolean;
  input_limit?: number; output_limit?: number;
  quotas?: { rpm: number; tpm: number; rpd: number };
};
export interface ProviderAdapter {
  provider: string;
  request(route: Candidate, input: Completion, signal?: AbortSignal): Promise<Response>;
  decode(response: unknown, name?: string): unknown;
  usage(response: unknown): Usage | null;
  stream(source: ReadableStream<Uint8Array>, finish: (result: CallResult) => Promise<void>): ReadableStream<Uint8Array>;
}
type ServiceLookup = (workload: Workload) => Promise<unknown>;
export async function resolveCandidate(workload: Workload, lookup: ServiceLookup): Promise<Candidate> {
  if (!WORKLOADS.includes(workload)) throw new Error("Unknown workload");
  const value = await lookup(workload);
  if (!value || typeof value !== "object") throw new Error("Configuration unavailable");
  const result = value as Candidate;
  if (result.workload !== workload || !Number.isSafeInteger(result.version) || result.version < 1 ||
    result.generation_allowed !== false || !["phase_a2_hold", "disabled", "unassigned"].includes(result.reason)) {
    throw new Error("Invalid configuration decision");
  }
  if (result.reason === "phase_a2_hold" && (
    result.provider !== "google-gemini" || typeof result.model !== "string" ||
    !/^gemini-[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(result.model) ||
    typeof result.account_verified !== "boolean" || result.structured_json !== true ||
    !result.quotas || ![result.quotas.rpm, result.quotas.tpm, result.quotas.rpd].every(n => Number.isSafeInteger(n) && n >= 0) ||
    !Number.isSafeInteger(result.input_limit) || !Number.isSafeInteger(result.output_limit) ||
    result.input_limit! <= 0 || result.output_limit! <= 0 ||
    (["general_chat","coding","startup_intelligence","mentor_ai"].includes(workload) && result.streaming !== true)
  )) throw new Error("Unavailable or incompatible candidate");
  return result;
}
// A separate, explicit activation migration and review must replace this hold.
export function requireGeneration(_route: Candidate): void {
  throw new Error("Generation disabled");
}
