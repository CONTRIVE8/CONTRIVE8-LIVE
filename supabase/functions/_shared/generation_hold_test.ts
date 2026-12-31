import { beginRequest, gatewayFetch, geminiFetch, type ReqCtx } from "./guard.ts";
import { devProject, GEMINI_PROVIDER, googleRequest } from "./gemini.ts";

Deno.test("DEV budget hold prevents both transports before DB, key access or network", async () => {
  if (Deno.env.get("SUPABASE_URL") !== devProject) throw new Error("DEV only");
  for (const provider of [undefined, GEMINI_PROVIDER] as const) {
    const result = await beginRequest(null as never, { feature: "ai-chat", userId: "test", provider });
    if (result.ok || result.response.status !== 503 || (await result.response.json()).code !== "generation_paused") {
      throw new Error("generation unlocked");
    }
  }
  const ctx = { userId: "test", provider: GEMINI_PROVIDER, kind: "ai" } as ReqCtx;
  if ((await gatewayFetch(ctx, {})).status !== 503 || (await geminiFetch(ctx, {}, "general_chat")).status !== 503) {
    throw new Error("transport unlocked");
  }
  try {
    await googleRequest({version:1,workload:"general_chat",generation_allowed:false,reason:"phase_a2_hold"}, { messages: [] });
  } catch (error) {
    if (error instanceof Error && error.message === "Generation disabled") return;
    throw error;
  }
  throw new Error("direct request unlocked");
});

import { defaultWorkload, workloadPermitted } from "./aiProvider.ts";
for (const feature of [
  "ai-chat","ai-mentor","admin-intelligence","role-intelligence","strategy-builder",
  "hackradar-ingest","idea-generator","idea-validator","idea-explorer","idea-evolution",
  "pitch-feedback","pitch-deck-generator","pitch-evaluate","pitch-regenerate","pitch-regenerator",
]) {
  Deno.test(feature + " routes through a registered workload and stops before reservation", async () => {
    const workload = defaultWorkload(feature);
    if (!workloadPermitted(feature, workload)) throw Error("Unregistered route");
    const result = await beginRequest(null as never, {feature,userId:"test"});
    if (result.ok || (await result.response.json()).code !== "generation_paused") throw Error("Hold failed");
    const ctx = {feature,userId:"test",provider:GEMINI_PROVIDER,kind:"ai"} as ReqCtx;
    if ((await geminiFetch(ctx, {})).status !== 503) throw Error("Transport open");
  });
}
