/** Does this image address actually load in this browser? (A saved photo URL can stop working: deleted file, expired link.) */
export type ProbeResult = "ok" | "broken";

const known = new Map<string, ProbeResult>(); // remembered for this page session only; never used for any decision beyond "does it load"

/**
 * Resolves "broken" only when the browser reports an error (or an empty image). If nothing is reported within
 * `timeoutMs` (slow network) it resolves "ok" WITHOUT remembering it, so a slow connection never locks someone out.
 */
export function probeImage(url: string, timeoutMs = 4000): Promise<ProbeResult> {
  const cached = known.get(url);
  if (cached) return Promise.resolve(cached);
  return new Promise<ProbeResult>((resolve) => {
    if (typeof Image === "undefined") return resolve("ok");
    const img = new Image();
    let done = false;
    const finish = (r: ProbeResult, remember: boolean) => { if (done) return; done = true; clearTimeout(timer); img.onload = null; img.onerror = null; if (remember) known.set(url, r); resolve(r); };
    const timer = setTimeout(() => finish("ok", false), timeoutMs);
    img.onload = () => finish(img.naturalWidth > 0 ? "ok" : "broken", true);
    img.onerror = () => finish("broken", true);
    img.src = url;
  });
}
export const forgetProbe = (url: string) => known.delete(url);
export const resetProbes = () => known.clear();
