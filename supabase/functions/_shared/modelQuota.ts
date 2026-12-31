// Database-only quota bridge for the direct provider path. No provider URLs or secrets.
// Current phase: the database claim RPC is NOT granted to service_role.
import type { CallResult, Workload } from "./aiProvider.ts";

export type VerifiedTokenBounds = { input: number; output: number };
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
type RequestIdentity = { requestId: string; userId: string; workload: Workload };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const positive = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;

// Only trusted, server-measured token bounds may be passed here. The existing
// chars/4 heuristic is never sufficient to authorize a model quota reservation.
export async function reserveAndClaimModelQuota(rpc: Rpc, req: RequestIdentity, bounds?: VerifiedTokenBounds): Promise<string | null> {
  if (!bounds || !positive(bounds.input) || !positive(bounds.output) || !uuid.test(req.requestId) || !uuid.test(req.userId)) return null;
  const identity = { _request: req.requestId, _user: req.userId };
  let reservation: string | null = null;
  try {
    const reserve = await rpc("ai_quota_reserve", { ...identity, _key: req.requestId, _workload: req.workload, _input: bounds.input, _output: bounds.output });
    const value = reserve.data as { allowed?: unknown; reservation_id?: unknown } | null;
    if (reserve.error || value?.allowed !== true || typeof value.reservation_id !== "string" || !uuid.test(value.reservation_id)) return null;
    reservation = value.reservation_id;
    const claim = await rpc("ai_quota_claim", { ...identity, _id: reservation, _workload: req.workload });
    if (!claim.error && (claim.data as { claimed?: unknown } | null)?.claimed === true) return reservation;
  } catch { /* no retry, fail closed */ }
  if (reservation) {
    // The SQL release cannot undo an already dispatched lease, including after
    // an ambiguous claim response. Reconciliation retains consumed capacity.
    try { await rpc("ai_quota_release", { ...identity, _id: reservation }); } catch { /* lease expires */ }
  }
  return null;
}

export async function settleModelQuota(rpc: Rpc, req: RequestIdentity, reservation: string, result: CallResult): Promise<boolean> {
  const reported = result.usage?.reported;
  const known = !!reported && Object.keys(reported).length > 0;
  try {
    const reply = await rpc("ai_quota_settle", {
      _id: reservation, _request: req.requestId, _user: req.userId,
      _status: result.status, _source: known ? "provider" : "unknown", _usage: known ? reported : null, _estimate: null,
    });
    return !reply.error && reply.data === true;
  } catch { return false; }
}
