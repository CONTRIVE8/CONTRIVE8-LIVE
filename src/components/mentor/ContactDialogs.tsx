import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Mic, Video } from "lucide-react";
import { useNavigateToMessage } from "@/hooks/useNavigateToMessage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MK, useBookSession, useCreateRequest } from "@/hooks/useMentorPlatform";
import { SlotPicker } from "@/components/mentor/SlotPicker";
import { defaultDuration, endTimeLabel, formatWhen, friendlyError, myTimeZone, parseLinks, type RequestKind } from "@/lib/mentorPlatform";

/** Guidance and mentorship requests share one form; the copy makes the difference clear. Neither one books anything. */
export function RequestDialog({ mentor, kind, onClose }: { mentor: { id: string; name: string; expertise: string[] }; kind: RequestKind; onClose: () => void }) {
  const create = useCreateRequest();
  const isG = kind === "guidance";
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [area, setArea] = useState("");
  const [project, setProject] = useState("");
  const [intent, setIntent] = useState(isG ? "brief" : "ongoing");
  const [format, setFormat] = useState("chat");
  const [linksText, setLinksText] = useState("");
  const { links, invalid } = parseLinks(linksText);
  const ready = subject.trim().length >= 3 && message.trim().length >= 10 && invalid.length === 0;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isG ? `Ask ${mentor.name} for guidance` : `Ask ${mentor.name} to be your mentor`}</DialogTitle>
          <DialogDescription>
            {isG ? "Ask a question or describe a challenge. No booking or payment is needed, and answering doesn't start an ongoing mentorship."
                 : "Ask for an ongoing relationship. They can accept or decline. You can have several mentors at the same time."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1"><Label htmlFor="rq-s">{isG ? "Your question in one line" : "What would you like help with?"} *</Label><Input id="rq-s" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={140} /></div>
          <div className="space-y-1"><Label htmlFor="rq-m">Details *</Label><Textarea id="rq-m" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={4000} placeholder="What have you tried? What would a good outcome look like?" /><p className="text-xs text-muted-foreground">At least 10 characters.</p></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="rq-a">Expertise you need</Label><Input id="rq-a" list="rq-areas" value={area} onChange={(e) => setArea(e.target.value)} maxLength={120} /><datalist id="rq-areas">{mentor.expertise.map((x) => <option key={x} value={x} />)}</datalist></div>
            <div className="space-y-1"><Label>You are looking for</Label>
              <Select value={intent} onValueChange={setIntent}><SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="brief">Brief guidance</SelectItem><SelectItem value="ongoing">Ongoing mentorship</SelectItem><SelectItem value="session">A scheduled session</SelectItem></SelectContent></Select></div>
          </div>
          <div className="space-y-1"><Label htmlFor="rq-p">Startup or project (optional)</Label><Textarea id="rq-p" rows={2} value={project} onChange={(e) => setProject(e.target.value)} maxLength={600} /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1"><Label>Preferred way to talk</Label>
              <Select value={format} onValueChange={setFormat}><SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="chat">Chat</SelectItem><SelectItem value="video">Video call</SelectItem><SelectItem value="audio">Audio call</SelectItem></SelectContent></Select></div>
            <div className="space-y-1"><Label htmlFor="rq-l">Links (optional, up to 5)</Label><Input id="rq-l" value={linksText} onChange={(e) => setLinksText(e.target.value)} placeholder="https://…" inputMode="url" />
              {invalid.length > 0 && <p role="alert" className="text-xs text-destructive">Use full links starting with http:// or https:// (max 5).</p>}</div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!ready || create.isPending} onClick={() => create.mutate({ mentorId: mentor.id, kind, subject, message, area, project, intent, format, links }, { onSuccess: onClose })}>
            {create.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{isG ? "Send question" : "Send request"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const DEFAULT_TOPIC = "Mentoring session";

/**
 * Book a session: pick a length and format, a date on the calendar, a time, an optional note; review; send.
 * Nothing is confirmed by sending. The mentor accepts, declines or suggests another time, and the server re-checks the time on submit.
 */
export function BookDialog({ mentor, onClose }: {
  mentor: { id: string; name: string; user_id?: string; session_durations: number[]; default_duration?: number | null; session_formats: ("video" | "audio")[] }; onClose: () => void;
}) {
  const book = useBookSession();
  const qc = useQueryClient();
  const { navigateToMessage } = useNavigateToMessage();
  const durations = mentor.session_durations?.length ? mentor.session_durations : [30];
  const formats = mentor.session_formats?.length ? mentor.session_formats : (["video"] as ("video" | "audio")[]);
  const [duration, setDuration] = useState(() => defaultDuration(durations, mentor.default_duration));
  const [format, setFormat] = useState<"video" | "audio">(formats[0]);
  const defaultLen = defaultDuration(durations, mentor.default_duration);
  const [slot, setSlot] = useState<string | null>(null);
  const [topic, setTopic] = useState("");
  const [note, setNote] = useState("");
  const [step, setStep] = useState<"pick" | "review" | "done">("pick");
  const [problem, setProblem] = useState<string | null>(null);
  const tz = myTimeZone();
  const topicOk = topic.trim() === "" || topic.trim().length >= 3;
  const message = mentor.user_id ? () => { onClose(); navigateToMessage(mentor.user_id!); } : undefined;

  const send = () => {
    if (!slot) return;
    setProblem(null);
    book.mutate({ mentorId: mentor.id, startsAt: slot, duration, title: topic.trim() || DEFAULT_TOPIC, agenda: note.trim() || undefined, format }, {
      onSuccess: () => setStep("done"),
      onError: (e) => {
        const text = friendlyError(e);
        // someone else took the time (or the mentor changed their hours): say so, reload the real times and send the person back to pick again
        qc.invalidateQueries({ queryKey: [MK, "slots"] });
        if (/just taken|no longer available|not available|overlaps/i.test(text)) {
          setSlot(null); setStep("pick");
          setProblem("That time was just taken or is no longer available. The times below are up to date. Please choose another.");
        } else setProblem(text);
      },
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-xl overflow-y-auto">
        {step === "done" ? (
          <div className="space-y-4 py-2 text-center" role="status">
            <CheckCircle2 className="mx-auto h-12 w-12 text-success" />
            <DialogHeader className="items-center text-center">
              <DialogTitle>Request sent</DialogTitle>
              <DialogDescription>
                {mentor.name} has been notified. Your session is <strong>pending</strong> until they accept it. You will get a notification when they reply, and it is listed under My Sessions.
              </DialogDescription>
            </DialogHeader>
            {slot && <p className="text-sm text-muted-foreground">{formatWhen(slot, tz)} · {duration} min · {format === "video" ? "Video" : "Audio"} · {tz}</p>}
            <DialogFooter className="sm:justify-center">
              <Button variant="outline" onClick={onClose}>Close</Button>
              <Button asChild><Link to="/dashboard/mentors/sessions" onClick={onClose}>View My Sessions</Link></Button>
            </DialogFooter>
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{step === "review" ? "Review your request" : `Book a session with ${mentor.name}`}</DialogTitle>
              <DialogDescription>
                {step === "review" ? "Check the details. Sending asks the mentor to confirm; nothing is booked until they accept."
                  : "Choose a date and time. The mentor reviews your request and accepts, declines or suggests another time."}
              </DialogDescription>
            </DialogHeader>

            {problem && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{problem}</p>}

            {step === "pick" ? (
              <div className="space-y-4">
                <div className="space-y-1.5"><Label id="bk-len">1. Session length</Label>
                  {durations.length === 1 ? (
                    <p className="rounded-lg border bg-muted/30 px-3 py-2 text-sm" data-testid="single-duration">{mentor.name} offers {durations[0]}-minute sessions.</p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-labelledby="bk-len">
                      {durations.map((d) => (
                        <div key={d} className="flex flex-col items-stretch gap-0.5">
                          <Button type="button" variant={duration === d ? "default" : "outline"} aria-pressed={duration === d} className="h-11" onClick={() => { setDuration(d); setSlot(null); }}>{d} min</Button>
                          {d === defaultLen && <span className="text-center text-[10px] text-muted-foreground">Default</span>}
                        </div>
                      ))}
                    </div>
                  )}</div>
                <div className="space-y-1.5"><Label id="bk-fmt">Format</Label>
                  <div className="flex flex-wrap gap-2" role="group" aria-labelledby="bk-fmt">
                    {formats.map((f) => <Button key={f} type="button" size="sm" variant={format === f ? "default" : "outline"} aria-pressed={format === f} onClick={() => setFormat(f)}>{f === "video" ? <Video className="mr-1 h-4 w-4" /> : <Mic className="mr-1 h-4 w-4" />}{f === "video" ? "Video call" : "Audio only"}</Button>)}
                  </div></div>
                <p className="text-xs font-medium text-muted-foreground">2. Pick a date and a time for a {duration}-minute session</p>
                <SlotPicker mentorId={mentor.id} duration={duration} value={slot} onChange={(v) => { setSlot(v); setProblem(null); }} onMessageMentor={message} />
                <div className="space-y-1"><Label htmlFor="bk-t">Topic (optional)</Label><Input id="bk-t" value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={120} placeholder={`e.g. Review my pitch deck (default: ${DEFAULT_TOPIC})`} />
                  {!topicOk && <p role="alert" className="text-xs text-destructive">Use at least 3 characters, or leave it blank.</p>}</div>
                <div className="space-y-1"><Label htmlFor="bk-a">Message to the mentor (optional)</Label><Textarea id="bk-a" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="What do you want to get out of this session? Any context that helps them prepare." /></div>
                <DialogFooter className="gap-2 sm:gap-0">
                  <Button variant="outline" onClick={onClose}>Cancel</Button>
                  <Button disabled={!slot || !topicOk} onClick={() => setStep("review")}>{slot ? "Review request" : "Choose a time to continue"}</Button>
                </DialogFooter>
              </div>
            ) : (
              <div className="space-y-4">
                <dl className="divide-y rounded-lg border text-sm">
                  {[
                    ["Mentor", mentor.name],
                    ["Date and time", slot ? formatWhen(slot, tz) : ""],
                    ["Time zone", tz],
                    ["Starts", slot ? endTimeLabel(slot, 0, tz) : ""],
                    ["Expected end", slot ? endTimeLabel(slot, duration, tz) : ""],
                    ["Length", `${duration} minutes`],
                    ["Format", format === "video" ? "Video call" : "Audio only"],
                    ["Topic", topic.trim() || DEFAULT_TOPIC],
                    ...(note.trim() ? [["Message", note.trim()]] : []),
                  ].map(([k, v]) => <div key={k} className="flex gap-3 p-3"><dt className="w-28 shrink-0 text-muted-foreground">{k}</dt><dd className="min-w-0 flex-1 whitespace-pre-wrap break-words">{v}</dd></div>)}
                </dl>
                <p className="text-xs text-muted-foreground">Status after sending: <strong>Pending</strong>. The mentor may accept, decline, or suggest another time.</p>
                <DialogFooter className="gap-2 sm:gap-0">
                  <Button variant="outline" onClick={() => setStep("pick")} disabled={book.isPending}>Back</Button>
                  <Button disabled={book.isPending || !slot} onClick={send}>{book.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Send request</Button>
                </DialogFooter>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
