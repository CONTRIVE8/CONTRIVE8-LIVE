import { reserveAndClaimModelQuota, settleModelQuota } from "./modelQuota.ts";
const id = "a2300000-0000-4000-8000-000000000001";
const req = { requestId: id, userId: "a2300000-0000-4000-8000-000000000002", workload: "coding" as const };
const bounds = { input: 10, output: 20 };
function assert(ok: unknown) { if (!ok) throw Error("Assertion failed"); }

Deno.test("no verified bounds or invalid identity means zero RPCs", async () => {
  const rpc = () => { throw Error("RPC must not be called"); };
  assert(await reserveAndClaimModelQuota(rpc, req) === null);
  assert(await reserveAndClaimModelQuota(rpc, req, { ...bounds, input: -1 }) === null);
  assert(await reserveAndClaimModelQuota(rpc, { ...req, userId: "invalid" }, bounds) === null);
});
Deno.test("database hold or duplicate refuses without claim, retry, or fallback", async () => {
  for (const code of ["generation_hold", "duplicate", "rpm", "tpm", "rpd", "spend_hold"]) {
    const calls: string[] = [];
    const rpc = async (name: string) => { calls.push(name); return { data: { allowed: false, code }, error: null }; };
    assert(await reserveAndClaimModelQuota(rpc, req, bounds) === null);
    assert(calls.join(",") === "ai_quota_reserve");
  }
});
Deno.test("claim permission denial releases only the reserved lease", async () => {
  const calls: string[] = [];
  const rpc = async (name: string) => {
    calls.push(name);
    if (name === "ai_quota_reserve") return { data: { allowed: true, reservation_id: id }, error: null };
    if (name === "ai_quota_claim") return { data: null, error: { code: "42501" } };
    return { data: true, error: null };
  };
  assert(await reserveAndClaimModelQuota(rpc, req, bounds) === null);
  assert(calls.join(",") === "ai_quota_reserve,ai_quota_claim,ai_quota_release");
});
Deno.test("synthetic claim contract, no provider call", async () => {
  const calls: string[] = [];
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.push(name);
    assert(args._request === req.requestId && args._user === req.userId);
    return { data: name === "ai_quota_reserve" ? { allowed: true, reservation_id: id } : { claimed: true }, error: null };
  };
  assert(await reserveAndClaimModelQuota(rpc, req, bounds) === id);
  assert(calls.join(",") === "ai_quota_reserve,ai_quota_claim");
});
Deno.test("settle exact provider fields; legacy estimate is never reported as actual", async () => {
  const calls: Record<string, unknown>[] = [];
  const rpc = async (_name: string, args: Record<string, unknown>) => { calls.push(args); return { data: true, error: null }; };
  assert(await settleModelQuota(rpc, req, id, { status: "failed", usage: { input: 123, output: 456 } }));
  assert(calls[0]._source === "unknown" && calls[0]._usage === null);
  assert(await settleModelQuota(rpc, req, id, { status: "succeeded", usage: { reported: { totalTokenCount: 12, candidatesTokenCount: 5 } } }));
  assert(calls[1]._source === "provider" && JSON.stringify(calls[1]._usage) === '{"totalTokenCount":12,"candidatesTokenCount":5}');
});
