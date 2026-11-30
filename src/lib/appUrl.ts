/**
 * The public address of the app, for links that leave the app (WhatsApp, e-mail, "Copy link"...).
 *
 * Set VITE_APP_URL in the environment:  dev  -> http://localhost:8081 production -> https://your-domain
 * If it is not set we fall back to the address the app is running on, which is the real domain in production.
 * Nothing in the code is hard-wired to localhost.
 */
export function appBaseUrl(): string {
  const configured = (import.meta.env?.VITE_APP_URL as string | undefined)?.trim();
  const base = configured || (typeof window !== "undefined" ? window.location.origin : "");
  return base.replace(/\/+$/, "");
}

/** Shared links point at the PUBLIC routes: signed-out visitors can read public items, signed-in people are sent on into the app. */
export const postUrl = (postId: string) => `${appBaseUrl()}/post/${postId}`;
export const shortUrl = (shortId: string) => `${appBaseUrl()}/short/${shortId}`;
export const hackathonUrl = (hackathonId: string) => `${appBaseUrl()}/hackradar/${hackathonId}`;
