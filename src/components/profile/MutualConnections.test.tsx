/** The header indicator and the full-list dialog, driven like a user would, against a fake database. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { useState } from "react";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase> }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));

import { MutualConnectionsIndicator } from "./MutualConnectionsIndicator";
import { MutualConnectionsDialog } from "./MutualConnectionsDialog";

const P = (id: string, name: string | null, username: string | null = id, headline: string | null = `Headline of ${id}`) => ({ id, full_name: name, username, avatar_url: null, headline });
const rows = (people: ReturnType<typeof P>[], total: number) => people.map((p) => ({ ...p, total_count: total }));
const Where = () => { const l = useLocation(); return <p data-testid="where">{l.pathname}</p>; };
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const calls = () => vi.mocked(h.fake.supabase.rpc).mock.calls.filter((c) => c[0] === "list_mutual_connections").map((c) => c[1] as Row);

beforeEach(() => { vi.clearAllMocks(); h.fake = createFakeSupabase({}); });
afterEach(cleanup);

describe("MutualConnectionsIndicator (under the Connections count)", () => {
  const show = (props: Partial<{ enabled: boolean; onOpen: () => void }> = {}) => {
    const onOpen = props.onOpen ?? vi.fn();
    const r = render(<QueryClientProvider client={client()}><MemoryRouter><MutualConnectionsIndicator profileId="them" enabled={props.enabled ?? true} onOpen={onOpen} /></MemoryRouter></QueryClientProvider>);
    return { ...r, onOpen };
  };
  const three = [P("a", "Ana Lee", "ana"), P("b", "Ben Roy", "ben"), P("c", "Cy Day", "cy")];

  it("shows 'Ana, Ben and 26 other mutual connections' for 28", async () => {
    h.fake.rpcs.list_mutual_connections = () => rows(three, 28);
    show();
    expect(await screen.findByText("Ana Lee, Ben Roy and 26 other mutual connections")).toBeTruthy();
  });
  it("shows the right sentence for 1, 2 and 3", async () => {
    h.fake.rpcs.list_mutual_connections = () => rows(three.slice(0, 1), 1);
    const a = show();
    expect(await screen.findByText("Ana Lee is a mutual connection")).toBeTruthy(); a.unmount();
    h.fake.rpcs.list_mutual_connections = () => rows(three.slice(0, 2), 2); cleanup();
    show(); expect(await screen.findByText("Ana Lee and Ben Roy are mutual connections")).toBeTruthy(); cleanup();
    h.fake.rpcs.list_mutual_connections = () => rows(three, 3);
    show(); expect(await screen.findByText("Ana Lee, Ben Roy and 1 other mutual connection")).toBeTruthy();
  });
  it("shows at most three small avatars (decorative, so screen readers hear the sentence once)", async () => {
    h.fake.rpcs.list_mutual_connections = () => rows(three, 28);
    show();
    const btn = await screen.findByRole("button", { name: /mutual connections/ });
    expect(btn.querySelectorAll('span[class*="h-7"]').length).toBe(3); // 3 people in the preview, however many mutual connections there are
    expect(btn.querySelector('[aria-hidden="true"]')).toBeTruthy();
  });
  it("is ONE accessible button whose name is the visible sentence, and it announces that it opens a dialog", async () => {
    h.fake.rpcs.list_mutual_connections = () => rows(three, 28);
    show();
    const btn = await screen.findByRole("button", { name: "Ana Lee, Ben Roy and 26 other mutual connections" });
    expect(btn.getAttribute("aria-haspopup")).toBe("dialog");
    expect(btn.getAttribute("aria-label")).toBeNull();
  });
  it("clicking it asks the page to open the full list", async () => {
    h.fake.rpcs.list_mutual_connections = () => rows(three, 28);
    const { onOpen } = show();
    fireEvent.click(await screen.findByRole("button", { name: /mutual connections/ }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
  it("renders NOTHING when there are no mutual connections (no misleading empty section)", async () => {
    h.fake.rpcs.list_mutual_connections = () => [];
    const { container } = show();
    await waitFor(() => expect(calls().length).toBe(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(container.textContent).toBe("");
    expect(container.querySelector("button")).toBeNull(); // not even an invisible, empty button
  });
  it("renders nothing while loading, and nothing on an error", async () => {
    h.fake.rpcs.list_mutual_connections = () => { throw new Error("boom"); };
    const { container } = show();
    expect(container.querySelector("button")).toBeNull();
    await new Promise((r) => setTimeout(r, 40));
    expect(container.textContent).toBe("");
    expect(container.querySelector("button")).toBeNull();
  });
  it("asks nothing (and shows nothing) when it is disabled, e.g. a private profile", async () => {
    h.fake.rpcs.list_mutual_connections = () => rows(three, 3);
    const { container } = show({ enabled: false });
    await new Promise((r) => setTimeout(r, 30));
    expect(calls()).toEqual([]);
    expect(container.textContent).toBe("");
    expect(container.querySelector("button")).toBeNull();
  });
  it("asks for just a preview (3 people), once", async () => {
    h.fake.rpcs.list_mutual_connections = () => rows(three, 28);
    show(); await screen.findByRole("button", { name: /mutual connections/ });
    expect(calls()).toEqual([{ _other: "them", _limit: 3, _offset: 0 }]);
  });
  it("long names wrap instead of widening the page, and it is a comfortable tap target", async () => {
    h.fake.rpcs.list_mutual_connections = () => rows([P("a", "N".repeat(120))], 1);
    show();
    const btn = await screen.findByRole("button", { name: /mutual connection/ });
    expect(btn.className).toContain("min-h-11");
    expect(btn.className).toContain("focus-visible:ring-2");
    expect(within(btn).getByText(/N{120}/).className).toContain("[overflow-wrap:anywhere]");
    expect(within(btn).getByText(/N{120}/).className).toContain("line-clamp-2"); // never a tall wall of text in the header
    expect(btn.getAttribute("title")).toMatch(/N{120}/); // the full sentence stays available as a tooltip
  });
});

describe("MutualConnectionsDialog (the complete list)", () => {
  const many = (from: number, n: number) => Array.from({ length: n }, (_, i) => P(`p${from + i}`, `Person ${from + i}`, `person${from + i}`, `Role ${from + i}`));
  const server = (total: number) => (a?: Row) => { const off = Number(a?._offset), lim = Number(a?._limit); return rows(many(off, Math.max(Math.min(lim, total - off), 0)), total); };
  const Host = ({ startOpen = true }: { startOpen?: boolean }) => { const [open, setOpen] = useState(startOpen); return <><MutualConnectionsDialog open={open} onOpenChange={setOpen} profileId="them" name="Priya" /><button onClick={() => setOpen(true)}>reopen</button><Where /></>; };
  const mountDialog = (startOpen = true) => render(<QueryClientProvider client={client()}><MemoryRouter initialEntries={["/dashboard/profile/@priya"]}><Routes><Route path="*" element={<Host startOpen={startOpen} />} /></Routes></MemoryRouter></QueryClientProvider>);
  const dlg = () => within(screen.getByRole("dialog"));

  it("shows each person with photo/initials, full name, @username and headline", async () => {
    h.fake.rpcs.list_mutual_connections = () => rows([P("a", "Ana Lee", "ana", "Designer at Acme"), P("b", "Ben Roy", "ben", null)], 2);
    mountDialog();
    expect(await dlg().findByText("Ana Lee")).toBeTruthy();
    expect(dlg().getByText("@ana")).toBeTruthy();
    expect(dlg().getByText("Designer at Acme")).toBeTruthy();
    expect(dlg().getByText("AL")).toBeTruthy(); // initials when there is no photo
    expect(dlg().getByText("@ben")).toBeTruthy();
    expect(dlg().queryByText("null")).toBeNull();
  });
  it("says how many in the heading text", async () => {
    h.fake.rpcs.list_mutual_connections = server(2);
    mountDialog();
    expect(await screen.findByText("2 people you and Priya are both connected to")).toBeTruthy();
  });
  it("uses the singular for one person", async () => {
    h.fake.rpcs.list_mutual_connections = server(1);
    mountDialog();
    expect(await screen.findByText("1 person you and Priya are both connected to")).toBeTruthy();
  });
  it("each person links to their REAL profile: /dashboard/profile/@username", async () => {
    h.fake.rpcs.list_mutual_connections = () => rows([P("a", "Ana Lee", "ana"), P("b", "Ben Roy", null)], 2);
    mountDialog();
    const a = await dlg().findByRole("link", { name: /Ana Lee/ });
    expect(a.getAttribute("href")).toBe("/dashboard/profile/@ana");
    expect(dlg().getByRole("link", { name: /Ben Roy/ }).getAttribute("href")).toBe("/dashboard/user/b"); // no username yet: the id address redirects to the canonical one
  });
  it("choosing a person goes to their profile AND closes the dialog", async () => {
    h.fake.rpcs.list_mutual_connections = () => rows([P("a", "Ana Lee", "ana")], 1);
    mountDialog();
    fireEvent.click(await dlg().findByRole("link", { name: /Ana Lee/ }));
    expect(screen.getByTestId("where").textContent).toBe("/dashboard/profile/@ana");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("shows a loading state first", () => {
    h.fake.rpcs.list_mutual_connections = () => new Promise(() => undefined) as never;
    mountDialog();
    expect(screen.getByText("Loading…")).toBeTruthy();
    expect(dlg().getByLabelText("Loading mutual connections")).toBeTruthy();
  });
  it("loads more a page at a time, with a 'Show more (N more)' button, and the whole list ends up there", async () => {
    h.fake.rpcs.list_mutual_connections = server(45);
    mountDialog();
    await dlg().findByText("Person 0");
    expect(dlg().getAllByRole("listitem")).toHaveLength(30);
    fireEvent.click(dlg().getByRole("button", { name: "Show more (15 more)" }));
    await dlg().findByText("Person 44");
    expect(dlg().getAllByRole("listitem")).toHaveLength(45);
    expect(dlg().queryByRole("button", { name: /Show more/ })).toBeNull();
    expect(calls().map((c) => c._offset)).toEqual([0, 30]);
  });
  it("a short list has no 'Show more'", async () => {
    h.fake.rpcs.list_mutual_connections = server(3);
    mountDialog();
    await dlg().findByText("Person 0");
    expect(dlg().queryByRole("button", { name: /Show more/ })).toBeNull();
  });
  it("an error says so, with a working 'Try again'", async () => {
    let fail = true;
    h.fake.rpcs.list_mutual_connections = (a?: Row) => { if (fail) throw new Error("boom"); return server(2)(a); };
    mountDialog();
    const alert = await dlg().findByRole("alert");
    expect(alert.textContent).toContain("Something went wrong");
    fail = false;
    fireEvent.click(dlg().getByRole("button", { name: "Try again" }));
    expect(await dlg().findByText("Person 0")).toBeTruthy();
    expect(dlg().queryByRole("alert")).toBeNull();
  });
  it("if the list turns out to be empty (a connection was just removed) it says so plainly", async () => {
    h.fake.rpcs.list_mutual_connections = () => [];
    mountDialog();
    expect(await screen.findByText("You and Priya have no mutual connections right now.")).toBeTruthy();
    expect(dlg().getByText(/No mutual connections/)).toBeTruthy();
  });
  it("is only fetched while open, and is re-checked every time it is opened (never shows a stale list)", async () => {
    let total = 2;
    h.fake.rpcs.list_mutual_connections = (a?: Row) => server(total)(a);
    mountDialog(false);
    await new Promise((r) => setTimeout(r, 30));
    expect(calls()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "reopen" }));
    expect(await screen.findByText("2 people you and Priya are both connected to")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Escape" });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    total = 3;
    fireEvent.click(screen.getByRole("button", { name: "reopen" }));
    expect(await screen.findByText("3 people you and Priya are both connected to")).toBeTruthy();
  });
  it("rows are comfortable tap targets and every name is truncated rather than overflowing", async () => {
    h.fake.rpcs.list_mutual_connections = () => rows([P("a", "N".repeat(150), "u".repeat(30), "H".repeat(150))], 1);
    mountDialog();
    const link = await dlg().findByRole("link");
    expect(link.className).toContain("min-h-14");
    expect(within(link).getByText("N".repeat(150)).className).toContain("truncate");
    expect(within(link).getByText("H".repeat(150)).className).toContain("truncate");
  });
});
