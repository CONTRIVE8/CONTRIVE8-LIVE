import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Loader2, ShieldCheck, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { useAuth } from "@/contexts/AuthContext";
import { decideMfaStep, firstVerifiedTotpFactorId, logSecurityEvent, readMfaLevels, startTotpEnrollment, verifyTotp, type Enrollment, type MfaStep } from "@/lib/adminMfa";

/**
 * Nothing in the admin area is shown (or even requested) until the admin has completed MFA. A first-time admin is walked through
 * enrolling an authenticator app; a returning admin enters a code. The database enforces the same rule, so this is not the only lock.
 */
export function AdminMfaGate({ children }: { children: ReactNode }) {
  const { signOut } = useAuth();
  const [step, setStep] = useState<MfaStep | "loading" | "error">("loading");
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setStep("loading"); setMessage(null); setCode(""); setEnrollment(null); setFactorId(null);
    try {
      const next = decideMfaStep(await readMfaLevels());
      if (next === "enroll") setEnrollment(await startTotpEnrollment());
      if (next === "challenge") setFactorId(await firstVerifiedTotpFactorId());
      if (next !== "allowed") void logSecurityEvent("admin_gate_blocked", { step: next });
      setStep(next);
    } catch {
      setStep("error");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const submit = async (value: string) => {
    const id = step === "enroll" ? enrollment?.factorId : factorId;
    if (!id || busy) return;
    setBusy(true); setMessage(null);
    try {
      const res = await verifyTotp(id, value, step === "enroll" ? "enrol" : "sign-in");
      if (res.ok) {
        // Verify the upgraded session before mounting any privileged UI.
        setEnrollment(null); setCode(""); setFactorId(null);
        setStep(decideMfaStep(await readMfaLevels()) === "allowed" ? "allowed" : "error");
        return;
      }
      setCode(""); setMessage((res as { message: string }).message);
    } catch {
      setEnrollment(null); setCode(""); setFactorId(null); setStep("error");
    } finally {
      setBusy(false);
    }
  };

  if (step === "allowed") return <>{children}</>;

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md rounded-lg border border-border/60 bg-card p-6 sm:p-8 shadow-lg space-y-5" role="region" aria-label="Admin verification">
        {step === "loading" && <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" aria-hidden />Checking your sign-in…</div>}

        {step === "error" && (
          <div className="space-y-4 text-center">
            <ShieldAlert className="mx-auto h-8 w-8 text-destructive" aria-hidden />
            <p className="font-medium">We could not check your two-step verification.</p>
            <p className="text-sm text-muted-foreground">Nothing was changed. Check your connection and try again.</p>
            <Button onClick={() => void load()} className="w-full">Try again</Button>
          </div>
        )}

        {(step === "challenge" || step === "enroll") && (
          <>
            <div className="text-center space-y-2">
              <ShieldCheck className="mx-auto h-8 w-8 text-primary" aria-hidden />
              <h1 className="text-xl font-semibold">{step === "enroll" ? "Set up two-step verification" : "Two-step verification"}</h1>
              <p className="text-sm text-muted-foreground">
                {step === "enroll"
                  ? "Admin accounts must use an authenticator app. Scan the code with Google Authenticator, Microsoft Authenticator, 1Password or similar, then enter the 6-digit code it shows."
                  : "Enter the 6-digit code from your authenticator app to open the admin area."}
              </p>
            </div>

            {step === "enroll" && enrollment && (
              <div className="space-y-3">
                <img src={enrollment.qrSvg.startsWith("data:") ? enrollment.qrSvg : `data:image/svg+xml;utf8,${encodeURIComponent(enrollment.qrSvg)}`} alt="QR code to add CONTRIVE8 to your authenticator app" className="mx-auto h-44 w-44 rounded-lg bg-card p-2" />
                <details className="text-sm text-muted-foreground">
                  <summary className="cursor-pointer">Can't scan? Enter the key manually</summary>
                  <code className="mt-2 block break-all rounded bg-muted px-3 py-2 text-xs select-all">{enrollment.secret}</code>
                </details>
              </div>
            )}

            <div className="flex justify-center">
              <InputOTP maxLength={6} value={code} onChange={(v) => { setCode(v.replace(/\D/g, "")); if (v.length === 6) void submit(v); }} disabled={busy} autoFocus aria-label="6-digit verification code">
                <InputOTPGroup>{[0, 1, 2, 3, 4, 5].map((i) => <InputOTPSlot key={i} index={i} />)}</InputOTPGroup>
              </InputOTP>
            </div>
            {message && <p role="alert" className="text-center text-sm text-destructive">{message}</p>}
            <Button className="w-full" disabled={busy || code.length !== 6} onClick={() => void submit(code)}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : step === "enroll" ? "Turn on and continue" : "Verify"}
            </Button>
            <button type="button" className="mx-auto block text-sm text-muted-foreground underline underline-offset-4" onClick={() => void signOut()}>Sign out</button>
          </>
        )}
      </div>
    </div>
  );
}
