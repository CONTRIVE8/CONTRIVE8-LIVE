// AI capability registry (Admin → AI Control → Feature registry). The server decides; this file only reads and shows. Nothing here grants or blocks anything.
import { supabase } from "@/integrations/supabase/client";

export const REGISTRY_ROLES = ["student", "innovator", "startup", "investor", "mentor", "admin"] as const;
export type RegistryRole = (typeof REGISTRY_ROLES)[number];
export type CapabilityKind = "platform" | "module" | "submodule" | "feature";

export interface Capability {
  key: string; kind: CapabilityKind; parent_key: string | null; display_name: string; description: string | null; limiter_feature: string | null;
  enabled: boolean; allowed_roles: RegistryRole[] | null; unavailable_message: string | null; version: number; sort_order: number; updated_at: string; updated_by: string | null;
  requests_24h: number | null; failed_24h: number | null;
}
export interface CapabilityHistoryRow { id: string; capability_key: string; action: "seed" | "update" | "legacy_sync"; actor: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null; reason: string | null; version: number | null; created_at: string }

export interface TreeNode { cap: Capability; children: TreeNode[]; depth: number }
export function buildTree(caps: Capability[]): TreeNode[] {
  const kids = new Map<string | null, Capability[]>();
  for (const c of [...caps].sort((a, b) => a.sort_order - b.sort_order || a.key.localeCompare(b.key))) kids.set(c.parent_key, [...(kids.get(c.parent_key) ?? []), c]);
  const make = (c: Capability, depth: number): TreeNode => ({ cap: c, depth, children: (kids.get(c.key) ?? []).map((k) => make(k, depth + 1)) });
  return (kids.get(null) ?? []).map((c) => make(c, 0));
}
/** The closest switched-off ancestor (a feature cannot run while one is off), or null. Informational: the server makes the real decision. */
export function blockedBy(c: Capability, byKey: Map<string, Capability>): Capability | null {
  let p = c.parent_key ? byKey.get(c.parent_key) : undefined;
  while (p) { if (!p.enabled) return p; p = p.parent_key ? byKey.get(p.parent_key) : undefined; }
  return null;
}
export const roleLabel = (r: string) => r.charAt(0).toUpperCase() + r.slice(1);
export const rolesSummary = (r: RegistryRole[] | null) => (r == null ? "All roles" : r.map(roleLabel).join(", "));

const rpc = async <T,>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc(fn, args);
  if (error) throw new Error(String(error.message ?? "That did not work").replace(/^.*?:\s*(?=Only admins|Please|Choose|This setting|That AI|Nothing|The unavailable)/, ""));
  return data as T;
};
export const fetchRegistry = async (): Promise<Capability[]> => (await rpc<{ capabilities: Capability[] }>("admin_ai_registry_list")).capabilities ?? [];
export const fetchRegistryHistory = (key: string | null) => rpc<CapabilityHistoryRow[]>("admin_ai_capability_history", { _key: key, _limit: 50 });
export interface CapabilityChange { key: string; enabled?: boolean; roles?: RegistryRole[] | "all"; message?: string | null; reason?: string; expectedVersion?: number }
export const setCapability = (c: CapabilityChange) => rpc<{ key: string; version: number; enabled: boolean }>("admin_ai_capability_set", {
  _key: c.key, _enabled: c.enabled ?? null, _allowed_roles: Array.isArray(c.roles) ? c.roles : null, _all_roles: c.roles === "all", _message: c.message ?? null, _clear_message: c.message === "",
  _reason: c.reason ?? null, _expected_version: c.expectedVersion ?? null,
});
