import { Loader2, MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CaptchaWidget } from "@/components/auth/CaptchaWidget";
import { useResendVerification } from "@/hooks/useResendVerification";

/** Shown instead of the app until the e-mail address is verified. Nothing behind the sign-in is reachable from here. */
export function VerifyEmailPending({ email, onSignOut, problem }: { email: string; onSignOut?: () => void; problem?: string | null }) {
  const { resend, busy, seconds, message } = useResendVerification(email);
  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-4">
      <div role="region" aria-label="Verify your email" className="w-full max-w-md rounded-lg border border-border/60 bg-card p-6 sm:p-8 text-center space-y-4 shadow-lg">
        <MailCheck className="mx-auto h-10 w-10 text-primary" aria-hidden />
        <h1 className="text-xl font-semibold">Verify your email</h1>
        <p className="text-sm text-muted-foreground">
          We sent a verification link to <span className="font-medium text-foreground break-all">{email}</span>. Open it to finish setting up your account, then come back and sign in.
        </p>
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        <CaptchaWidget />
        <Button className="w-full" onClick={() => void resend()} disabled={busy || seconds > 0}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : seconds > 0 ? `Send again in ${seconds}s` : "Send the email again"}
        </Button>
        {message && <p role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-muted-foreground" : "text-destructive"}`}>{message.text}</p>}
        {onSignOut && <button type="button" onClick={onSignOut} className="text-sm text-muted-foreground underline underline-offset-4">Use a different account</button>}
      </div>
    </main>
  );
}
