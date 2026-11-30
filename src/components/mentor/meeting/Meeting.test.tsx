/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { cleanup, fireEvent, render, screen, within } from "@/test/dom";
import { MeetingSidePanel, type PanelProps } from "./MeetingSidePanel";
import { MeetingControls, type ControlsProps } from "./MeetingControls";
import { MeetingHeader } from "./MeetingHeader";
import { MeetingStage } from "./MeetingStage";
import { useSessionClock } from "./hooks";

afterEach(() => { cleanup(); vi.useRealTimers(); });

const panelBase = (o: Partial<PanelProps> = {}): PanelProps => ({
  tab: "people", onTab: vi.fn(), onClose: vi.fn(), unread: 0,
  people: [{ id: "m", name: "Mia Mentor", isLocal: true, micOn: true, camOn: true, role: "host" }, { id: "s", name: "Sara", isLocal: false, micOn: false, camOn: false, role: "participant" }],
  isHost: true, waiting: [], onAdmit: vi.fn(), onDecline: vi.fn(), onMute: vi.fn(), onRemove: vi.fn(), onInvite: vi.fn(),
  canShareSetting: true, participantsCanShare: false, onToggleShare: vi.fn(),
  chat: { rows: [], loading: false, error: false, onRetry: vi.fn(), onSend: vi.fn(async () => undefined) },
  details: { title: "Pitch review", agenda: "Please look at my deck", startsAt: "2026-11-02T10:00:00Z", endsAt: "2026-11-02T10:45:00Z", minutes: 45, format: "video", status: "live", timezone: "UTC", mentorName: "Mia Mentor", others: ["Sara"], startedAt: null, endedAt: null },
  ...o,
});

describe("side panel", () => {
  it("People: the host sees mute / remove for others but never for themselves; a student sees neither", () => {
    render(<MeetingSidePanel {...panelBase()} />);
    expect(screen.getByRole("button", { name: "Mute Sara" })).toBeTruthy(); expect(screen.getByRole("button", { name: "Remove Sara" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mute Mia Mentor" })).toBeNull();
    expect(document.body.textContent).toMatch(/Host/); expect(document.body.textContent).toMatch(/In the meeting \(2\)/);
    cleanup(); render(<MeetingSidePanel {...panelBase({ isHost: false })} />);
    expect(screen.queryByRole("button", { name: "Mute Sara" })).toBeNull(); expect(screen.queryByRole("button", { name: "Remove Sara" })).toBeNull();
  });
  it("People: waiting students can be admitted or declined, by the host only", () => {
    const p = panelBase({ waiting: [{ id: "w", name: "Wes" }] }); render(<MeetingSidePanel {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "Admit" })); expect(p.onAdmit).toHaveBeenCalledWith("w");
    fireEvent.click(screen.getByRole("button", { name: "Decline" })); expect(p.onDecline).toHaveBeenCalledWith("w");
    cleanup(); render(<MeetingSidePanel {...panelBase({ waiting: [{ id: "w", name: "Wes" }], isHost: false })} />); expect(screen.queryByRole("button", { name: "Admit" })).toBeNull();
  });
  it("tabs switch between People, Chat and Details", () => {
    const p = panelBase(); render(<MeetingSidePanel {...p} />);
    fireEvent.click(screen.getByRole("tab", { name: /Chat/ })); expect(p.onTab).toHaveBeenCalledWith("chat");
    fireEvent.click(screen.getByRole("tab", { name: /Details/ })); expect(p.onTab).toHaveBeenCalledWith("details");
    fireEvent.click(screen.getByRole("button", { name: "Close panel" })); expect(p.onClose).toHaveBeenCalled();
  });
  it("Chat: loading, empty, error with retry, messages with names", () => {
    const base = panelBase({ tab: "chat" });
    render(<MeetingSidePanel {...base} chat={{ ...base.chat, loading: true }} />); expect(document.body.textContent).toMatch(/Loading messages/); cleanup();
    render(<MeetingSidePanel {...base} />); expect(document.body.textContent).toMatch(/No messages yet/); cleanup();
    render(<MeetingSidePanel {...base} chat={{ ...base.chat, error: true }} />); fireEvent.click(screen.getByRole("button", { name: "Retry" })); expect(base.chat.onRetry).toHaveBeenCalled(); cleanup();
    render(<MeetingSidePanel {...base} chat={{ ...base.chat, rows: [{ id: "1", mine: false, who: "Sara", body: "Hello!", at: "2026-11-02T10:01:00Z" }, { id: "2", mine: true, who: "Mia", body: "Welcome", at: "2026-11-02T10:02:00Z" }] }} />);
    expect(document.body.textContent).toMatch(/Sara/); expect(document.body.textContent).toMatch(/Hello!/); expect(document.body.textContent).toMatch(/You/);
  });
  it("Chat: sends a trimmed message, clears the box, and shows a failure instead of losing the text", async () => {
    const base = panelBase({ tab: "chat" }); let calls = 0; const send = vi.fn(async () => { if (calls++ === 1) throw new Error("Not allowed"); });
    render(<MeetingSidePanel {...base} chat={{ ...base.chat, onSend: send }} />);
    const box = screen.getByLabelText("Chat message") as HTMLInputElement; const sendBtn = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(true);
    fireEvent.change(box, { target: { value: "  hi there  " } });
    await act(async () => { fireEvent.click(sendBtn); });
    expect(send).toHaveBeenCalledWith("hi there"); expect(box.value).toBe("");
    fireEvent.change(box, { target: { value: "second" } });
    await act(async () => { fireEvent.click(sendBtn); });
    expect(screen.getByRole("alert").textContent).toMatch(/Not allowed/); expect(box.value).toBe("second");
  });
  it("Details: topic, mentor, agreed length and the scheduled end", () => {
    render(<MeetingSidePanel {...panelBase({ tab: "details" })} />);
    const t = document.body.textContent ?? ""; expect(t).toMatch(/Pitch review/); expect(t).toMatch(/Mia Mentor/); expect(t).toMatch(/45 minutes/); expect(t).toMatch(/Please look at my deck/);
  });
  it("shows an unread count on the Chat tab while another tab is open", () => {
    render(<MeetingSidePanel {...panelBase({ unread: 3 })} />); expect(screen.getByLabelText("3 unread")).toBeTruthy();
  });
});

const ctl = (o: Partial<ControlsProps> = {}): ControlsProps => ({
  micOn: true, camOn: true, sharing: false, audioOnly: false, canShare: true, onMic: vi.fn(), onCam: vi.fn(), onShare: vi.fn(), room: null, onInvite: vi.fn(), onLeave: vi.fn(), onEnd: undefined,
  panel: null, onPanel: vi.fn(), unread: 0, fullscreen: { supported: true, active: false, toggle: vi.fn() }, ...o,
});
describe("control bar", () => {
  it("microphone and camera buttons reflect the real state and call their handlers", () => {
    const c = ctl({ micOn: false, camOn: true }); render(<MeetingControls {...c} />);
    fireEvent.click(screen.getByRole("button", { name: "Unmute microphone" })); expect(c.onMic).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Turn camera off" })); expect(c.onCam).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Unmute microphone" }).getAttribute("aria-pressed")).toBe("false");
  });
  it("Leave and End for everyone are different buttons, and End only exists for a host", () => {
    const c = ctl(); render(<MeetingControls {...c} />);
    fireEvent.click(screen.getByRole("button", { name: "Leave meeting" })); expect(c.onLeave).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "End for everyone" })).toBeNull(); cleanup();
    const h = ctl({ onEnd: vi.fn() }); render(<MeetingControls {...h} />);
    fireEvent.click(screen.getByRole("button", { name: "End for everyone" })); expect(h.onEnd).toHaveBeenCalled(); expect(h.onLeave).not.toHaveBeenCalled();
  });
  it("screen share needs permission to share and is hidden in an audio-only session", () => {
    render(<MeetingControls {...ctl({ canShare: false })} />); expect(screen.queryByRole("button", { name: /share screen/i })).toBeNull(); cleanup();
    render(<MeetingControls {...ctl({ audioOnly: true })} />); expect(screen.queryByRole("button", { name: /share screen/i })).toBeNull(); expect(screen.queryByRole("button", { name: /camera/i })).toBeNull(); cleanup();
    const c = ctl(); render(<MeetingControls {...c} />); fireEvent.click(screen.getByRole("button", { name: "Share screen" })); expect(c.onShare).toHaveBeenCalled();
  });
  it("shows Stop sharing while sharing", () => { render(<MeetingControls {...ctl({ sharing: true })} />); expect(screen.getByRole("button", { name: "Stop sharing screen" }).getAttribute("aria-pressed")).toBe("true"); });
  it("full screen lives in More options: only offered where the browser supports it, and follows the real state", () => {
    render(<MeetingControls {...ctl({ fullscreen: { supported: false, active: false, toggle: vi.fn() } })} />);
    fireEvent.click(screen.getByRole("button", { name: "More options" })); expect(screen.queryByRole("menuitem", { name: /full screen/i })).toBeNull(); cleanup();
    const f = { supported: true, active: true, toggle: vi.fn() }; render(<MeetingControls {...ctl({ fullscreen: f })} />);
    fireEvent.click(screen.getByRole("button", { name: "More options" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Exit full screen" })); expect(f.toggle).toHaveBeenCalled();
    expect(screen.queryByRole("menu", { name: "More options" })).toBeNull();   // the menu closes after a choice
  });
  it("panel buttons toggle People, Chat and Details", () => {
    const c = ctl(); render(<MeetingControls {...c} />);
    fireEvent.click(screen.getByRole("button", { name: "People" })); fireEvent.click(screen.getByRole("button", { name: "Chat" })); fireEvent.click(screen.getByRole("button", { name: "Meeting details" }));
    expect((c.onPanel as any).mock.calls.map((x: any[]) => x[0])).toEqual(["people", "chat", "details"]);
  });
  it("Device settings opens the Settings panel (not a pop-up)", () => {
    const c = ctl(); render(<MeetingControls {...c} />); fireEvent.click(screen.getByRole("button", { name: "Device settings" })); expect(c.onPanel).toHaveBeenCalledWith("settings");
  });
  it("Add member (invite) is a real button", () => { const c = ctl(); render(<MeetingControls {...c} />); fireEvent.click(screen.getByRole("button", { name: "Add member" })); expect(c.onInvite).toHaveBeenCalled(); });
  it("every toolbar button has a name and tooltip, and the Leave button is red", () => {
    render(<MeetingControls {...ctl({ onReact: vi.fn(), onView: vi.fn(), onEnd: vi.fn() })} />);
    const bar = screen.getByRole("toolbar", { name: "Meeting controls" });
    for (const b of Array.from(bar.querySelectorAll("button"))) { expect(b.getAttribute("aria-label"), b.outerHTML).toBeTruthy(); expect(b.getAttribute("title"), b.outerHTML).toBeTruthy(); }
    expect(screen.getByRole("button", { name: "Leave meeting" }).className).toMatch(/bg-destructive/);
  });
  it("the toolbar floats at the bottom centre over the video", () => {
    render(<MeetingControls {...ctl()} />); const wrap = screen.getByRole("toolbar", { name: "Meeting controls" }).parentElement!;
    expect(wrap.className).toMatch(/absolute/); expect(wrap.className).toMatch(/bottom-0/); expect(wrap.className).toMatch(/justify-center/);
  });
  it("Reactions opens a tray of emoji and sends the one chosen, then closes", () => {
    const c = ctl({ onReact: vi.fn() }); render(<MeetingControls {...c} />);
    expect(screen.queryByRole("menu", { name: "Send a reaction" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reactions" })); expect(screen.getAllByRole("menuitem").length).toBe(6);
    fireEvent.click(screen.getByRole("menuitem", { name: "Send 🎉 reaction" })); expect(c.onReact).toHaveBeenCalledWith("🎉");
    expect(screen.queryByRole("menu", { name: "Send a reaction" })).toBeNull();
  });
  it("Escape closes an open menu", () => {
    render(<MeetingControls {...ctl({ onReact: vi.fn() })} />); fireEvent.click(screen.getByRole("button", { name: "Reactions" }));
    fireEvent.keyDown(document, { key: "Escape" }); expect(screen.queryByRole("menu", { name: "Send a reaction" })).toBeNull();
  });
  it("More options switches between speaker and grid view", () => {
    const c = ctl({ onView: vi.fn(), view: "speaker" }); render(<MeetingControls {...c} />);
    fireEvent.click(screen.getByRole("button", { name: "More options" })); fireEvent.click(screen.getByRole("menuitem", { name: "Switch to grid view" })); expect(c.onView).toHaveBeenCalledWith("grid"); cleanup();
    const g = ctl({ onView: vi.fn(), view: "grid" }); render(<MeetingControls {...g} />);
    fireEvent.click(screen.getByRole("button", { name: "More options" })); fireEvent.click(screen.getByRole("menuitem", { name: "Switch to speaker view" })); expect(g.onView).toHaveBeenCalledWith("speaker");
  });
  it("on a phone the less common actions are one tap away in More options", () => {
    const c = ctl(); render(<MeetingControls {...c} />); fireEvent.click(screen.getByRole("button", { name: "More options" }));
    for (const n of ["Participants", "Meeting information", "Invite participant", "Audio and video settings"]) expect(screen.getByRole("menuitem", { name: n })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Invite participant" })); expect(c.onInvite).toHaveBeenCalled();
  });
  it("has a labelled toolbar for keyboard and screen-reader users", () => { render(<MeetingControls {...ctl()} />); expect(screen.getByRole("toolbar", { name: "Meeting controls" })).toBeTruthy(); });
});

const fake = (id: string, o: Partial<{ isLocal: boolean; isSpeaking: boolean; isScreenShareEnabled: boolean; isMicrophoneEnabled: boolean; isCameraEnabled: boolean; connectionQuality: string; getTrackPublication: unknown }> = {}) =>
  ({ identity: id, name: id, isLocal: false, isSpeaking: false, isScreenShareEnabled: false, isMicrophoneEnabled: true, isCameraEnabled: true, connectionQuality: "good", getTrackPublication: () => undefined, ...o }) as any;
const stage = (n: number, o: { view?: "speaker" | "grid"; share?: string; conn?: any; hideSelf?: boolean; cam?: boolean; speaking?: string } = {}) =>
  render(<MeetingStage parts={Array.from({ length: n }, (_, i) => fake(`p${i}`, { isLocal: i === 0, isScreenShareEnabled: o.share === `p${i}`, isCameraEnabled: o.cam ?? true, isSpeaking: o.speaking === `p${i}` }))} nameOf={(p: any) => p.name} hostIds={new Set(["p1"])} view={o.view} conn={o.conn} hideSelf={o.hideSelf} />);
const main = () => document.querySelector('[aria-label="Main video"]') as HTMLElement;
const pip = () => document.querySelector('[data-variant="pip"]') as HTMLElement;

describe("video stage: speaker view (the default)", () => {
  it("one-to-one: the OTHER person fills the main area and you are a small floating tile - never a 50/50 split", () => {
    stage(2);
    expect(main().textContent).toMatch(/p1/); expect(main().textContent).not.toMatch(/\(you\)/);
    expect(main().querySelector('[data-variant="main"]')).toBeTruthy();
    expect(pip().textContent).toMatch(/p0 \(you\)/);
    const stg = document.querySelector('[data-view="speaker"]') as HTMLElement; expect(stg.className).toMatch(/flex-1/); expect(stg.className).not.toMatch(/grid/);
    expect(main().className).toMatch(/absolute inset-0/);
  });
  it("the main video covers its area and the stage has no padding or cards around it", () => {
    stage(2); const stg = document.querySelector('[data-view="speaker"]') as HTMLElement;
    expect(stg.className).not.toMatch(/\bp-\d/); expect(stg.className).toMatch(/overflow-hidden/); expect(stg.className).toMatch(/bg-black/);
    expect(main().querySelector('[data-variant="main"]')!.className).toMatch(/rounded-none/);
  });
  it("the self view is small: 16:9, bottom-right, above the toolbar, with a border and shadow", () => {
    stage(2); const box = pip().parentElement!;
    expect(box.className).toMatch(/aspect-video/); expect(box.className).toMatch(/bottom-24/); expect(box.className).toMatch(/right-3/);
    expect(box.className).toMatch(/md:w-56/); expect(box.className).toMatch(/lg:w-64/);   // 224px and 256px: the 220-280px asked for
    expect(pip().className).toMatch(/shadow-2xl/); expect(pip().className).toMatch(/border/); expect(pip().className).toMatch(/rounded-md/);
    expect(box.className).toMatch(/z-20/);
  });
  it("name, microphone and camera state show on the self view", () => {
    stage(2); expect(pip().querySelector('[aria-label="Microphone on"]')).toBeTruthy(); cleanup();
    render(<MeetingStage parts={[fake("me", { isLocal: true, isMicrophoneEnabled: false }), fake("a")]} nameOf={(p: any) => p.name} hostIds={new Set()} />); expect(pip().querySelector('[aria-label="Muted"]')).toBeTruthy();
  });
  it("with the camera off, the self view shows an avatar, not a black box", () => {
    stage(2, { cam: false }); expect(pip().querySelector('[data-testid="avatar"]')).toBeTruthy();
  });
  it("the other person with the camera off shows a big avatar, their name and 'camera is off' in the main area", () => {
    stage(2, { cam: false }); expect(main().querySelector('[data-testid="avatar"]')).toBeTruthy(); expect(main().textContent).toMatch(/p1's camera is off/);
  });
  it("alone: a waiting message in the main area and only the small self view - you do not fill the screen", () => {
    stage(1); expect(main().textContent).toMatch(/Waiting for others to join/); expect(main().querySelector('video')).toBeNull(); expect(pip().textContent).toMatch(/\(you\)/);
  });
  it("after the other person goes: says they left (and may have lost connection), not that they are 'reconnecting'", () => {
    const parts2 = [fake("me", { isLocal: true }), fake("sara")];
    const { rerender } = render(<MeetingStage parts={parts2} nameOf={(p: any) => p.name} hostIds={new Set()} />);
    rerender(<MeetingStage parts={[parts2[0]]} nameOf={(p: any) => p.name} hostIds={new Set()} />);
    expect(main().textContent).toMatch(/sara left the meeting/); expect(main().textContent).toMatch(/lost their connection/); expect(main().textContent).not.toMatch(/Reconnecting/);
  });
  it("when LiveKit reports the link to the other person as lost, a reconnecting indicator covers their video", () => {
    render(<MeetingStage parts={[fake("me", { isLocal: true }), fake("sara", { connectionQuality: "lost" })]} nameOf={(p: any) => p.name} hostIds={new Set()} />);
    expect(within(main()).getByRole("status").textContent).toMatch(/Reconnecting/);
  });
  it("when OUR connection is reconnecting, the main video says so too", () => {
    stage(2, { conn: "reconnecting" }); expect(within(main()).getByRole("status").textContent).toMatch(/Reconnecting/);
  });
  it("a healthy call shows no reconnecting indicator", () => { stage(2); expect(within(main()).queryByRole("status")).toBeNull(); });
  it("clicking the small tile swaps who is in front; clicking again swaps back", () => {
    stage(2); fireEvent.pointerDown(pip().parentElement!, { clientX: 5, clientY: 5, pointerId: 1 }); fireEvent.pointerUp(pip().parentElement!, { clientX: 5, clientY: 5, pointerId: 1 });
    expect(main().textContent).toMatch(/p0 \(you\)/); expect(pip().textContent).toMatch(/p1/);
    fireEvent.pointerDown(pip().parentElement!, { clientX: 5, clientY: 5, pointerId: 1 }); fireEvent.pointerUp(pip().parentElement!, { clientX: 5, clientY: 5, pointerId: 1 });
    expect(main().textContent).toMatch(/p1/); expect(main().textContent).not.toMatch(/\(you\)/);
  });
  it("Pin puts that person in front and Unpin returns to automatic focus", () => {
    stage(2); fireEvent.click(screen.getByRole("button", { name: "Pin p0 as main video" }));
    expect(main().textContent).toMatch(/p0 \(you\)/);
    fireEvent.click(screen.getByRole("button", { name: "Unpin and go back to automatic focus" }));
    expect(main().textContent).toMatch(/p1/); expect(screen.queryByRole("button", { name: /^Unpin/ })).toBeNull();
  });
  it("Expand makes the small video bigger and Shrink makes it smaller again", () => {
    stage(2); const box = pip().parentElement!; expect(box.className).not.toMatch(/md:w-80/);
    fireEvent.click(screen.getByRole("button", { name: "Make small video bigger" })); expect(box.className).toMatch(/md:w-80/);
    fireEvent.click(screen.getByRole("button", { name: "Make small video smaller" })); expect(box.className).not.toMatch(/md:w-80/);
  });
  it("the Move button steps the self view through the four corners", () => {
    stage(2); const box = pip().parentElement!; const move = () => fireEvent.click(screen.getByRole("button", { name: "Move small video to the next corner" }));
    expect(box.className).toMatch(/bottom-24/); expect(box.className).toMatch(/right-3/);
    move(); expect(box.className).toMatch(/left-3/); expect(box.className).toMatch(/bottom-24/);
    move(); expect(box.className).toMatch(/top-3/); expect(box.className).toMatch(/left-3/);
    move(); expect(box.className).toMatch(/top-3/); expect(box.className).toMatch(/right-3/);
    move(); expect(box.className).toMatch(/bottom-24/); expect(box.className).toMatch(/right-3/);
  });
  it("dragging moves the tile while you hold it and drops it into the nearest corner; a drag is not a click", () => {
    stage(2); const box = pip().parentElement!; const stg = document.querySelector('[data-view="speaker"]') as HTMLElement;
    stg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0, toJSON() {} }) as DOMRect;
    box.getBoundingClientRect = () => ({ left: 40, top: 30, width: 240, height: 135, right: 280, bottom: 165, x: 40, y: 30, toJSON() {} }) as DOMRect;   // dropped near the top-left
    fireEvent.pointerDown(box, { clientX: 900, clientY: 500, pointerId: 1 });
    fireEvent.pointerMove(box, { clientX: 100, clientY: 60, pointerId: 1 });
    expect(box.style.transform).toMatch(/translate\(-800px, -440px\)/);
    fireEvent.pointerUp(box, { clientX: 100, clientY: 60, pointerId: 1 });
    expect(box.style.transform).toBe(""); expect(box.className).toMatch(/top-3/); expect(box.className).toMatch(/left-3/);
    expect(main().textContent).toMatch(/p1/);   // still the other person in front: the drag did not swap
  });
  it("a tiny wobble while clicking still counts as a click", () => {
    stage(2); const box = pip().parentElement!;
    fireEvent.pointerDown(box, { clientX: 10, clientY: 10, pointerId: 1 }); fireEvent.pointerMove(box, { clientX: 13, clientY: 12, pointerId: 1 }); fireEvent.pointerUp(box, { clientX: 13, clientY: 12, pointerId: 1 });
    expect(main().textContent).toMatch(/p0 \(you\)/);
  });
  it("using the small tile's own buttons does not start a drag or a swap", () => {
    stage(2); fireEvent.pointerDown(screen.getByRole("button", { name: "Make small video bigger" }), { clientX: 1, clientY: 1, pointerId: 1 });
    fireEvent.pointerUp(screen.getByRole("button", { name: "Make small video bigger" }), { clientX: 1, clientY: 1, pointerId: 1 });
    expect(main().textContent).toMatch(/p1/);
  });
  it("with three people the others sit in a strip along the top; you stay a small tile; click a strip tile to bring them forward", () => {
    stage(3, { speaking: "p2" }); expect(main().textContent).toMatch(/p2/);
    const strip = within(screen.getByLabelText("Other participants")); expect(strip.getAllByRole("button").length).toBe(1); expect(strip.getByRole("button", { name: "Show p1 larger" })).toBeTruthy();
    expect(pip().parentElement!.className).toMatch(/bottom-24/);
    fireEvent.click(strip.getByRole("button", { name: "Show p1 larger" })); expect(main().textContent).toMatch(/p1/);
  });
  it("the top corners move below the strip so the self view never covers it", () => {
    stage(3); fireEvent.click(screen.getByRole("button", { name: "Move small video to the next corner" })); fireEvent.click(screen.getByRole("button", { name: "Move small video to the next corner" }));
    expect(pip().parentElement!.className).toMatch(/top-28/);
  });
  it("a screen shared by someone else takes the main area", () => { stage(3, { share: "p2" }); expect(main().textContent).toMatch(/p2/); expect(main().textContent).not.toMatch(/p1/); });
  it("your own shared screen is not shown back to you: the other person stays in front", () => { stage(2, { share: "p0" }); expect(main().textContent).toMatch(/p1/); });
  it("'Hide my self view' removes only your small tile", () => { stage(2, { hideSelf: true }); expect(pip()).toBeNull(); expect(main().textContent).toMatch(/p1/); });
  it("'Mirror' off un-flips your own camera", () => {
    render(<MeetingStage parts={[fake("me", { isLocal: true, getTrackPublication: () => ({ track: { attach() {}, detach() {} } }) }), fake("a")]} nameOf={(p: any) => p.name} hostIds={new Set()} mirrorSelf={false} />);
    expect(pip().querySelector("video")?.className ?? "").not.toMatch(/-scale-x-100/);
  });
});

describe("video stage: grid view", () => {
  it("shows every participant's name, and a muted icon for muted people", () => {
    render(<MeetingStage parts={[fake("a", { isLocal: true }), fake("b", { isMicrophoneEnabled: false })]} nameOf={(p: any) => p.name} hostIds={new Set()} view="grid" />);
    expect(document.body.textContent).toMatch(/a \(you\)/); expect(document.body.textContent).toMatch(/b/); expect(screen.getByLabelText("Muted")).toBeTruthy();
    expect(document.querySelector('[data-view="grid"]')).toBeTruthy(); expect(document.querySelector('[data-variant="pip"]')).toBeNull();
  });
  it("one participant: one tile, not a mostly empty grid", () => { stage(1, { view: "grid" }); expect(screen.getAllByText(/\(you\)/).length).toBe(1); });
  it("ten people are paged, nine to a page, instead of shrinking into slivers", () => {
    stage(10, { view: "grid" }); expect(screen.getByText("Page 1 of 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next page" })); expect(screen.getByText("Page 2 of 2")).toBeTruthy(); expect(screen.getByRole("button", { name: "Next page" }).hasAttribute("disabled")).toBe(true);
  });
  it("leaves room for the floating toolbar", () => { stage(2, { view: "grid" }); expect((document.querySelector('[data-view="grid"]') as HTMLElement).className).toMatch(/pb-24/); });
});

describe("useSessionClock", () => {
  function Probe({ start, end, onNotice }: { start: string; end: string; onNotice: (n: any, p: string) => void }) { const c = useSessionClock(start, end, onNotice); return <span data-testid="p">{c.phase}:{Math.round(c.remainingMs / 1000)}</span>; }
  it("counts down from the stored end time, and each cue fires exactly once", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-02T10:24:00Z"));
    const seen: string[] = []; render(<Probe start="2026-11-02T10:00:00Z" end="2026-11-02T10:30:00Z" onNotice={(_n, p) => seen.push(p)} />);
    expect(screen.getByTestId("p").textContent).toBe("running:360");
    act(() => { vi.advanceTimersByTime(61_000); }); expect(seen).toEqual(["reminder"]);
    act(() => { vi.advanceTimersByTime(120_000); }); expect(seen).toEqual(["reminder"]);
    for (let i = 0; i < 120; i++) act(() => { vi.advanceTimersByTime(1000); });   // one second at a time, like a real clock
    expect(seen).toEqual(["reminder", "final"]);
    for (let i = 0; i < 120; i++) act(() => { vi.advanceTimersByTime(1000); });
    expect(seen).toEqual(["reminder", "final", "over"]);
    act(() => { vi.advanceTimersByTime(60_000); }); expect(seen.length).toBe(3);
  });
  it("a page refresh in the middle of a session continues from the real time left", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-02T10:12:30Z"));
    render(<Probe start="2026-11-02T10:00:00Z" end="2026-11-02T10:30:00Z" onNotice={vi.fn()} />);
    expect(screen.getByTestId("p").textContent).toBe("running:1050");
  });
});
