import { useCallback, useEffect, useRef, useState } from "react";
import type { Room } from "livekit-client";
import { Loader2, Mic, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export interface DisplaySettings { mirror: boolean; hideSelf: boolean }
type Lists = { audioinput: MediaDeviceInfo[]; audiooutput: MediaDeviceInfo[]; videoinput: MediaDeviceInfo[] };

/**
 * Settings: pick the microphone, speaker and camera (LiveKit switches the real tracks), test the microphone with a live level, preview the camera,
 * and two display options that only change how YOU see the meeting. Tests and previews open their own short-lived stream and always stop it.
 */
export function MeetingSettingsPanel({ room, audioOnly, display, onDisplay }: { room: Room | null; audioOnly: boolean; display: DisplaySettings; onDisplay: (d: Partial<DisplaySettings>) => void }) {
  const [lists, setLists] = useState<Lists>({ audioinput: [], audiooutput: [], videoinput: [] });
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(async () => {
    const lk = await import("livekit-client");
    const get = (k: MediaDeviceKind) => lk.Room.getLocalDevices(k, false).catch(() => [] as MediaDeviceInfo[]);
    const [a, o, v] = await Promise.all([get("audioinput"), get("audiooutput"), get("videoinput")]);
    setLists({ audioinput: a, audiooutput: o, videoinput: v });
  }, []);
  useEffect(() => { void load(); }, [load]);
  // plugging in or removing a device refreshes the lists
  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md?.addEventListener) return;
    const on = () => { void load(); };
    md.addEventListener("devicechange", on);
    return () => md.removeEventListener("devicechange", on);
  }, [load]);
  const set = async (kind: MediaDeviceKind, id: string) => {
    setProblem(null);
    try { const ok = await room?.switchActiveDevice(kind, id); if (ok === false) setProblem("That device could not be used. It may have been unplugged."); }
    catch { setProblem("That device could not be used. It may have been unplugged."); }
  };
  const currentMic = room?.getActiveDevice("audioinput");
  const currentCam = room?.getActiveDevice("videoinput");

  return (
    <div className="space-y-5 p-3 text-sm" data-testid="meeting-settings">
      <section className="space-y-3" aria-label="Devices">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-white/50">Devices</h3>
        <DeviceSelect label="Microphone" list={lists.audioinput} current={currentMic} onPick={(id) => set("audioinput", id)} />
        <DeviceSelect label="Speaker" list={lists.audiooutput} current={room?.getActiveDevice("audiooutput")} onPick={(id) => set("audiooutput", id)} unsupportedNote="Your browser doesn't let sites choose the speaker." />
        {!audioOnly && <DeviceSelect label="Camera" list={lists.videoinput} current={currentCam} onPick={(id) => set("videoinput", id)} />}
        {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
      </section>

      <MicTest deviceId={currentMic} />
      {!audioOnly && <CameraPreview room={room} deviceId={currentCam} mirror={display.mirror} />}

      <section className="space-y-2" aria-label="Display">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-white/50">Video display</h3>
        {!audioOnly && <label className="flex items-center gap-2 rounded-lg border border-white/10 p-2.5"><input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={display.mirror} onChange={(e) => onDisplay({ mirror: e.target.checked })} />Mirror my video (only for me)</label>}
        <label className="flex items-center gap-2 rounded-lg border border-white/10 p-2.5"><input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={display.hideSelf} onChange={(e) => onDisplay({ hideSelf: e.target.checked })} />Hide my self view (others still see me)</label>
      </section>
    </div>
  );
}

function DeviceSelect({ label, list, current, onPick, unsupportedNote }: { label: string; list: MediaDeviceInfo[]; current?: string; onPick: (id: string) => void; unsupportedNote?: string }) {
  return (
    <div className="space-y-1"><p className="text-xs font-medium text-white/70">{label}</p>
      {list.length === 0 ? <p className="text-xs text-white/50">{unsupportedNote ?? "None found"}</p> : (
        <Select value={current && list.some((d) => d.deviceId === current) ? current : undefined} onValueChange={onPick}>
          <SelectTrigger aria-label={label} className="border-white/20 bg-white/5 text-white"><SelectValue placeholder="Default" /></SelectTrigger>
          <SelectContent>{list.map((d, i) => <SelectItem key={d.deviceId || i} value={d.deviceId || `d${i}`}>{d.label || `${label} ${i + 1}`}</SelectItem>)}</SelectContent>
        </Select>
      )}
    </div>
  );
}

/** A live level meter from the selected microphone. Nothing is recorded or sent anywhere; the stream is closed when the test stops or the panel closes. */
function MicTest({ deviceId }: { deviceId?: string }) {
  const [on, setOn] = useState(false);
  const [level, setLevel] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | null = null, ctx: AudioContext | null = null, raf = 0, dead = false;
    setStarting(true); setErr(null);
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true });
        if (dead) { stream.getTracks().forEach((t) => t.stop()); return; }
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) throw new Error("no audio");
        ctx = new AC();
        const an = ctx.createAnalyser(); an.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(an);
        const buf = new Uint8Array(an.fftSize);
        const tick = () => {
          an.getByteTimeDomainData(buf);
          let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
          setLevel(Math.min(100, Math.round((peak / 128) * 140)));
          raf = requestAnimationFrame(tick);
        };
        setStarting(false); tick();
      } catch {
        setStarting(false); setOn(false);
        setErr("Couldn't open the microphone. Allow access in your browser, or pick another microphone.");
      }
    })();
    return () => { dead = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); void ctx?.close().catch(() => {}); setLevel(0); };
  }, [on, deviceId]);
  return (
    <section className="space-y-2" aria-label="Microphone test">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-white/50">Microphone test</h3>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" className="border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white" onClick={() => setOn((v) => !v)} aria-pressed={on}>
          {starting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Mic className="mr-1.5 h-4 w-4" />}{on ? "Stop test" : "Test microphone"}
        </Button>
        <div role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={level} className="h-2 flex-1 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-success/30 transition-[width] duration-75" style={{ width: `${level}%` }} />
        </div>
      </div>
      <p className="text-xs text-white/50">{on ? "Say something: the bar should move. This is only for you." : "Checks that your microphone picks up sound. Nothing is recorded."}</p>
      {err && <p role="alert" className="text-xs text-destructive">{err}</p>}
    </section>
  );
}

/** The camera as you look to others. Uses the camera that is already on in the meeting when there is one; otherwise opens a temporary preview. */
function CameraPreview({ room, deviceId, mirror }: { room: Room | null; deviceId?: string; mirror: boolean }) {
  const [on, setOn] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!on) return;
    const el = ref.current; if (!el) return;
    let stream: MediaStream | null = null, dead = false, detach: (() => void) | null = null;
    (async () => {
      setErr(null);
      const lk = await import("livekit-client");
      const live = room?.localParticipant.getTrackPublication(lk.Track.Source.Camera)?.track;
      if (live && room?.localParticipant.isCameraEnabled) { live.attach(el); detach = () => { live.detach(el); }; return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId } } : true });
        if (dead) { stream.getTracks().forEach((t) => t.stop()); return; }
        el.srcObject = stream; await el.play().catch(() => {});
      } catch { setOn(false); setErr("Couldn't open the camera. Allow access in your browser, or pick another camera."); }
    })();
    return () => { dead = true; detach?.(); stream?.getTracks().forEach((t) => t.stop()); if (el) el.srcObject = null; };
  }, [on, room, deviceId]);
  return (
    <section className="space-y-2" aria-label="Camera preview">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-white/50">Camera preview</h3>
      <Button type="button" size="sm" variant="outline" className="border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white" onClick={() => setOn((v) => !v)} aria-pressed={on}>
        <Video className="mr-1.5 h-4 w-4" />{on ? "Stop preview" : "Preview camera"}
      </Button>
      {on && <video ref={ref} autoPlay playsInline muted aria-label="Your camera preview" className={`aspect-video w-full rounded-md border border-white/10 bg-black object-cover ${mirror ? "-scale-x-100" : ""}`} />}
      {err && <p role="alert" className="text-xs text-destructive">{err}</p>}
    </section>
  );
}
