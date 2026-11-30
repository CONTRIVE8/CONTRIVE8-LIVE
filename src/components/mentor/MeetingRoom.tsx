import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Participant, Room } from "livekit-client";
import { AlertTriangle, Clock, Loader2, Mic, MicOff, Video, VideoOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { endTimeLabel, friendlyError, formatWhen, myTimeZone, type MentorSession } from "@/lib/mentorPlatform";
import { MK, sendSessionMessage, useLeaveMeeting, useManageSession, useSession, useSessionSettings, useSessionChat, type MeetingJoin } from "@/hooks/useMentorPlatform";
import { useQueryClient } from "@tanstack/react-query";
import { canOpenInvite, invitePolicyOf, policyPatch, type InvitePolicy } from "@/lib/meetingInvites";
import { InviteDialog } from "@/components/mentor/InviteDialog";
import { GRACE_MS, type ConnState } from "@/lib/meetingRules";
import type { StageView } from "@/lib/meetingLayout";
import { useFullscreen, useReactions, useSessionClock } from "@/components/mentor/meeting/hooks";
import { MeetingHeader } from "@/components/mentor/meeting/MeetingHeader";
import { ReactionLayer } from "@/components/mentor/meeting/ReactionLayer";
import type { DisplaySettings } from "@/components/mentor/meeting/MeetingSettingsPanel";
import { MeetingStage } from "@/components/mentor/meeting/MeetingStage";
import { MeetingControls } from "@/components/mentor/meeting/MeetingControls";
import { MeetingSidePanel, type PanelTab } from "@/components/mentor/meeting/MeetingSidePanel";

type Phase = "ready" | "connecting" | "waiting" | "live" | "left" | "ended" | "not_configured" | "error";
type JoinResponse = MeetingJoin & { url?: string; token?: string };

const SIGN_IN_EXPIRED = "Your sign-in has expired. Please sign in again, then rejoin the meeting.";

async function invokeMeeting(action: "join" | "end" | "remove" | "mute", sessionId: string, userId?: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const { data, error } = await supabase.functions.invoke("mentor-meeting", { body: { action, session_id: sessionId, user_id: userId } });
  if (!error) return { status: 200, body: (data ?? {}) as Record<string, unknown> };
  const res = (error as { context?: Response }).context;
  let body: Record<string, unknown> = {};
  try { body = res ? await res.json() : {}; } catch { /* no body */ }
  return { status: res?.status ?? 0, body: Object.keys(body).length ? body : { error: error.message } };
}

/**
 * Calls the meeting server function. It re-checks the session in the database as this user before it signs anything.
 * A tab that sat in the background can hold an expired login token, which the server rightly refuses (401). The login
 * is refreshed once and the call retried, so a long-open session page never turns into "Unauthorized".
 */
async function callMeeting(action: "join" | "end" | "remove" | "mute", sessionId: string, userId?: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const first = await invokeMeeting(action, sessionId, userId);
  if (first.status !== 401) return first;
  let refreshed = false;
  try { const r = await supabase.auth.refreshSession(); refreshed = !r.error && !!r.data.session; } catch { /* handled below */ }
  if (!refreshed) return { status: 401, body: { error: SIGN_IN_EXPIRED } };
  const second = await invokeMeeting(action, sessionId, userId);
  return second.status === 401 ? { status: 401, body: { error: SIGN_IN_EXPIRED } } : second;
}

export function MeetingRoom({ session, onClosed }: { session: MentorSession; onClosed: () => void }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const leaveRpc = useLeaveMeeting();
  const manage = useManageSession();
  const { toast } = useToast();
  const meetingSettings = useSessionSettings();
  const [phase, setPhase] = useState<Phase>("ready");
  const [message, setMessage] = useState<string>("");
  const [info, setInfo] = useState<JoinResponse | null>(null);
  const [wantMic, setWantMic] = useState(true);
  const [wantCam, setWantCam] = useState(session.format === "video");
  const [room, setRoom] = useState<Room | null>(null);
  const [, setTick] = useState(0);
  const rerender = useCallback(() => setTick((t) => t + 1), []);
  const [conn, setConn] = useState<ConnState>("connected");
  const [deviceProblem, setDeviceProblem] = useState<string | null>(null);
  const [panel, setPanel] = useState<PanelTab | null>(null);
  const [view, setView] = useState<StageView>("speaker");   // one-to-one and everything else starts in speaker view; grid is the person's choice
  const [display, setDisplay] = useState<DisplaySettings>({ mirror: true, hideSelf: false });
  const [seenChat, setSeenChat] = useState(0);
  const [cue, setCue] = useState<{ title: string; description: string } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [inviting, setInviting] = useState(false);
  const roomRef = useRef<Room | null>(null);
  const joinedRef = useRef(false);
  const audioOnly = session.format === "audio";

  // Live session details (who has been admitted, share setting) while we are in the room.
  const live = useSession(phase === "live" || phase === "waiting" ? session.id : undefined, { poll: true });
  const details = live.data ?? session;
  const isHost = !!(details as MentorSession).is_host || session.my_role === "host" || session.my_role === "cohost";
  const chat = useSessionChat(session.id, phase === "live");
  const [chatText, setChatText] = useState("");
  const [sending, setSending] = useState(false);
  const chatEnd = useRef<HTMLDivElement>(null);
  useEffect(() => { chatEnd.current?.scrollIntoView({ block: "end" }); }, [chat.data?.length]);

  const connect = useCallback(async (quiet = false) => {
    if (!quiet) setPhase("connecting");
    setMessage("");
    const r = await callMeeting("join", session.id);
    if (r.status === 503) { setPhase("not_configured"); return; }
    if (r.status !== 200) { setMessage(String(r.body.error ?? "Could not join")); setPhase("error"); return; }
    const data = r.body as unknown as JoinResponse;
    if (data.waiting) { setInfo(data); setPhase("waiting"); return; }
    if (!data.url || !data.token) { setMessage("The meeting service returned an incomplete answer."); setPhase("error"); return; }
    try {
      const lk = await import("livekit-client");
      const rm = new lk.Room({ adaptiveStream: true, dynacast: true, audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true } });
      roomRef.current = rm;
      const events = [lk.RoomEvent.ParticipantConnected, lk.RoomEvent.ParticipantDisconnected, lk.RoomEvent.TrackSubscribed, lk.RoomEvent.TrackUnsubscribed,
        lk.RoomEvent.TrackMuted, lk.RoomEvent.TrackUnmuted, lk.RoomEvent.ActiveSpeakersChanged, lk.RoomEvent.LocalTrackPublished, lk.RoomEvent.LocalTrackUnpublished, lk.RoomEvent.ConnectionQualityChanged];
      events.forEach((e) => rm.on(e, rerender));
      rm.on(lk.RoomEvent.Disconnected, (reason) => {
        if (!joinedRef.current) return;
        joinedRef.current = false;
        setRoom(null); roomRef.current = null;
        // the server closes the room when the host ends the meeting
        setPhase(reason === lk.DisconnectReason.ROOM_DELETED ? "ended" : reason === lk.DisconnectReason.PARTICIPANT_REMOVED ? "error" : "left");
        if (reason === lk.DisconnectReason.PARTICIPANT_REMOVED) setMessage("You were removed from this meeting by the host.");
        qc.invalidateQueries({ queryKey: [MK] });
      });
      rm.on(lk.RoomEvent.ConnectionStateChanged, (st) => {
        setConn(st === lk.ConnectionState.Connected ? "connected" : st === lk.ConnectionState.Disconnected ? "disconnected" : "reconnecting");
      });
      rm.on(lk.RoomEvent.MediaDevicesError, () => setDeviceProblem("Your camera or microphone is blocked or in use by another app. Check this site's permission in your browser."));
      await rm.connect(data.url, data.token);
      setConn("connected");
      joinedRef.current = true;
      setInfo(data); setRoom(rm); setPhase("live");
      // Turning devices on is a separate step so a missing camera or a denied permission doesn't stop the person joining.
      if (wantMic) await rm.localParticipant.setMicrophoneEnabled(true).catch(() => setDeviceProblem("Microphone unavailable. Allow microphone access in your browser to talk."));
      if (wantCam && !audioOnly) await rm.localParticipant.setCameraEnabled(true).catch(() => setDeviceProblem("Camera unavailable. Allow camera access in your browser, or continue with audio only."));
      rerender();
    } catch (e) {
      roomRef.current?.disconnect(); roomRef.current = null;
      setMessage(friendlyError(e, "Could not connect to the meeting. Please try again.")); setPhase("error");
    }
  }, [session.id, wantMic, wantCam, audioOnly, rerender, qc]);

  // Waiting room: ask again every few seconds until the host lets us in.
  useEffect(() => {
    if (phase !== "waiting") return;
    const t = setInterval(() => { void connect(true); }, 4000);
    return () => clearInterval(t);
  }, [phase, connect]);

  // Leaving the page closes the connection and records that we left.
  useEffect(() => () => {
    if (joinedRef.current) { joinedRef.current = false; roomRef.current?.disconnect(); void supabase.rpc("mentor_meeting_leave" as never, { _session_id: session.id } as never); }
  }, [session.id]);

  const leave = async () => {
    joinedRef.current = false;
    roomRef.current?.disconnect(); roomRef.current = null; setRoom(null);
    await leaveRpc.mutateAsync(session.id).catch(() => {});
    setPhase("left");
  };
  const endForAll = async () => {
    const r = await callMeeting("end", session.id);
    setConfirmEnd(false);
    if (r.status !== 200) { setDeviceProblem(`Could not end the meeting: ${String(r.body.error ?? "try again")}`); return; }
    joinedRef.current = false; roomRef.current?.disconnect(); roomRef.current = null; setRoom(null);
    setPhase("ended"); qc.invalidateQueries({ queryKey: [MK] });
  };

  const lp = room?.localParticipant;
  const micOn = !!lp?.isMicrophoneEnabled;
  const camOn = !!lp?.isCameraEnabled;
  const sharing = !!lp?.isScreenShareEnabled;   // the REAL state, so stopping the share from the browser's own bar is reflected
  const toggle = async (fn: () => Promise<unknown>, what: string) => {
    try { await fn(); setDeviceProblem(null); rerender(); }
    catch (e) {
      // a person closing the browser's share picker is not an error
      if (what === "Screen sharing" && e instanceof Error && /permission|denied|cancel|abort/i.test(e.message)) { rerender(); return; }
      setDeviceProblem(`${what} unavailable. Check this site's permission in your browser.`);
    }
  };

  const parts: Participant[] = room ? [room.localParticipant, ...Array.from(room.remoteParticipants.values())] : [];

  // Clock from the server's stored start / end; the cues fire once each and never end the call.
  const clock = useSessionClock(details.starts_at, details.ends_at, (n) => setCue(n), phase === "live");
  useEffect(() => { if (!cue) return; const t = setTimeout(() => setCue(null), 12_000); return () => clearTimeout(t); }, [cue]);
  const fullscreen = useFullscreen(rootRef);
  const reactions = useReactions(room, (id) => (details as MentorSession).participants.find((x) => x.id === id)?.name ?? "Someone");
  const chatRows = useMemo(() => {
    const seen = new Set<string>();
    return [...(chat.data ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at)).filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)));
  }, [chat.data]);
  useEffect(() => { if (panel === "chat") setSeenChat(chatRows.filter((m) => m.sender_id !== user?.id).length); }, [panel, chatRows, user?.id]);
  const unread = panel === "chat" ? 0 : Math.max(0, chatRows.filter((m) => m.sender_id !== user?.id).length - seenChat);

  // ------------------------------------------------------------------ non-live screens
  if (phase === "not_configured") {
    return (
      <Panel tone="warn" title="Live meetings aren't set up yet">
        <p>This server has no video-meeting provider connected, so the room can't open. Nothing was recorded as attended.</p>
        <p className="text-sm text-muted-foreground">Administrators: set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET for the “mentor-meeting” function (see docs/MENTOR.md). Until then, agree another way to meet through Messages.</p>
      </Panel>
    );
  }
  if (phase === "ended") return <Panel title="The meeting has ended"><p>The host closed the room. Attendance and the session outcome are worked out from who actually joined.</p><Button onClick={onClosed}>Back to the session</Button></Panel>;
  if (phase === "left") return <Panel title="You left the meeting"><p>The meeting continues for the others.</p><div className="flex gap-2"><Button onClick={() => setPhase("ready")}>Rejoin</Button><Button variant="outline" onClick={onClosed}>Back to the session</Button></div></Panel>;
  if (phase === "error") return <Panel tone="warn" title="Couldn't join"><p>{message}</p><div className="flex gap-2"><Button onClick={() => connect()}>Try again</Button><Button variant="outline" onClick={onClosed}>Back</Button></div></Panel>;
  if (phase === "waiting") {
    return <Panel title="Waiting for the host to let you in"><p className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />You'll join automatically when you are admitted.</p><Button variant="outline" onClick={() => { setPhase("ready"); }}>Cancel</Button></Panel>;
  }
  if (phase === "ready" || phase === "connecting") {
    return (
      <Panel title={`Join “${session.title}”`}>
        <p className="text-sm font-medium">{formatWhen(session.starts_at, myTimeZone())} – {endTimeLabel(session.ends_at, 0, myTimeZone())} · {session.duration_minutes} minutes</p>
        <p className="text-sm text-muted-foreground">{audioOnly ? "This is an audio-only session." : "Choose how you want to join. You can change this at any time in the room."}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={wantMic ? "default" : "outline"} onClick={() => setWantMic((v) => !v)} aria-pressed={wantMic}>{wantMic ? <Mic className="mr-2 h-4 w-4" /> : <MicOff className="mr-2 h-4 w-4" />}Microphone {wantMic ? "on" : "off"}</Button>
          {!audioOnly && <Button type="button" variant={wantCam ? "default" : "outline"} onClick={() => setWantCam((v) => !v)} aria-pressed={wantCam}>{wantCam ? <Video className="mr-2 h-4 w-4" /> : <VideoOff className="mr-2 h-4 w-4" />}Camera {wantCam ? "on" : "off"}</Button>}
        </div>
        <p className="text-xs text-muted-foreground">Meetings are not recorded. Your joining and leaving times are kept as attendance evidence.</p>
        <div className="flex gap-2"><Button onClick={() => connect()} disabled={phase === "connecting"}>{phase === "connecting" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Join now</Button><Button variant="outline" onClick={onClosed}>Not now</Button></div>
      </Panel>
    );
  }

  // ------------------------------------------------------------------ the live room (full screen)
  const d = details as MentorSession;
  const roleOf = (id: string) => d.participants.find((x) => x.id === id)?.role ?? null;
  const nameOf = (p: Participant) => p.name || d.participants.find((x) => x.id === p.identity)?.name || "Guest";
  const avatarOf = (p: Participant) => d.participants.find((x) => x.id === p.identity)?.avatar_url ?? null;
  const hostIds = new Set(d.participants.filter((x) => x.role === "host" || x.role === "cohost").map((x) => x.id));
  const waitingPeople = (d.participants ?? []).filter((p) => p.role === "participant" && p.status === "accepted" && !p.admitted);
  const people = parts.map((p) => ({ id: p.identity, name: nameOf(p), isLocal: p.isLocal, micOn: p.isMicrophoneEnabled, camOn: p.isCameraEnabled, role: roleOf(p.identity), quality: String(p.connectionQuality ?? "unknown") }));
  const pendingPeople = d.participants.filter((x) => x.status === "invited" || x.status === "requested").map((x) => ({
    id: x.id, name: x.name, status: x.status as "invited" | "requested", by: x.invited_by?.name ?? null,
    username: x.username ?? null, avatar_url: x.avatar_url ?? null, byAvatar: x.invited_by?.avatar_url ?? null, byUsername: x.invited_by?.username ?? null,
    requestedAt: (x as { requested_at?: string | null }).requested_at ?? null,
  }));
  const decideInvite = (id: string, action: "approve" | "reject") => {
    const who = pendingPeople.find((x) => x.id === id)?.name ?? "The guest";
    manage.mutate({ sessionId: session.id, userId: id, action }, {
      onSuccess: () => toast({ title: action === "approve" ? "Invitation approved" : "Invitation declined", description: action === "approve" ? `${who} can now join the session.` : undefined }),
    });
  };
  const myRoleIsHost = session.my_role === "host" || d.my_role === "host";
  const mentee = d.participants.find((x) => x.role === "participant" && x.status === "accepted");
  const leaveFullscreenThen = async (fn: () => void) => { if (document.fullscreenElement) await document.exitFullscreen().catch(() => {}); fn(); };
  const togglePanel = (t: PanelTab) => setPanel((cur) => (cur === t ? null : t));
  const hostAction = async (action: "mute" | "remove", id: string) => {
    const r = await callMeeting(action, session.id, id);
    if (r.status !== 200) setDeviceProblem(`${action === "mute" ? "Could not mute" : "Could not remove"}: ${String(r.body.error ?? "try again")}`);
  };

  return createPortal(
    <div ref={rootRef} aria-label="Meeting room" role="region" className="fixed inset-0 z-50 flex h-[100dvh] flex-col bg-[#0b0d12] text-white">
      <MeetingHeader
        title={d.title} format={d.format} participants={parts.length} conn={conn} clock={clock} view={view} onView={setView} fullscreen={fullscreen}
        subtitle={`${formatWhen(d.starts_at, myTimeZone())} – ${endTimeLabel(d.ends_at, 0, myTimeZone())} · ${d.duration_minutes} min`}
        people={`Mentor ${d.mentor.name}${mentee ? `, mentee ${mentee.name}` : ""}`}
        onPeople={() => togglePanel("people")} onDetails={() => setPanel("details")} sessionLink={`${window.location.origin}/dashboard/session/${session.id}`}
      />

      {/* status banners: only when something needs attention */}
      {conn !== "connected" && <div role="alert" className="flex items-center justify-center gap-2 bg-warning/15 px-3 py-1.5 text-xs text-warning"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />{conn === "reconnecting" ? "Connection lost. Reconnecting… you stay in the meeting if it comes back." : "You were disconnected."}</div>}
      {deviceProblem && <div role="alert" className="flex items-center justify-between gap-2 bg-destructive/15 px-3 py-1.5 text-xs text-destructive"><span className="flex items-center gap-2"><AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />{deviceProblem}</span><button type="button" className="shrink-0 underline" onClick={() => setDeviceProblem(null)}>Dismiss</button></div>}
      {cue && <div role="status" className="flex items-center justify-center gap-2 bg-primary/20 px-3 py-1.5 text-xs text-white"><Clock className="h-3.5 w-3.5 shrink-0" aria-hidden /><strong>{cue.title}.</strong> {cue.description}<button type="button" className="ml-2 underline" onClick={() => setCue(null)}>Dismiss</button></div>}
      {clock.phase === "over" && <div role="status" className="bg-destructive/10 px-3 py-1.5 text-center text-xs text-destructive">The scheduled time is over. The room stays open for a short grace period ({Math.round(GRACE_MS / 60000)} minutes); {isHost ? "end the meeting when you are done." : "the host will close it."}</div>}
      {clock.phase === "closing" && <div role="status" className="bg-destructive/10 px-3 py-1.5 text-center text-xs text-destructive">The grace period has passed. {isHost ? "Please end the meeting." : "The host should close the meeting now."}</div>}

      {/* the stage fills everything under the header; the toolbar floats over it; the side panel sits beside it (an overlay on small screens) */}
      <div className="relative flex min-h-0 flex-1">
        <main className="relative flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Participants">
          <MeetingStage parts={parts} nameOf={nameOf} avatarOf={avatarOf} hostIds={hostIds} view={view} conn={conn} mirrorSelf={display.mirror} hideSelf={display.hideSelf}>
            <ReactionLayer items={reactions.items} />
          </MeetingStage>
          <MeetingControls
            micOn={micOn} camOn={camOn} sharing={sharing} audioOnly={audioOnly} canShare={!!info?.can_share}
            onMic={() => lp && void toggle(() => lp.setMicrophoneEnabled(!micOn), "Microphone")} onCam={() => lp && void toggle(() => lp.setCameraEnabled(!camOn), "Camera")}
            onShare={() => lp && void toggle(() => lp.setScreenShareEnabled(!sharing), "Screen sharing")}
            room={room} onInvite={() => void leaveFullscreenThen(() => setInviting(true))} canInvite={canOpenInvite(d)} onLeave={leave} onEnd={isHost ? () => void leaveFullscreenThen(() => setConfirmEnd(true)) : undefined}
            panel={panel} onPanel={togglePanel} unread={unread} fullscreen={fullscreen}
            onReact={(r) => { void reactions.send(r); }} view={view} onView={setView}
          />
        </main>
        {panel && (
          <MeetingSidePanel
            tab={panel} onTab={setPanel} onClose={() => setPanel(null)} unread={unread}
            people={people} isHost={isHost} waiting={waitingPeople.map((w) => ({ id: w.id, name: w.name }))}
            onAdmit={(id) => manage.mutate({ sessionId: session.id, userId: id, action: "admit" })} onDecline={(id) => manage.mutate({ sessionId: session.id, userId: id, action: "remove" })}
            onMute={(id) => void hostAction("mute", id)} onRemove={(id) => void hostAction("remove", id)} onInvite={() => void leaveFullscreenThen(() => setInviting(true))} canInvite={canOpenInvite(d)}
            pending={pendingPeople} pendingBusyId={manage.isPending ? (manage.variables?.userId ?? null) : null} onApprove={(id) => decideInvite(id, "approve")} onReject={(id) => decideInvite(id, "reject")} onWithdraw={(id) => manage.mutate({ sessionId: session.id, userId: id, action: "cancel" })}
            inviteSettings={isHost && myRoleIsHost ? { capacity: d.capacity, used: d.capacity_used ?? 0, policy: invitePolicyOf(d), saving: meetingSettings.isPending,
              onCapacity: (n: number) => meetingSettings.mutate({ sessionId: session.id, capacity: n }),
              onPolicy: (pol: InvitePolicy) => { const x = policyPatch(pol); meetingSettings.mutate({ sessionId: session.id, allowInvites: x.allowInvites, allowInviteRequests: x.allowInviteRequests }); } } : undefined}
            canShareSetting={!audioOnly} participantsCanShare={!!d.participants_can_share} onToggleShare={(on) => manage.mutate({ sessionId: session.id, userId: null, action: on ? "share_on" : "share_off" })}
            settings={{ room, audioOnly, display, onDisplay: (patch) => setDisplay((cur) => ({ ...cur, ...patch })) }}
            chat={{
              rows: chatRows.map((m) => ({ id: m.id, mine: m.sender_id === user?.id, who: d.participants.find((x) => x.id === m.sender_id)?.name ?? "Someone", body: m.body, at: m.created_at })),
              loading: chat.isLoading, error: chat.isError, onRetry: () => { void chat.refetch(); }, onSend: (text) => sendSessionMessage(session.id, text).then(() => undefined),
            }}
            details={{ title: d.title, agenda: d.agenda, startsAt: d.starts_at, endsAt: d.ends_at, minutes: d.duration_minutes, format: d.format, status: d.status, timezone: d.timezone,
              mentorName: d.mentor.name, others: d.participants.filter((x) => x.id !== d.mentor.id && x.status === "accepted").map((x) => x.name), startedAt: d.started_at, endedAt: d.ended_at }}
          />
        )}
      </div>

      {inviting && <InviteDialog sessionId={session.id} onClose={() => setInviting(false)} />}
      <AlertDialog open={confirmEnd} onOpenChange={setConfirmEnd}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>End the meeting for everyone?</AlertDialogTitle><AlertDialogDescription>Everyone is disconnected and the session is closed. If you only want to go, use Leave: the meeting continues for the others. The outcome is worked out from who actually joined.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Keep going</AlertDialogCancel><AlertDialogAction className="bg-destructive text-white hover:bg-destructive" onClick={endForAll}>End for everyone</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>,
    document.body,
  );
}

function Panel({ title, tone, children }: { title: string; tone?: "warn"; children: React.ReactNode }) {
  return (
    <div role={tone === "warn" ? "alert" : "status"} className={`mx-auto max-w-lg space-y-3 rounded-md border p-6 ${tone === "warn" ? "border-warning/40 bg-warning/5" : "bg-card"}`}>
      <h2 className="flex items-center gap-2 text-lg font-semibold">{tone === "warn" && <AlertTriangle className="h-5 w-5 text-warning" />}{title}</h2>
      {children}
    </div>
  );
}
