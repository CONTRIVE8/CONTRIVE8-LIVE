import { useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { appBaseUrl } from "@/lib/appUrl";
import { verifyCurrentPassword } from "@/lib/verifyPassword";
import { readFunctionError } from "@/lib/errors";
import { DELETE_PHRASE, canConfirmDelete, describeAuthError, validateEmailChange, validatePasswordChange } from "@/lib/settingsRules";

export type Status = "idle" | "loading" | "success" | "error";
export interface Outcome { ok: boolean; message: string }

/** Everyone who signed up with an email + password has an "email" identity; people who only use Google/etc. have no password to check. */
export function hasPasswordLogin(user: { app_metadata?: { providers?: string[]; provider?: string } } | null | undefined): boolean {
  const p = user?.app_metadata?.providers ?? (user?.app_metadata?.provider ? [user.app_metadata.provider] : []);
  return p.includes("email");
}

/** Change email, change password and delete account. Each one blocks double-submits and reports a plain-language result. */
export function useAccountActions() {
  const { user, signOut } = useAuth();
  const busy = useRef(false);
  const [status, setStatus] = useState<{ email: Status; password: Status; remove: Status }>({ email: "idle", password: "idle", remove: "idle" });
  const set = (k: "email" | "password" | "remove", v: Status) => setStatus((s) => ({ ...s, [k]: v }));
  const needsPassword = hasPasswordLogin(user);
  const currentEmail = user?.email ?? "";

  async function guarded(kind: "email" | "password" | "remove", run: () => Promise<Outcome>): Promise<Outcome> {
    if (busy.current) return { ok: false, message: "Please wait, we're still working on your last request." };
    busy.current = true; set(kind, "loading");
    try { const r = await run(); set(kind, r.ok ? "success" : "error"); return r; }
    catch (e) { if (import.meta.env?.DEV) console.error(`[account:${kind}]`, e); set(kind, "error"); return { ok: false, message: describeAuthError(e) }; }
    finally { busy.current = false; }
  }

  const changeEmail = (i: { newEmail: string; confirmEmail: string; password: string }) => guarded("email", async () => {
    const problem = validateEmailChange({ currentEmail, newEmail: i.newEmail, confirmEmail: i.confirmEmail, password: i.password, needsPassword });
    if (problem) return { ok: false, message: problem };
    if (needsPassword) {
      const v = await verifyCurrentPassword(currentEmail, i.password);
      if ("error" in v) return { ok: false, message: describeAuthError(v.error) };
    }
    const { error } = await supabase.auth.updateUser({ email: i.newEmail.trim().toLowerCase() }, { emailRedirectTo: `${appBaseUrl()}/dashboard/settings` });
    if (error) return { ok: false, message: describeAuthError(error) };
    return { ok: true, message: "Check your inbox. We sent a confirmation link; your email changes once you confirm it (you may also get a message at your old address)." };
  });

  const changePassword = (i: { current: string; next: string; confirm: string }) => guarded("password", async () => {
    const problem = validatePasswordChange(i);
    if (problem) return { ok: false, message: problem };
    const v = await verifyCurrentPassword(currentEmail, i.current);
    if ("error" in v) return { ok: false, message: describeAuthError(v.error) };
    const { error } = await supabase.auth.updateUser({ password: i.next });
    if (error) return { ok: false, message: describeAuthError(error) };
    return { ok: true, message: "Your password was updated." };
  });

  const deleteAccount = (typed: string) => guarded("remove", async () => {
    if (!canConfirmDelete(typed)) return { ok: false, message: `Type ${DELETE_PHRASE} to confirm.` };
    const { error } = await supabase.functions.invoke("delete-account", { body: { confirm: DELETE_PHRASE } });
    if (error) return { ok: false, message: await readFunctionError(error, "We couldn't delete your account. Please try again.") };
    await signOut().catch(() => undefined);
    return { ok: true, message: "Your account was deleted." };
  });

  return { status, needsPassword, currentEmail, changeEmail, changePassword, deleteAccount };
}
