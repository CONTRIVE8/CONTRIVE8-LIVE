/** HackRadar UI: the Register button, the Share menu, and a guard that the browser never writes scores/counters. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen, fireEvent, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({ record: vi.fn(async (..._args: unknown[]) => true), toast: vi.fn() }));
vi.mock("@/hooks/useHackRadar", () => ({ recordHackathonEvent: (...a: unknown[]) => h.record(...a) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
// Radix menus need real pointer events; swap in plain elements so the item handlers can be exercised directly.
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode; onSelect?: () => void }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode; onSelect?: () => void }) => <>{children}</>,
  DropdownMenuContent: ({ children }: { children: React.ReactNode; onSelect?: () => void }) => <div>{children}</div>,
  DropdownMenuItem: ({ children, onSelect }: { children: React.ReactNode; onSelect?: () => void }) => <button onClick={() => onSelect?.()}>{children}</button>,
}));

import RegisterButton from "./RegisterButton";
import ShareMenu from "./ShareMenu";

afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); });

describe("RegisterButton", () => {
  it("links to the stored registration URL, names the platform, opens safely and records only the click", () => {
    render(<RegisterButton hackathon={{ id: "h1", registration_url: "https://devfolio.co/hack/abc", source_slug: "devfolio" }} />);
    const a = screen.getByTestId("register-link") as HTMLAnchorElement;
    expect(a.getAttribute("href")).toBe("https://devfolio.co/hack/abc");
    expect(a.textContent).toMatch(/Register on Devfolio/);
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toContain("noopener");
    fireEvent.click(a);
    expect(h.record).toHaveBeenCalledWith("h1", "register_click");
  });
  it("falls back to the listing URL when there is no registration URL", () => {
    render(<RegisterButton hackathon={{ id: "h1", registration_url: null, external_url: "https://unstop.com/x", source_slug: "unstop" }} />);
    expect((screen.getByTestId("register-link") as HTMLAnchorElement).getAttribute("href")).toBe("https://unstop.com/x");
  });
  it("shows a disabled 'Registration link unavailable' when there is no usable URL, and never invents one", () => {
    render(<RegisterButton hackathon={{ id: "h1", registration_url: null, external_url: null, source_slug: "devfolio" }} />);
    expect(screen.queryByTestId("register-link")).toBeNull();
    const b = screen.getByText("Registration link unavailable") as HTMLButtonElement;
    expect(b.closest("button")!.disabled).toBe(true);
  });
  it("refuses javascript: and other non-http(s) links", () => {
    render(<RegisterButton hackathon={{ id: "h1", registration_url: "javascript:alert(1)", external_url: "data:text/html,x", source_slug: "x" }} />);
    expect(screen.queryByTestId("register-link")).toBeNull();
    expect(screen.getByText("Registration link unavailable")).toBeTruthy();
  });
});

describe("ShareMenu", () => {
  const hk = { id: "11111111-2222-3333-4444-555555555555", title: "Smart India Hack" };
  it("copy link: writes the canonical /hackradar/<id> URL, toasts 'Link copied!', then records the share", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<ShareMenu hackathon={hk} />);
    expect(h.record).not.toHaveBeenCalled();                 // opening the menu counts for nothing
    fireEvent.click(screen.getByText("Copy link"));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith({ title: "Link copied!" }));
    expect(writeText.mock.calls[0][0]).toMatch(new RegExp(`/hackradar/${hk.id}$`));
    expect(h.record).toHaveBeenCalledWith(hk.id, "share", "copy");
  });
  it("a failed copy does not count as a share", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => { throw new Error("denied"); }) }, configurable: true });
    document.execCommand = vi.fn(() => false);
    render(<ShareMenu hackathon={hk} />);
    fireEvent.click(screen.getByText("Copy link"));
    await waitFor(() => expect(h.toast).toHaveBeenCalled());
    expect(h.record).not.toHaveBeenCalled();
    expect(h.toast.mock.calls[0][0].variant).toBe("destructive");
  });
  it("WhatsApp opens WhatsApp with the canonical link, then records", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    render(<ShareMenu hackathon={hk} />);
    fireEvent.click(screen.getByText("WhatsApp"));
    expect(String(open.mock.calls[0][0])).toContain("whatsapp.com/send");
    expect(decodeURIComponent(String(open.mock.calls[0][0]))).toContain(`/hackradar/${hk.id}`);
    expect(h.record).toHaveBeenCalledWith(hk.id, "share", "whatsapp");
    open.mockRestore();
  });
  it("native share: offered only when supported; cancelling is not a share", async () => {
    const share = vi.fn(async () => { const e = new Error("x"); e.name = "AbortError"; throw e; });
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    render(<ShareMenu hackathon={hk} />);
    fireEvent.click(screen.getByText("Share…"));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(h.record).not.toHaveBeenCalled();
    cleanup();
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
    render(<ShareMenu hackathon={hk} />);
    expect(screen.queryByText("Share…")).toBeNull();
  });
});

describe("the browser never writes scores, counters or events", () => {
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(p) && !/\.test\./.test(p) && !p.includes("integrations") ? [p] : []; });
  const files = walk("src");
  it("no frontend file inserts/updates hackathon_events or sets popularity/counter columns", () => {
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/from\(["']hackathon_events["']\)\s*\.(insert|update|upsert|delete)/);
      expect(src, f).not.toMatch(/from\(["']hackathons["']\)\s*\.update\([^)]*(popularity_score|saves_count|views_count|shares_count|register_clicks_count|lifecycle)/s);
    }
  });
  it("no frontend file uses a service-role key", () => {
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/service_role|SERVICE_ROLE/);
  });
  it("cards and detail both use RegisterButton (one registration implementation)", () => {
    expect(readFileSync("src/pages/dashboard/Hackathons.tsx", "utf8")).toContain("<RegisterButton");
    expect(readFileSync("src/pages/dashboard/HackathonDetail.tsx", "utf8")).toContain("<RegisterButton");
  });
  it("trending sorts by the server's popularity_score", () => {
    expect(readFileSync("src/pages/dashboard/Hackathons.tsx", "utf8")).toMatch(/popularity_score[\s\S]{0,80}popularity_score|b\.popularity_score/);
  });
});
