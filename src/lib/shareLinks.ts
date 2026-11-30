/** Share-sheet address builders. Pure, so they are easy to test: each returns the address to open. */
export interface ShareTarget { title: string; url: string }

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const text = (t: ShareTarget) => `${clip(t.title.replace(/\s+/g, " ").trim() || "Check this out on CONTRIVE8", 140)}\n\n${t.url}`;

export const whatsappUrl = (t: ShareTarget) => `https://api.whatsapp.com/send?text=${encodeURIComponent(text(t))}`;
export const xUrl = (t: ShareTarget) => `https://twitter.com/intent/tweet?text=${encodeURIComponent(clip(t.title.replace(/\s+/g, " ").trim(), 200))}&url=${encodeURIComponent(t.url)}`;
export const linkedinUrl = (t: ShareTarget) => `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(t.url)}`;
export const facebookUrl = (t: ShareTarget) => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(t.url)}`;
export const emailUrl = (t: ShareTarget) =>
  `mailto:?subject=${encodeURIComponent(clip(t.title.replace(/\s+/g, " ").trim() || "A post on CONTRIVE8", 90))}&body=${encodeURIComponent(`${text(t)}\n`)}`;

/** True for an address that must never be sent to other people (it only works on this computer). */
export const isLocalAddress = (url: string) => /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(url);
