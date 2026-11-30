import { useEffect, useRef, useState } from "react";
import { Calendar, Clock, Hand, Info, Settings2, Loader2, MessageSquare, Mic, MicOff, Send, ShieldCheck, UserMinus, UserPlus, Users, Video, VideoOff, VolumeX, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { endTimeLabel, formatWhen, myTimeZone } from "@/lib/mentorPlatform";
import type { Room } from "livekit-client";
import { MeetingSettingsPanel, type DisplaySettings } from "./MeetingSettingsPanel";
import { MAX_ATTENDEES, POLICY_LABEL, type InvitePolicy } from "@/lib/meetingInvites";

export type PanelTab = "people" | "chat" | "details" | "settings";

export interface PersonRow { id: string; name: string; isLocal: boolean; micOn: boolean; camOn: boolean; role: "host" | "cohost" | "participant" | null; /** LiveKit's own connection-quality report: excellent | good | poor | lost | unknown */ quality?: string }
export interface WaitingRow { id: string; name: string }
/** An open invitation (the person has not answered) or a request an attendee made that the host has not decided. */
export interface PendingRow {
  id: string; name: string; status: "invited" | "requested"; by: string | null;
  /** the invited person */ username?: string | null; avatar_url?: string | null;
  /** the attendee who asked */ byAvatar?: string | null; byUsername?: string | null;
  /** when the request was made (ISO) */ requestedAt?: string | null;
}
/** "just now", "5 min ago", "2 h ago", then the date. */
export function requestedAgo(iso: string | null | undefined, now = Date.now()): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "";
  const m = Math.max(0, Math.round((now - t) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return new Date(t).toLocaleDateString();
}
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
function Face({ name, src }: { name: string; src?: string | null }) {
  return src ? <img src={src} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" /> : <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/20 text-[11px] font-semibold text-primary">{initials(name)}</span>;
}
export interface MeetingInviteSettings { capacity: number; used: number; policy: InvitePolicy; saving: boolean; onCapacity: (n: number) => void; onPolicy: (p: InvitePolicy) => void }
export interface ChatRow { id: string; mine: boolean; who: string; body: string; at: string }

export interface PanelProps {
  tab: PanelTab; onTab: (t: PanelTab) => void; onClose: () => void; unread: number;
  // people
  people: PersonRow[]; isHost: boolean; waiting: WaitingRow[];
  pending?: PendingRow[]; /** the person whose approve / decline is being processed (buttons wait) */ pendingBusyId?: string | null; onApprove?: (id: string) => void; onReject?: (id: string) => void; onWithdraw?: (id: string) => void;
  /** host only: how many attendees, and who may invite */ inviteSettings?: MeetingInviteSettings; canInvite?: boolean;
  onAdmit: (id: string) => void; onDecline: (id: string) => void; onMute: (id: string) => void; onRemove: (id: string) => void; onInvite: () => void;
  canShareSetting: boolean; participantsCanShare: boolean; onToggleShare: (on: boolean) => void;
  // chat
  chat: { rows: ChatRow[]; loading: boolean; error: boolean; onRetry: () => void; onSend: (text: string) => Promise<void> };
  // settings
  settings?: { room: Room | null; audioOnly: boolean; display: DisplaySettings; onDisplay: (d: Partial<DisplaySettings>) => void };
  // details
  details: { title: string; agenda: string | null; startsAt: string; endsAt: string; minutes: number; format: "video" | "audio"; status: string; timezone: string; mentorName: string; others: string[]; startedAt: string | null; endedAt: string | null };
}

const TABS: { id: PanelTab; label: string; Icon: typeof Users }[] = [{ id: "people", label: "People", Icon: Users }, { id: "chat", label: "Chat", Icon: MessageSquare }, { id: "details", label: "Details", Icon: Info }, { id: "settings", label: "Settings", Icon: Settings2 }];

/** The collapsible right-hand panel (a bottom sheet on phones): People, Chat and Meeting details. */
export function MeetingSidePanel(p: PanelProps) {
  return (
    <aside aria-label="Meeting panel" className="absolute inset-x-0 bottom-0 top-0 z-40 flex flex-col border-white/10 bg-[#12151c] text-white shadow-2xl md:static md:z-auto md:w-[360px] md:shrink-0 md:border-l md:shadow-none">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 p-2">
        <div role="tablist" aria-label="Meeting panel sections" className="flex min-w-0 gap-0.5 overflow-x-auto">
          {TABS.map(({ id, label, Icon }) => (
            <button key={id} role="tab" aria-selected={p.tab === id} type="button" onClick={() => p.onTab(id)}
              className={cn("relative flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary", p.tab === id ? "bg-white/10 font-medium" : "text-white/60 hover:bg-white/5")}>
              <Icon className={cn("h-4 w-4", p.tab !== id && "hidden")} aria-hidden />{label}
              {id === "people" && p.isHost && (p.pending ?? []).filter((x) => x.status === "requested").length > 0 && p.tab !== "people" && (
                <span className="ml-0.5 rounded-full bg-warning/30 px-1.5 text-[10px] font-semibold text-black" aria-label={`${(p.pending ?? []).filter((x) => x.status === "requested").length} invitation requests waiting for you`}>{(p.pending ?? []).filter((x) => x.status === "requested").length}</span>
              )}
              {id === "chat" && p.unread > 0 && p.tab !== "chat" && <span className="ml-0.5 rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground" aria-label={`${p.unread} unread`}>{p.unread > 9 ? "9+" : p.unread}</span>}
            </button>
          ))}
        </div>
        <Button size="icon" variant="ghost" className="h-8 w-8 text-white hover:bg-white/10 hover:text-white" aria-label="Close panel" onClick={p.onClose}><X className="h-4 w-4" /></Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" role="tabpanel">
        {p.tab === "people" && <People {...p} />}
        {p.tab === "chat" && <Chat {...p.chat} />}
        {p.tab === "details" && <Details d={p.details} />}
        {p.tab === "settings" && p.settings && <MeetingSettingsPanel {...p.settings} />}
      </div>
    </aside>
  );
}

function InviteSettings({ s }: { s: MeetingInviteSettings }) {
  return (
    <div className="space-y-3 rounded-md border border-white/10 p-3" aria-label="Invitation settings">
      <p className="text-sm font-medium">Who can join</p>
      <div className="flex items-center justify-between gap-2 text-sm">
        <label htmlFor="max-attendees">Attendees, besides you</label>
        <span className="flex items-center gap-1.5">
          <Button size="icon" variant="outline" className="h-7 w-7 border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white" aria-label="Fewer attendees" disabled={s.saving || s.capacity <= Math.max(1, s.used)} onClick={() => s.onCapacity(s.capacity - 1)}>−</Button>
          <output id="max-attendees" className="w-6 text-center tabular-nums" aria-live="polite">{s.capacity}</output>
          <Button size="icon" variant="outline" className="h-7 w-7 border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white" aria-label="More attendees" disabled={s.saving || s.capacity >= MAX_ATTENDEES} onClick={() => s.onCapacity(s.capacity + 1)}>+</Button>
        </span>
      </div>
      <p className="text-xs text-white/50">{s.used} of {s.capacity} places taken or held by an open invitation. The most is {MAX_ATTENDEES}.</p>
      <div className="space-y-1">
        <label htmlFor="invite-policy" className="text-sm">Who may invite guests</label>
        <select id="invite-policy" value={s.policy} disabled={s.saving} onChange={(e) => s.onPolicy(e.target.value as InvitePolicy)}
          className="w-full rounded-md border border-white/20 bg-[#0b0d12] px-2 py-1.5 text-sm text-white">
          {(Object.keys(POLICY_LABEL) as InvitePolicy[]).map((k) => <option key={k} value={k}>{POLICY_LABEL[k]}</option>)}
        </select>
      </div>
    </div>
  );
}

const QUALITY: Record<string, string> = { excellent: "excellent", good: "good", poor: "poor", lost: "lost", unknown: "unknown" };

function People(p: PanelProps) {
  return (
    <div className="space-y-4 p-3">
      {p.isHost && p.waiting.length > 0 && (
        <div className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3">
          <p className="flex items-center gap-1.5 text-sm font-medium"><Hand className="h-4 w-4" aria-hidden />Waiting to join ({p.waiting.length})</p>
          {p.waiting.map((w) => (
            <div key={w.id} className="flex items-center justify-between gap-2 text-sm"><span className="truncate">{w.name}</span>
              <span className="flex gap-1"><Button size="sm" onClick={() => p.onAdmit(w.id)}>Admit</Button><Button size="sm" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" onClick={() => p.onDecline(w.id)}>Decline</Button></span></div>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between"><p className="text-sm font-medium">In the meeting ({p.people.length})</p>
        <Button size="sm" variant="outline" className="border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white" onClick={p.onInvite} disabled={p.canInvite === false}><UserPlus className="mr-1.5 h-4 w-4" />Add member</Button></div>
      <ul className="space-y-1">
        {p.people.map((x) => (
          <li key={x.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-white/5">
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate">{x.name}{x.isLocal && " (you)"}</span>
              {(x.role === "host" || x.role === "cohost") && <Badge variant="outline" className="shrink-0 gap-1 border-primary/50 text-[10px] text-primary"><ShieldCheck className="h-3 w-3" aria-hidden />{x.role === "host" ? "Host" : "Co-host"}</Badge>}
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-white/70">
              {x.micOn ? <Mic className="h-4 w-4 text-success" aria-label="Microphone on" /> : <MicOff className="h-4 w-4" aria-label="Muted" />}
              {x.camOn ? <Video className="h-4 w-4 text-success" aria-label="Camera on" /> : <VideoOff className="h-4 w-4" aria-label="Camera off" />}
              <span className={cn("ml-0.5 inline-flex items-center gap-1 text-[10px]", x.quality === "lost" ? "text-destructive" : x.quality === "poor" ? "text-warning" : "text-white/50")} aria-label={`Connection ${QUALITY[x.quality ?? "unknown"] ?? "unknown"}`}>
                <span className={cn("h-1.5 w-1.5 rounded-full", x.quality === "lost" ? "bg-destructive/30" : x.quality === "poor" ? "bg-warning/30" : x.quality === "good" || x.quality === "excellent" ? "bg-success/30" : "bg-white/30")} aria-hidden />{QUALITY[x.quality ?? "unknown"] ?? "unknown"}
              </span>
              {p.isHost && !x.isLocal && <>
                <Button size="icon" variant="ghost" className="h-7 w-7 text-white hover:bg-white/10 hover:text-white" aria-label={`Mute ${x.name}`} onClick={() => p.onMute(x.id)}><VolumeX className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive hover:bg-white/10 hover:text-destructive" aria-label={`Remove ${x.name}`} onClick={() => p.onRemove(x.id)}><UserMinus className="h-4 w-4" /></Button>
              </>}
            </span>
          </li>
        ))}
      </ul>
      {p.isHost && (p.pending?.length ?? 0) > 0 && (
        <section className="space-y-2 rounded-md border border-white/10 p-3" aria-label="Pending invitations">
          <p className="flex items-center gap-2 text-sm font-medium">Pending invitations
            <Badge className="h-5 min-w-5 justify-center rounded-full bg-warning/30 px-1.5 text-[11px] font-semibold text-black hover:bg-warning/30" aria-label={`${p.pending!.length} pending`}>{p.pending!.length}</Badge></p>
          <ul className="space-y-2">
            {p.pending!.map((x) => {
              const busy = p.pendingBusyId === x.id;
              return (
                <li key={x.id} className="rounded-lg border border-white/10 bg-white/[0.03] p-2.5 text-sm">
                  {x.status === "requested" ? (
                    <div className="flex items-start gap-2.5">
                      <Face name={x.by ?? "Attendee"} src={x.byAvatar} />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="truncate"><span className="text-white/60">Invited by:</span> <strong>{x.by ?? "An attendee"}</strong></p>
                        <p className="truncate"><span className="text-white/60">Invite requested for:</span> <strong>{x.name}</strong>{x.username && <span className="text-white/60"> (@{x.username})</span>}</p>
                        {requestedAgo(x.requestedAt) && <p className="text-xs text-white/50">Requested {requestedAgo(x.requestedAt)}</p>}
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2.5"><Face name={x.name} src={x.avatar_url} />
                      <p className="min-w-0 flex-1 truncate">{x.name}{x.username && <span className="text-white/60"> (@{x.username})</span>} <span className="text-white/50">· invited, no answer yet</span></p></div>
                  )}
                  <div className="mt-2 flex justify-end gap-1.5">
                    {x.status === "requested" && <>
                      <Button size="sm" className="h-8" disabled={busy} aria-label={`Approve ${x.name}`} onClick={() => p.onApprove?.(x.id)}>{busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />}Approve</Button>
                      <Button size="sm" variant="outline" className="h-8 border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white" disabled={busy} aria-label={`Decline ${x.name}`} onClick={() => p.onReject?.(x.id)}>Decline</Button>
                    </>}
                    {x.status === "invited" && <Button size="sm" variant="outline" className="h-8 border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white" disabled={busy} aria-label={`Withdraw invitation for ${x.name}`} onClick={() => p.onWithdraw?.(x.id)}>Withdraw</Button>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {p.isHost && p.inviteSettings && <InviteSettings s={p.inviteSettings} />}
      {p.isHost && p.canShareSetting && (
        <label className="flex items-center gap-2 rounded-lg border border-white/10 p-2.5 text-sm"><input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={p.participantsCanShare} onChange={(e) => p.onToggleShare(e.target.checked)} />Let everyone share their screen</label>
      )}
    </div>
  );
}

function Chat({ rows, loading, error, onRetry, onSend }: PanelProps["chat"]) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView?.({ block: "end" }); }, [rows.length]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); const body = text.trim(); if (!body || sending) return;
    setSending(true); setFailed(null);
    try { await onSend(body); setText(""); } catch (err) { setFailed(err instanceof Error ? err.message : "Message not sent"); } finally { setSending(false); }
  };
  return (
    <div className="flex h-full min-h-[320px] flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto p-3 text-sm" role="log" aria-live="polite" aria-label="Meeting chat">
        {loading && <p className="flex items-center gap-2 text-white/60"><Loader2 className="h-4 w-4 animate-spin" />Loading messages…</p>}
        {error && <p role="alert" className="text-destructive">Couldn't load the chat. <button type="button" className="underline" onClick={onRetry}>Retry</button></p>}
        {!loading && !error && rows.length === 0 && <p className="text-white/60">No messages yet. Messages are only seen by people in this meeting.</p>}
        {rows.map((m) => (
          <div key={m.id} className={cn("flex flex-col", m.mine ? "items-end" : "items-start")}>
            <p className="mb-0.5 text-[11px] text-white/50">{m.mine ? "You" : m.who} · {new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(m.at))}</p>
            <p className={cn("max-w-[85%] whitespace-pre-wrap break-words rounded-lg px-3 py-1.5", m.mine ? "bg-primary text-primary-foreground" : "bg-white/10")}>{m.body}</p>
          </div>
        ))}
        <div ref={end} />
      </div>
      {failed && <p role="alert" className="px-3 pb-1 text-xs text-destructive">Message not sent: {failed}</p>}
      <form className="flex gap-2 border-t border-white/10 p-2" onSubmit={submit}>
        <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder="Message everyone…" aria-label="Chat message" className="border-white/20 bg-white/5 text-white placeholder:text-white/40" />
        <Button type="submit" size="icon" disabled={sending || !text.trim()} aria-label="Send">{sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}</Button>
      </form>
    </div>
  );
}

function Details({ d }: { d: PanelProps["details"] }) {
  const tz = myTimeZone();
  const rows: [string, string][] = [
    ["Topic", d.title], ["Mentor", d.mentorName], ["With", d.others.length ? d.others.join(", ") : "No other attendee yet"],
    ["Scheduled", `${formatWhen(d.startsAt, tz)} – ${endTimeLabel(d.endsAt, 0, tz)}`], ["Agreed length", `${d.minutes} minutes`],
    ["Format", d.format === "video" ? "Video call" : "Audio only"], ["Time zone", `${tz} (mentor: ${d.timezone})`], ["Status", d.status],
    ...(d.startedAt ? [["Started", formatWhen(d.startedAt, tz)] as [string, string]] : []), ...(d.endedAt ? [["Ended", formatWhen(d.endedAt, tz)] as [string, string]] : []),
  ];
  return (
    <div className="space-y-3 p-3 text-sm">
      <dl className="divide-y divide-white/10 rounded-md border border-white/10">{rows.map(([k, v]) => <div key={k} className="flex gap-3 p-2.5"><dt className="w-24 shrink-0 text-white/50">{k}</dt><dd className="min-w-0 flex-1 break-words">{v}</dd></div>)}</dl>
      {d.agenda && <div className="rounded-md border border-white/10 p-3"><p className="mb-1 text-xs text-white/50">Message from the student</p><p className="whitespace-pre-wrap">{d.agenda}</p></div>}
      <p className="flex items-start gap-2 text-xs text-white/50"><Calendar className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /><Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />Meetings are not recorded. Joining and leaving times are kept as attendance evidence.</p>
    </div>
  );
}
