import { clearAllDrafts } from "@/lib/feedbackDraft";
import { takeCaptchaToken } from "@/lib/captcha";
import React, { useCallback, createContext, useContext, useEffect, useState } from "react";
import { User, Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useNavigate } from "react-router-dom";

type AppRole = "admin" | "student" | "innovator" | "startup" | "mentor" | "investor";

interface Profile {
  cover_url?: string | null;
  skills?: string[] | null;
  interests?: string[] | null;
  tech_stack?: string[] | null;
  portfolio_url?: string | null;
  github_url?: string | null;
  headline?: string | null;
  education?: string | null;
  college?: string | null;
  branch?: string | null;
  profile_visibility?: string;
  id: string;
  email: string;
  full_name: string | null;
  username: string | null;
  avatar_url: string | null;
  bio: string | null;
  location: string | null;
  website: string | null;
  linkedin_url: string | null;
  twitter_url: string | null;
  phone: string | null;
  is_verified: boolean;
  is_onboarded: boolean;
  created_at: string;
  updated_at: string;
}

interface AuthContextType {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  role: AppRole | null;
  isLoading: boolean;
  /**
   * True once the signed-in account's profile AND role have finished loading (successfully or not). `isLoading` only covers the
   * session check: it turns false while the profile and role are still on their way, so route guards must wait for this instead.
   */
  isProfileReady: boolean;
  /** True when the signed-in account's role could not be read (network or database error). A guard must offer a retry, never treat it as "not allowed". */
  roleLoadFailed: boolean;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signUp: (email: string, password: string, fullName?: string, username?: string) => Promise<{ error: Error | null }>;
  checkUsernameAvailable: (username: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  refreshAuth: () => Promise<void>;
  updateProfile: (updates: Partial<Profile>) => Promise<{ error: Error | null }>;
  updateRole: (newRole: AppRole) => Promise<{ error: Error | null }>;
  resetPassword: (email: string) => Promise<{ error: Error | null }>;
  updatePassword: (newPassword: string) => Promise<{ error: Error | null }>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [role, setRole] = useState<AppRole | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [readyFor, setReadyFor] = useState<string | null>(null); // the user id whose profile + role have finished loading
  const [roleLoadFailed, setRoleLoadFailed] = useState(false);

  /** Asks the database to complete THIS signed-in account (profile row and everyday default role) if either is missing. It never
   *  changes an existing role or profile and cannot act for anyone else. Returns false when the call itself failed. */
  const ensureMyAccount = useCallback(async (): Promise<boolean> => {
    try {
      const { error } = await (supabase as unknown as { rpc: (n: string) => Promise<{ error: Error | null }> }).rpc("ensure_my_account");
      return !error;
    } catch { return false; }
  }, []);

  // `signInEmail` is the sign-in account's own email (from the session), used only if there is no
  // contact record yet. Your email and phone are read from the protected profile_private table: that
  // table only ever returns YOUR row (the database refuses everyone else), and they are no longer
  // columns of the public profile at all.
  const fetchProfile = useCallback(async (userId: string, signInEmail?: string | null): Promise<boolean> => {
    const read = async () => {
      const [account, priv] = await Promise.all([
        supabase.from("profiles").select("*").eq("id", userId).single(),
        supabase.from("profile_private").select("email, phone").eq("id", userId).maybeSingle(),
      ]);
      return { account, contact: priv as { data: { email?: string | null; phone?: string | null } | null } };
    };
    const first = await read();
    let { data, error } = first.account;
    let contact = first.contact;
    // An older account can be missing its profile row ("no rows", PGRST116). Ask the database (which only ever acts for the
    // signed-in user) to create it once, then read again. A real error (network, policy) is NOT treated as a missing profile.
    if (error && (error as { code?: string }).code === "PGRST116" && (await ensureMyAccount())) {
      const again = await read();
      ({ data, error } = again.account);
      contact = again.contact;
    }

    if (!error && data) {
      if (data.is_banned) {
        // Banned user — sign out immediately
        await supabase.auth.signOut();
        setUser(null);
        setSession(null);
        setProfile(null);
        setRole(null);
        return false; // indicates banned
      }
      setProfile({
        ...(data as unknown as Profile),
        email: contact.data?.email ?? signInEmail ?? "",
        phone: contact.data?.phone ?? null,
      });
    }
    return true;
  }, [ensureMyAccount]);

  // A person can hold several roles (a mentor is also a normal user). The most powerful one decides
  // where they land: admin > mentor > everything else (oldest first among the rest).
  const fetchRole = useCallback(async (userId: string) => {
    const read = () => supabase.from("user_roles").select("role, assigned_at").eq("user_id", userId).order("assigned_at", { ascending: true });
    let { data, error } = await read();
    // one quiet retry for a transient failure, so a network blip is not mistaken for "no permission"
    if (error) { await new Promise((r) => setTimeout(r, 400)); ({ data, error } = await read()); }
    if (error) { setRoleLoadFailed(true); return; }
    // an account with no role row at all (older sign-ups): let the database give it the everyday default, then read again
    if (!data || data.length === 0) {
      if (await ensureMyAccount()) ({ data, error } = await read());
      if (error) { setRoleLoadFailed(true); return; }
    }
    setRoleLoadFailed(false);
    if (data && data.length > 0) {
      const roles = data.map((r) => r.role as AppRole);
      setRole(roles.includes("admin") ? "admin" : roles.includes("mentor") ? "mentor" : roles[0]);
    }
  }, [ensureMyAccount]);

  /** Loads the account's profile and role together, and ALWAYS marks it ready afterwards (even on failure), so a guard never spins forever. */
  const loadAccount = useCallback(async (userId: string, signInEmail?: string | null) => {
    try { await Promise.all([fetchProfile(userId, signInEmail), fetchRole(userId)]); }
    catch { /* the profile stays null; the route guard shows a retry screen */ }
    finally { setReadyFor(userId); }
  }, [fetchProfile, fetchRole]);

  useEffect(() => {
    // Set up auth state listener FIRST
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setSession(session);
        setUser(session?.user ?? null);

        // Defer Supabase calls with setTimeout to prevent deadlocks
        if (session?.user) {
          setTimeout(() => { void loadAccount(session.user.id, session.user.email); }, 0);
        } else {
          setProfile(null);
          setRole(null);
          setRoleLoadFailed(false);
        }

        if (event === "SIGNED_OUT") {
          setProfile(null);
          setRole(null);
        }

        setIsLoading(false);
      }
    );

    // THEN check for existing session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setUser(session?.user ?? null);

      if (session?.user) {
        void loadAccount(session.user.id, session.user.email);
      }
      setIsLoading(false);
    });

    return () => subscription.unsubscribe();
  }, [loadAccount]);

  const signIn = async (email: string, password: string) => {
    try {
      const captchaToken = takeCaptchaToken();
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
        ...(captchaToken ? { options: { captchaToken } } : {}),
      });
      return { error: error as Error | null };
    } catch (err) {
      return { error: new Error("Network error. Please check your connection and try again.") };
    }
  };

  const signUp = async (email: string, password: string, fullName?: string, username?: string) => {
    try {
      const redirectUrl = `${window.location.origin}/auth`;   // the verification link lands here; /auth handles expired links and signed-in people

      const captchaToken = takeCaptchaToken();
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          ...(captchaToken ? { captchaToken } : {}),
          emailRedirectTo: redirectUrl,
          data: {
            full_name: fullName,
            username: username?.toLowerCase().trim(),
          },
        },
      });
      return { error: error as Error | null };
    } catch (err) {
      return { error: new Error("Network error. Please check your connection and try again.") };
    }
  };

  // Frontend check only speeds up feedback while typing - the database
  // (unique index + is_username_available) is the real source of truth
  // and is checked again at signup/update time regardless of this result.
  const checkUsernameAvailable = useCallback(async (username: string): Promise<boolean> => {
    const { data, error } = await supabase.rpc("is_username_available", {
      check_username: username,
    });
    if (error) return false;
    return !!data;
  }, []);

  const signOut = async () => {
    clearAllDrafts();
    await supabase.auth.signOut();
    setUser(null);
    setSession(null);
    setProfile(null);
    setRole(null);
  };

  // A role can change while the app is open (a mentor application is approved). When the person comes back to the tab, ask once.
  useEffect(() => {
    if (!user) return;
    const onVisible = () => { if (document.visibilityState === "visible") void fetchRole(user.id); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [user, fetchRole]);

  const refreshAuth = async () => {
    const { data: { session: currentSession } } = await supabase.auth.getSession();
    if (currentSession?.user) {
      await loadAccount(currentSession.user.id, currentSession.user.email);
    }
  };

  const updateProfile = async (updates: Partial<Profile>) => {
    if (!user) return { error: new Error("Not authenticated") };

    // Email and phone are private and live in profile_private, not on the public profile.
    // The email can only ever change through the sign-in account, so it is never written here.
    const publicUpdates: Partial<Profile> = { ...updates };
    delete publicUpdates.email;
    delete publicUpdates.phone;

    let error: Error | null = null;
    if (Object.keys(publicUpdates).length > 0) {
      const res = await supabase.from("profiles").update(publicUpdates).eq("id", user.id);
      error = res.error as Error | null;
    }
    if (!error && updates.phone !== undefined) {
      // Not an upsert: that also tries to write the id column, which the database (rightly) refuses, so EVERY save used to fail.
      // set_my_phone() saves only this person's own phone, validated, in one step.
      const res = await (supabase as unknown as { rpc: (n: string, a: object) => Promise<{ error: Error | null }> }).rpc("set_my_phone", { _phone: updates.phone ?? "" });
      error = res.error;
    }

    if (!error) {
      setProfile((prev) => (prev ? { ...prev, ...publicUpdates, ...(updates.phone !== undefined ? { phone: updates.phone } : {}) } : null));
    }

    return { error };
  };

  const updateRole = async (newRole: AppRole) => {
    if (!user) return { error: new Error("Not authenticated") };

    // Choosing a role goes through a database function that only accepts the everyday roles (student, innovator, startup,
    // investor). The browser can no longer write the roles table, so nobody can pick "admin" or "mentor" for themselves.
    // Mentor is never self-assigned: someone who says they want to mentor starts as a student and applies for approval.
    const baseRole: AppRole = newRole === "mentor" || newRole === "admin" ? "student" : newRole;
    const { error } = await (supabase as unknown as { rpc: (n: string, a: object) => Promise<{ error: Error | null }> }).rpc("set_my_base_role", { _role: baseRole });

    if (!error) {
      setRole(baseRole);
      // Also mark as onboarded
      await supabase
        .from("profiles")
        .update({ is_onboarded: true })
        .eq("id", user.id);
      setProfile((prev) => (prev ? { ...prev, is_onboarded: true } : null));
    }

    return { error: (error as Error | null) ?? null };
  };

  const resetPassword = async (email: string) => {
    const redirectUrl = `${window.location.origin}/auth?mode=reset`;

    const captchaToken = takeCaptchaToken();
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: redirectUrl,
      ...(captchaToken ? { captchaToken } : {}),
    });
    return { error: error as Error | null };
  };

  const updatePassword = async (newPassword: string) => {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    return { error: error as Error | null };
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        profile,
        role,
        isLoading,
        isProfileReady: !user || readyFor === user.id,
        roleLoadFailed,
        signIn,
        signUp,
        signOut,
        refreshAuth,
        updateProfile,
        updateRole,
        resetPassword,
        updatePassword,
        checkUsernameAvailable,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
