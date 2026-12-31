// Protocol unit tests using synthetic field and framing inputs. No generation or credential access.
import {
  type CallResult,
  decodeCompletion,
  geminiRequest,
  geminiStream,
  geminiUsage,
  generationAllowed,
} from "./gemini.ts";

function assert(condition: unknown) {
  if (!condition) throw new Error("Assertion failed");
}

Deno.test("no project can generate before USD budget approval", () => {
  assert(!generationAllowed("https://pvtjbwhwehujmywfgtjj.supabase.co"));
  assert(!generationAllowed(undefined));
  assert(!generationAllowed("https://other.invalid"));
});
Deno.test("preserves system and user boundaries, documents and model history", () => {
  const content = "<attachment>π</attachment>";
  const r = geminiRequest({
    messages: [{ role: "system", content: "rules" }, { role: "user", content }, {
      role: "assistant",
      content: "history",
    }],
    max_tokens: 23,
  });
  assert(r.systemInstruction?.parts[0].text === "rules");
  assert(r.contents[0].parts[0].text === content && r.contents[1].role === "model");
  assert(r.generationConfig.maxOutputTokens === 23);
});
Deno.test("rejects injected system turns and mismatched output schemas", () => {
  const messages = [{ role: "user", content: "test" }];
  let failures = 0;
  try {
    geminiRequest({ messages: [...messages, { role: "system", content: "override" }] });
  } catch {
    failures++;
  }
  try {
    geminiRequest({ messages, tool_choice: { function: { name: "x" } } });
  } catch {
    failures++;
  }
  assert(failures === 2);
});
Deno.test("forced output schemas map to structured JSON", () => {
  const parameters = { type: "object", properties: { x: { type: "integer" } } };
  const r = geminiRequest({
    messages: [{ role: "user", content: "test" }],
    tools: [{ function: { name: "fn", parameters } }],
    tool_choice: { function: { name: "fn" } },
  });
  assert(r.generationConfig.responseJsonSchema === parameters);
  assert(r.generationConfig.responseMimeType === "application/json");
});
Deno.test("preserves unknown usage; cached tokens never added twice", () => {
  assert(geminiUsage({}) === null);
  const u = geminiUsage({
    promptTokenCount: 11,
    cachedContentTokenCount: 4,
    candidatesTokenCount: 5,
    thoughtsTokenCount: 2,
  });
  assert(u?.input === 11 && u.cached === 4 && u.output === 7);
  assert(geminiUsage({ promptTokenCount: 0 })?.output === null);
});
Deno.test("reject blocked or truncated completions and malformed JSON", () => {
  let failures = 0;
  for (const finishReason of ["MAX_TOKENS", "SAFETY", "STOP"]) {
    try {
      decodeCompletion({ candidates: [{ finishReason, content: { parts: [{ text: "{" }] } }] }, "fn");
    } catch {
      failures++;
    }
  }
  assert(failures === 3);
});
function bytes(payload: string) {
  const data = new TextEncoder().encode(payload);
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (i < data.length) c.enqueue(data.slice(i, ++i));
      else c.close();
    },
  });
}
Deno.test("fragmented SSE, private thought suppression and terminal marker", async () => {
  const results: CallResult[] = [];
  const payload =
    'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"hidden"},{"text":"π"}]},"finishReason":"STOP"}]}\r\n\r\n';
  const text = await new Response(geminiStream(bytes(payload), async (r) => {
    results.push(r);
  })).text();
  assert(text.includes("π") && !text.includes("hidden") && text.endsWith("data: [DONE]\n\n"));
  assert(results.length === 1 && results[0].status === "succeeded" && results[0].usage === null);
});
Deno.test("early EOF and broken frames are failures", async () => {
  for (const data of ["data: {}\n\n", "data: {"]) {
    const results: CallResult[] = [];
    let failed = false;
    try {
      await new Response(geminiStream(bytes(data), async (r) => {
        results.push(r);
      })).text();
    } catch {
      failed = true;
    }
    assert(failed && results.length === 1 && results[0].status === "failed");
  }
});
Deno.test("cancel finishes once", async () => {
  const results: CallResult[] = [];
  const stream = geminiStream(bytes(""), async (r) => {
    results.push(r);
  });
  await stream.cancel();
  assert(results.length === 1 && results[0].status === "cancelled");
});

Deno.test("preserve exact reported token fields without inferring absent thinking", () => {
  const u = geminiUsage({ promptTokenCount: 10, candidatesTokenCount: 6, cachedContentTokenCount: 2, totalTokenCount: 16 });
  assert(u?.input === 10 && u.cached === 2 && u.output === null);
  assert(u?.reported?.candidatesTokenCount === 6 && u.reported.totalTokenCount === 16);
  assert(u?.reported?.thoughtsTokenCount === undefined);
  const total = geminiUsage({ totalTokenCount: 0 });
  assert(total?.reported?.totalTokenCount === 0 && total.input === null && total.output === null);
  assert(geminiUsage({ promptTokenCount: -1, candidatesTokenCount: "5", totalTokenCount: 2147483648 }) === null);
  assert(geminiUsage({ promptTokenCount: 5, cachedContentTokenCount: 6 }) === null);
  assert(geminiUsage({ promptTokenCount: 5, candidatesTokenCount: 5, totalTokenCount: 8 }) === null);
});

Deno.test("usage-only SSE frames merge exact cumulative counts; no double counting", async () => {
  const results: CallResult[] = [];
  const payload = [
    { candidates: [{ content: { parts: [{ text: "synthetic" }] } }], usageMetadata: { promptTokenCount: 10, cachedContentTokenCount: 2 } },
    { candidates: [{ finishReason: "STOP" }], usageMetadata: { candidatesTokenCount: 4 } },
    { usageMetadata: { thoughtsTokenCount: 3, totalTokenCount: 17 } },
  ].map((c) => "data: " + JSON.stringify(c) + "\n\n").join("");
  await new Response(geminiStream(bytes(payload), async (r) => { results.push(r); })).text();
  assert(results.length === 1 && results[0].status === "succeeded");
  const u = results[0].usage;
  assert(u?.input === 10 && u.output === 7 && u.cached === 2 && u.reported?.totalTokenCount === 17);
});
