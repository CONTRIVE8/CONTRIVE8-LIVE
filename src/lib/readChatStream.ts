/** Reject truncated streams before the caller persists an assistant message. */
export async function readChatStream(body: ReadableStream<Uint8Array>, onDelta: (s:string)=>void) {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", {fatal:true});
  let pending = "", answer = "";
  try {
    while (true) {
      const {done,value} = await reader.read();
      pending += decoder.decode(value, {stream: !done});
      const lines = pending.split("\n");
      pending = done ? "" : lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
          if (!answer.trim()) throw new Error("Empty AI reply");
          return answer;
        }
        let frame;
        try { frame = JSON.parse(data); } catch { throw new Error("Malformed AI stream"); }
        if (!frame || frame.error) throw new Error("AI stream interrupted");
        const delta = frame.choices?.[0]?.delta?.content;
        if (delta == null) continue;
        if (typeof delta !== "string") throw new Error("Malformed AI delta");
        if (delta) { answer += delta; onDelta(delta); }
      }
      if (done) throw new Error("Incomplete AI reply");
    }
  } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
}
