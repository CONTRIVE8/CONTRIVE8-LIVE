/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";
import { renderHook } from "@/test/renderHook";

vi.mock("livekit-client", () => ({
  RoomEvent: { DataReceived: "dataReceived" },
  Track: { Source: { Camera: "camera", Microphone: "microphone", ScreenShare: "screen_share" } },
  Room: { getLocalDevices: vi.fn(async (kind: string) => (kind === "audioinput" ? [{ deviceId: "mic1", label: "Desk mic" }, { deviceId: "mic2", label: "Headset" }] : kind === "videoinput" ? [{ deviceId: "cam1", label: "Webcam" }] : [{ deviceId: "spk1", label: "Speakers" }])) },
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: any) => <div data-value={value}>{(Array.isArray(children) ? children : [children]).map((c: any, i: number) => (c && c.props && { ...c, key: i, props: { ...c.props, __pick: onValueChange } }) || null)}</div>,
  SelectTrigger: ({ children, ...rest }: any) => <div role="combobox" {...rest}>{children}</div>,
  SelectValue: ({ placeholder }: any) => <span>{placeholder}</span>,
  SelectContent: ({ children, __pick }: any) => <div>{(Array.isArray(children) ? children : [children]).map((c: any, i: number) => ({ ...c, key: i, props: { ...c.props, __pick } }))}</div>,
  SelectItem: ({ value, children, __pick }: any) => <button type="button" onClick={() => __pick?.(value)}>{children}</button>,
}));
import { MeetingHeader, type HeaderProps } from "./MeetingHeader";
import { MeetingSettingsPanel } from "./MeetingSettingsPanel";
import { MeetingSidePanel, type PanelProps } from "./MeetingSidePanel";
import { ReactionLayer } from "./ReactionLayer";
import { useReactions } from "./hooks";
import { encodeReaction } from "@/lib/meetingLayout";

afterEach(() => { cleanup(); vi.useRealTimers(); });

const clock = { phase: "running", remainingMs: 20 * 60_000, elapsedMs: 10 * 60_000, totalMs: 30 * 60_000 } as any;
const head = (o: Partial<HeaderProps> = {}): HeaderProps => ({
  title: "Pitch review", subtitle: "Mon, 2 Nov, 10:00 – 10:30 · 30 min", people: "Mentor Mia, mentee Sara", format: "video", participants: 2, conn: "connected", clock,
  view: "speaker", onView: vi.fn(), onPeople: vi.fn(), onDetails: vi.fn(), sessionLink: "https://app.example/dashboard/session/abc", fullscreen: { supported: true, active: false, toggle: vi.fn() }, ...o,
});

describe("meeting header", () => {
  it("is one slim row with the CONTRIVER brand, the title, the date and times, the length, the type, the clock and the number of people", () => {
    render(<MeetingHeader {...head()} />);
    const header = document.querySelector("header") as HTMLElement; expect(header.className).toMatch(/h-12/);
    expect(screen.getByLabelText("CONTRIVER")).toBeTruthy(); expect(header.textContent).toMatch(/CONTRIVE8/);
    expect(header.textContent).toMatch(/Pitch review/); expect(header.textContent).toMatch(/30 min/); expect(screen.getByLabelText("Video meeting")).toBeTruthy();
    expect(screen.getByRole("timer").textContent).toMatch(/left/); expect(header.textContent).toMatch(/Mentor Mia, mentee Sara/);
    expect(screen.getByRole("button", { name: /2 people in the meeting/ })).toBeTruthy();
  });
  it("an audio session says Audio", () => { render(<MeetingHeader {...head({ format: "audio" })} />); expect(screen.getByLabelText("Audio meeting")).toBeTruthy(); });
  it("shows the connection status and follows reconnecting", () => {
    render(<MeetingHeader {...head({ conn: "reconnecting" })} />); expect(screen.getByRole("status").textContent).toMatch(/Reconnecting|Connection/i);
  });
  it("the people count opens the people list", () => { const h = head(); render(<MeetingHeader {...h} />); fireEvent.click(screen.getByRole("button", { name: /in the meeting/ })); expect(h.onPeople).toHaveBeenCalled(); });
  it("the options menu: information, layout, full screen, copy link; Escape closes it", () => {
    const h = head(); render(<MeetingHeader {...h} />);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Meeting options" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Meeting information" })); expect(h.onDetails).toHaveBeenCalled(); expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Meeting options" })); fireEvent.click(screen.getByRole("menuitem", { name: "Switch to grid view" })); expect(h.onView).toHaveBeenCalledWith("grid");
    fireEvent.click(screen.getByRole("button", { name: "Meeting options" })); fireEvent.click(screen.getByRole("menuitem", { name: "Enter full screen" })); expect(h.fullscreen.toggle).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Meeting options" })); fireEvent.keyDown(document, { key: "Escape" }); expect(screen.queryByRole("menu")).toBeNull();
  });
  it("copy session link really copies the session's own link", async () => {
    const write = vi.fn(async () => {}); Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    render(<MeetingHeader {...head()} />); fireEvent.click(screen.getByRole("button", { name: "Meeting options" }));
    await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Copy session link" })); });
    expect(write).toHaveBeenCalledWith("https://app.example/dashboard/session/abc"); expect(document.body.textContent).toMatch(/Link copied/);
  });
  it("if copying is refused it says so instead of pretending", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => { throw new Error("no"); }) }, configurable: true });
    render(<MeetingHeader {...head()} />); fireEvent.click(screen.getByRole("button", { name: "Meeting options" }));
    await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Copy session link" })); });
    expect(document.body.textContent).toMatch(/Couldn't copy the link/);
  });
});

const fakeRoom = () => {
  const handlers: Record<string, any[]> = {};
  const room: any = { on: vi.fn((e: string, cb: any) => { (handlers[e] ||= []).push(cb); }), off: vi.fn((e: string, cb: any) => { handlers[e] = (handlers[e] ?? []).filter((x) => x !== cb); }),
    localParticipant: { publishData: vi.fn(async () => {}), getTrackPublication: () => undefined, isCameraEnabled: false },
    switchActiveDevice: vi.fn(async () => true), getActiveDevice: vi.fn((k: string) => (k === "audioinput" ? "mic1" : k === "videoinput" ? "cam1" : undefined)) };
  return { room, handlers };
};

describe("reactions over the existing connection", () => {
  const names = (id: string) => (id === "sara" ? "Sara" : "Someone");
  it("sending publishes a small message on the 'reaction' topic and shows it to you at once", async () => {
    const { room } = fakeRoom(); const { result } = renderHook(() => useReactions(room, names));
    await act(async () => { await result.current.send("🎉"); });
    expect(room.localParticipant.publishData).toHaveBeenCalledTimes(1);
    const [data, opts] = room.localParticipant.publishData.mock.calls[0]; expect(opts).toEqual({ reliable: true, topic: "reaction" }); expect(new TextDecoder().decode(data)).toBe('{"r":"🎉"}');
    expect(result.current.items.map((i) => `${i.emoji}|${i.who}|${i.mine}`)).toEqual(["🎉|You|true"]);
  });
  it("is limited to one reaction per 0.8 seconds so a held button cannot flood the room", async () => {
    vi.useFakeTimers(); const { room } = fakeRoom(); const { result } = renderHook(() => useReactions(room, names));
    await act(async () => { await result.current.send("👍"); await result.current.send("👍"); await result.current.send("👏"); });
    expect(room.localParticipant.publishData).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(900); await result.current.send("👏"); }); expect(room.localParticipant.publishData).toHaveBeenCalledTimes(2);
  });
  it("shows reactions from other people, by name, and they disappear after a few seconds", async () => {
    const { room, handlers } = fakeRoom(); const { result } = renderHook(() => useReactions(room, names));
    await waitFor(() => { if (!handlers.dataReceived?.length) throw new Error("not subscribed"); });
    vi.useFakeTimers();
    act(() => { handlers.dataReceived[0](encodeReaction("❤️"), { identity: "sara", isLocal: false }, 0, "reaction"); });
    expect(result.current.items.map((i) => `${i.emoji}|${i.who}|${i.mine}`)).toEqual(["❤️|Sara|false"]);
    act(() => { vi.advanceTimersByTime(3600); }); expect(result.current.items).toEqual([]);
  });
  it("ignores other topics, unknown emoji, malformed data, our own echo, and a person sending too fast", async () => {
    const { room, handlers } = fakeRoom(); const { result } = renderHook(() => useReactions(room, names));
    await waitFor(() => { if (!handlers.dataReceived?.length) throw new Error("not subscribed"); });
    const on = handlers.dataReceived[0]; const from = { identity: "sara", isLocal: false };
    act(() => { on(encodeReaction("👍"), from, 0, "chat"); on(new TextEncoder().encode('{"r":"💩"}'), from, 0, "reaction"); on(new TextEncoder().encode("garbage"), from, 0, "reaction"); on(encodeReaction("👍"), { identity: "me", isLocal: true }, 0, "reaction"); on(encodeReaction("👍"), undefined, 0, "reaction"); });
    expect(result.current.items).toEqual([]);
    act(() => { on(encodeReaction("👍"), from, 0, "reaction"); on(encodeReaction("👍"), from, 0, "reaction"); });
    expect(result.current.items.length).toBe(1);
  });
  it("stops listening when the room goes away", async () => {
    const { room, handlers } = fakeRoom(); const view = renderHook(() => useReactions(room, names));
    await waitFor(() => { if (!handlers.dataReceived?.length) throw new Error("not subscribed"); });
    view.unmount(); expect(room.off).toHaveBeenCalled();
  });
  it("without a room nothing is sent", async () => { const { result } = renderHook(() => useReactions(null, names)); let ok = true; await act(async () => { ok = await result.current.send("👍"); }); expect(ok).toBe(false); });
  it("the layer shows emoji with who sent them", () => {
    render(<ReactionLayer items={[{ key: 1, emoji: "🎉", who: "Sara", mine: false }, { key: 2, emoji: "👍", who: "You", mine: true }]} />);
    expect(document.body.textContent).toMatch(/Sara/); expect(document.body.textContent).toMatch(/You/); expect(screen.getByLabelText("Reaction feed")).toBeTruthy();
  });
});

describe("settings panel", () => {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] } as any;
  let gum: any; let denied = false;
  beforeEach(() => {
    vi.clearAllMocks(); denied = false; gum = vi.fn(async () => { if (denied) throw new Error("denied"); return stream; });
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: gum, addEventListener: vi.fn(), removeEventListener: vi.fn() }, configurable: true });
    (window as any).AudioContext = class { createAnalyser() { return { fftSize: 0, getByteTimeDomainData: (b: Uint8Array) => b.fill(128 + 64) }; } createMediaStreamSource() { return { connect() {} }; } close() { return Promise.resolve(); } };
    vi.stubGlobal("requestAnimationFrame", (cb: any) => setTimeout(() => cb(0), 5) as any); vi.stubGlobal("cancelAnimationFrame", (id: any) => clearTimeout(id));
    HTMLMediaElement.prototype.play = vi.fn(async () => {}) as any;
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  const panel = (o: any = {}) => { const p = { room: fakeRoom().room, audioOnly: false, display: { mirror: true, hideSelf: false }, onDisplay: vi.fn(), ...o }; render(<MeetingSettingsPanel {...p} />); return p; };

  it("lists the real microphones, speakers and cameras and switches the real device", async () => {
    const p = panel(); await waitFor(() => screen.getByText("Desk mic"));
    expect(screen.getByText("Headset")).toBeTruthy(); expect(screen.getByText("Webcam")).toBeTruthy(); expect(screen.getByText("Speakers")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText("Headset")); });
    expect(p.room.switchActiveDevice).toHaveBeenCalledWith("audioinput", "mic2");
  });
  it("says so when a device can't be switched", async () => {
    const room = fakeRoom().room; room.switchActiveDevice = vi.fn(async () => false); panel({ room }); await waitFor(() => screen.getByText("Headset"));
    await act(async () => { fireEvent.click(screen.getByText("Headset")); }); expect(screen.getByRole("alert").textContent).toMatch(/could not be used/);
  });
  it("an audio-only session has no camera controls", async () => {
    panel({ audioOnly: true }); await waitFor(() => screen.getByText("Desk mic"));
    expect(screen.queryByText("Webcam")).toBeNull(); expect(screen.queryByRole("button", { name: /Preview camera/ })).toBeNull(); expect(screen.queryByText(/Mirror my video/)).toBeNull();
  });
  it("the microphone test shows a live level from the chosen microphone, and closes the stream when stopped", async () => {
    panel(); await waitFor(() => screen.getByText("Desk mic"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Test microphone" })); });
    expect(gum).toHaveBeenCalledWith({ audio: { deviceId: { exact: "mic1" } } });
    await waitFor(() => { if (Number(screen.getByRole("meter", { name: "Microphone level" }).getAttribute("aria-valuenow")) <= 0) throw new Error("no level yet"); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stop test" })); }); expect(stop).toHaveBeenCalled();
    expect(screen.getByRole("meter", { name: "Microphone level" }).getAttribute("aria-valuenow")).toBe("0");
  });
  it("a refused microphone is explained, not silent", async () => {
    denied = true; panel(); await waitFor(() => screen.getByText("Desk mic"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Test microphone" })); });
    await waitFor(() => screen.getByRole("alert")); expect(screen.getByRole("alert").textContent).toMatch(/Couldn't open the microphone/);
  });
  it("the camera preview opens a temporary stream, shows it, and closes it when stopped", async () => {
    panel(); await waitFor(() => screen.getByText("Webcam"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Preview camera" })); });
    await waitFor(() => screen.getByLabelText("Your camera preview"));
    expect(gum).toHaveBeenCalledWith({ video: { deviceId: { exact: "cam1" } } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stop preview" })); }); expect(stop).toHaveBeenCalled(); expect(document.querySelector("video")).toBeNull();
  });
  it("a refused camera is explained", async () => {
    denied = true; panel(); await waitFor(() => screen.getByText("Webcam"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Preview camera" })); }); await waitFor(() => screen.getByRole("alert")); expect(screen.getByRole("alert").textContent).toMatch(/Couldn't open the camera/);
  });
  it("mirror and hide-self-view are display options for this person only", async () => {
    const p = panel(); await waitFor(() => screen.getByText("Desk mic"));
    fireEvent.click(screen.getByLabelText("Mirror my video (only for me)")); expect(p.onDisplay).toHaveBeenCalledWith({ mirror: false });
    fireEvent.click(screen.getByLabelText("Hide my self view (others still see me)")); expect(p.onDisplay).toHaveBeenCalledWith({ hideSelf: true });
  });
  it("closing the panel while a test runs releases the microphone", async () => {
    panel(); await waitFor(() => screen.getByText("Desk mic")); await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Test microphone" })); });
    await waitFor(() => { if (!gum.mock.calls.length) throw new Error("not started"); }); cleanup(); expect(stop).toHaveBeenCalled();
  });
});

describe("side panel: settings tab and connection state", () => {
  const base = (o: Partial<PanelProps> = {}): PanelProps => ({
    tab: "people", onTab: vi.fn(), onClose: vi.fn(), unread: 0,
    people: [{ id: "m", name: "Mia", isLocal: true, micOn: true, camOn: true, role: "host", quality: "excellent" }, { id: "s", name: "Sara", isLocal: false, micOn: false, camOn: false, role: "participant", quality: "lost" }],
    isHost: true, waiting: [], onAdmit: vi.fn(), onDecline: vi.fn(), onMute: vi.fn(), onRemove: vi.fn(), onInvite: vi.fn(), canShareSetting: false, participantsCanShare: false, onToggleShare: vi.fn(),
    chat: { rows: [], loading: false, error: false, onRetry: vi.fn(), onSend: vi.fn(async () => undefined) },
    details: { title: "T", agenda: null, startsAt: "2026-11-02T10:00:00Z", endsAt: "2026-11-02T10:30:00Z", minutes: 30, format: "video", status: "live", timezone: "UTC", mentorName: "Mia", others: [], startedAt: null, endedAt: null },
    settings: { room: fakeRoom().room, audioOnly: false, display: { mirror: true, hideSelf: false }, onDisplay: vi.fn() }, ...o,
  });
  it("People shows role, mic, camera, host badge and each person's connection state", () => {
    render(<MeetingSidePanel {...base()} />);
    expect(screen.getByLabelText("Connection excellent")).toBeTruthy(); expect(screen.getByLabelText("Connection lost")).toBeTruthy(); expect(document.body.textContent).toMatch(/Host/);
  });
  it("has a Settings tab that shows the device settings", async () => {
    const p = base(); render(<MeetingSidePanel {...p} />); fireEvent.click(screen.getByRole("tab", { name: /Settings/ })); expect(p.onTab).toHaveBeenCalledWith("settings"); cleanup();
    render(<MeetingSidePanel {...base({ tab: "settings" })} />); expect(screen.getByTestId("meeting-settings")).toBeTruthy();
  });
  it("on a phone the panel covers the whole area (a sheet); from md up it is a 360px column beside the video", () => {
    render(<MeetingSidePanel {...base()} />); const cls = screen.getByLabelText("Meeting panel").className;
    expect(cls).toMatch(/absolute inset-x-0 bottom-0 top-0/); expect(cls).toMatch(/md:static/); expect(cls).toMatch(/md:w-\[360px\]/); expect(cls).toMatch(/z-40/);
  });
});
