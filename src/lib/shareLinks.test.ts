import { describe, it, expect } from "vitest";
import { emailUrl, facebookUrl, isLocalAddress, linkedinUrl, whatsappUrl, xUrl } from "./shareLinks";

const t = { title: "Great idea: AI for farms & more", url: "https://contriver.app/dashboard/post/abc-123" };
describe("share addresses", () => {
  it("WhatsApp carries the context AND the public link, encoded", () => {
    const u = whatsappUrl(t);
    expect(u.startsWith("https://api.whatsapp.com/send?text=")).toBe(true);
    const decoded = decodeURIComponent(u.split("text=")[1]);
    expect(decoded).toContain("Great idea: AI for farms & more");
    expect(decoded).toContain(t.url);
  });
  it("X, LinkedIn and Facebook carry the link", () => {
    expect(xUrl(t)).toContain(encodeURIComponent(t.url));
    expect(linkedinUrl(t)).toBe(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(t.url)}`);
    expect(facebookUrl(t)).toContain(`u=${encodeURIComponent(t.url)}`);
  });
  it("e-mail opens the composer with a subject and the link in the body", () => {
    const u = emailUrl(t);
    expect(u.startsWith("mailto:?subject=")).toBe(true);
    expect(decodeURIComponent(u)).toContain(t.url);
  });
  it("long titles are shortened, and an empty title still gives a sensible message", () => {
    expect(decodeURIComponent(whatsappUrl({ title: "x".repeat(500), url: t.url }))).toContain("…");
    expect(decodeURIComponent(whatsappUrl({ title: "", url: t.url }))).toContain("CONTRIVE8");
  });
  it("recognises addresses that only work on this computer", () => {
    expect(isLocalAddress("http://localhost:8081/dashboard/post/1")).toBe(true);
    expect(isLocalAddress("http://127.0.0.1:3000/x")).toBe(true);
    expect(isLocalAddress("https://contriver.app/x")).toBe(false);
  });
});
