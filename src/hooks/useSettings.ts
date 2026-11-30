import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { describeSaveError } from "@/lib/errors";
import {
  DEFAULT_APPEARANCE, DEFAULT_NOTIFICATION_PREFS, DEFAULT_PRIVACY, normalizeAppearance,
  type AppearanceSettings, type NotificationPrefs, type PrivacySettings,
} from "@/lib/settingsRules";

// These tables are newer than the generated database types; an untyped handle keeps this working before and after you regenerate them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => supabase as any;

type Cached<T> = { value: T; saved: boolean };
type Table = "notification_preferences" | "privacy_settings" | "appearance_settings";

/**
 * One person's settings row: read it (falling back to defaults when none is saved yet) and save changes.
 * A change shows on screen straight away and is put back, with a plain message, if the database refuses it.
 * The row's owner is ALWAYS the signed-in user (and the database enforces it too); the browser's id is never trusted.
 */
function useOwnSettings<T extends object>(table: Table, defaults: T, normalize?: (row: unknown) => T) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const key = [table, user?.id] as const;
  const [justSaved, setJustSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  const q = useQuery({
    queryKey: key,
    enabled: !!user,
    staleTime: 60_000,
    queryFn: async (): Promise<Cached<T>> => {
      const { data, error } = await db().from(table).select("*").eq("user_id", user!.id).maybeSingle();
      if (error) throw error;
      return { value: normalize ? normalize(data) : ({ ...defaults, ...(data ?? {}) } as T), saved: !!data };
    },
  });

  const m = useMutation({
    mutationFn: async (patch: Partial<T>) => {
      if (!user) throw new Error("Please sign in again.");
      const { error } = await db().from(table).upsert({ user_id: user.id, ...patch }, { onConflict: "user_id" });
      if (error) throw error;
    },
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<Cached<T>>(key);
      qc.setQueryData<Cached<T>>(key, { value: { ...(prev?.value ?? defaults), ...patch }, saved: true });
      return { prev };
    },
    onError: (e, _patch, ctx) => {
      qc.setQueryData(key, ctx?.prev);
      if (import.meta.env?.DEV) console.error(`[settings:${table}] save failed`, e);
      toast({ variant: "destructive", title: "Couldn't save that setting", description: describeSaveError(e) });
    },
    onSuccess: () => {
      setJustSaved(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setJustSaved(false), 1800);
    },
  });

  const save = useCallback((patch: Partial<T>) => m.mutateAsync(patch).catch(() => undefined), [m.mutateAsync]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    settings: q.data?.value ?? defaults,
    /** false until the person has saved something (so defaults never overwrite what they already use) */
    saved: q.data?.saved ?? false,
    isLoading: q.isLoading,
    isError: q.isError,
    retry: () => void q.refetch(),
    save,
    saving: m.isPending,
    justSaved,
  };
}

export const useNotificationPrefs = () => useOwnSettings<NotificationPrefs>("notification_preferences", DEFAULT_NOTIFICATION_PREFS);
export const usePrivacySettings = () => useOwnSettings<PrivacySettings>("privacy_settings", DEFAULT_PRIVACY);
export const useAppearanceSettings = () => useOwnSettings<AppearanceSettings>("appearance_settings", DEFAULT_APPEARANCE, (row) => normalizeAppearance(row));
