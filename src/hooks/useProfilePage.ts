import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useConnections } from "@/hooks/useConnections";
import { ConnectionState, asConnectionState, parseHandle } from "@/lib/profileRules";
import { PROFILE_IMAGE_BUCKET, ProfileImageDeps, ProfileImageKind, storagePathFromPublicUrl, uploadProfileImage } from "@/lib/profileImage";
import { uploadToSignedUrlWithProgress } from "@/lib/uploadWithProgress";

type ProfileUpdates = Parameters<ReturnType<typeof useAuth>["updateProfile"]>[0];

export interface ProfileData {
  id: string;
  full_name: string | null;
  username: string | null;
  avatar_url: string | null;
  cover_url: string | null;
  headline: string | null;
  profile_visibility: string;
  is_verified: boolean | null;
  is_mentor: boolean | null;
  is_talent: boolean | null;
  created_at: string | null;
  /** False only for a PRIVATE profile viewed by someone who isn't connected. */
  can_view_content: boolean;
  bio: string | null;
  location: string | null;
  education: string | null;
  college: string | null;
  branch: string | null;
  skills: string[] | null;
  interests: string[] | null;
  tech_stack: string[] | null;
  website: string | null;
  linkedin_url: string | null;
  github_url: string | null;
  twitter_url: string | null;
  portfolio_url: string | null;
}

/**
 * One profile, whoever is looking. No handle = your own profile.
 * Goes through the public get_profile() query, which never returns email or
 * phone and withholds content of a private profile from non-connections.
 */
export function useProfileData(handle?: string) {
  // While sign-in is still resolving there is no "you" yet: stay in the loading state instead of flashing "not found".
  const { user, isLoading: authLoading } = useAuth();
  const parsed = handle ? parseHandle(handle) : user ? { id: user.id } : null;
  const invalid = !!handle && !parsed;
  const key = parsed?.id ?? parsed?.username ?? "";

  const query = useQuery({
    queryKey: ["profile-page", key],
    enabled: !!parsed,
    queryFn: async (): Promise<ProfileData | null> => {
      const args = parsed?.id ? { _id: parsed.id } : { _username: parsed?.username };
      const { data, error } = await supabase.rpc("get_profile", args);
      if (error) throw error;
      return ((data ?? [])[0] as ProfileData | undefined) ?? null;
    },
  });

  return {
    profile: query.data ?? null,
    isLoading: authLoading || (!!parsed && query.isLoading),
    isError: query.isError,
    notFound: invalid || (query.isSuccess && !query.data),
    refetch: query.refetch,
  };
}

/** Thrown when the request/connection row to act on can't be found. Everything else is toasted by the existing connection mutations. */
export class RequestLookupError extends Error {}

/** `connections` is null when the person turned "Show my connections" off - the database withholds the number from everyone but them. */
export interface ProfileCounts { posts: number; connections: number | null }

/** Posts and Connections, straight from the database and counted as THIS viewer sees them. */
export function useProfileCounts(profileId?: string) {
  return useQuery({
    queryKey: ["profile-counts", profileId],
    enabled: !!profileId,
    queryFn: async (): Promise<ProfileCounts> => {
      const { data, error } = await supabase.rpc("profile_counts", { _user: profileId as string });
      if (error) throw error;
      const row = (data ?? [])[0];
      return { posts: Number(row?.posts ?? 0), connections: row && row.connections == null ? null : Number(row?.connections ?? 0) };
    },
  });
}

/** Connect / Accept / Ignore / Cancel / Disconnect for one person, reusing the existing connection mutations. */
export function useConnectionActions(profileId: string | undefined, isOwner: boolean) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { sendRequest, acceptRequest, declineRequest, cancelRequest, removeConnection } = useConnections();

  const stateQuery = useQuery({
    queryKey: ["connection-state", profileId],
    enabled: !!profileId && !!user && !isOwner,
    queryFn: async (): Promise<ConnectionState> => {
      const { data, error } = await supabase.rpc("connection_state", { _other: profileId as string });
      if (error) throw error;
      return asConnectionState(data);
    },
  });

  const refresh = () => {
    for (const k of ["connection-state", "profile-counts", "connection-list", "connections", "connection-requests"]) {
      queryClient.invalidateQueries({ queryKey: [k] });
    }
  };

  // Look the row up when needed rather than trusting a list that may not have loaded yet.
  const pendingRequestId = async (senderId: string, receiverId: string) => {
    const { data, error } = await supabase.from("connection_requests").select("id")
      .eq("sender_id", senderId).eq("receiver_id", receiverId).eq("status", "pending").maybeSingle();
    if (error) throw error;
    if (!data) throw new RequestLookupError("That request is no longer pending.");
    return data.id;
  };

  const run = (fn: () => Promise<unknown>) => async () => { await fn(); refresh(); };

  return {
    state: (isOwner ? "SELF" : stateQuery.data ?? "NONE") as ConnectionState,
    isLoading: stateQuery.isLoading,
    isBusy: [sendRequest, acceptRequest, declineRequest, cancelRequest, removeConnection].some((m) => m.isPending),
    send: run(() => sendRequest.mutateAsync({ userId: profileId as string })),
    accept: run(async () => acceptRequest.mutateAsync(await pendingRequestId(profileId as string, user!.id))),
    ignore: run(async () => declineRequest.mutateAsync(await pendingRequestId(profileId as string, user!.id))),
    cancel: run(async () => cancelRequest.mutateAsync(await pendingRequestId(user!.id, profileId as string))),
    disconnect: run(async () => {
      const { data, error } = await supabase.from("connections").select("id")
        .or(`and(user_a.eq.${user!.id},user_b.eq.${profileId}),and(user_a.eq.${profileId},user_b.eq.${user!.id})`).maybeSingle();
      if (error) throw error;
      if (!data) throw new RequestLookupError("You are no longer connected.");
      await removeConnection.mutateAsync(data.id);
    }),
  };
}

const PAGE = 30;
export interface ListedConnection { id: string; full_name: string | null; username: string | null; avatar_url: string | null; headline: string | null }

/** The people a profile is connected to (identity fields only), paginated. */
export function useConnectionList(profileId: string | undefined, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ["connection-list", profileId],
    enabled: enabled && !!profileId,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await supabase.rpc("list_connections", { _user: profileId as string, _limit: PAGE, _offset: pageParam });
      if (error) throw error;
      return (data ?? []) as ListedConnection[];
    },
    getNextPageParam: (last, all) => (last.length === PAGE ? all.length * PAGE : undefined),
  });
}

/**
 * Change or remove YOUR OWN profile photo or cover. Writes only into your own
 * folder of the existing avatars bucket and only to your own profile row
 * (updateProfile uses the signed-in user, never an id supplied by the page).
 */
export function useProfileImage(kind: ProfileImageKind) {
  const { user, profile, updateProfile } = useAuth();
  const queryClient = useQueryClient();
  const column = kind === "cover" ? "cover_url" : "avatar_url";
  const previousUrl = (profile as unknown as Record<string, string | null> | null)?.[column] ?? null;
  const bucket = () => supabase.storage.from(PROFILE_IMAGE_BUCKET);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["profile-page"] });

  const deps: ProfileImageDeps = {
    createSignedUploadUrl: async (path) => {
      const { data, error } = await bucket().createSignedUploadUrl(path);
      return { signedUrl: data?.signedUrl, error };
    },
    getPublicUrl: (path) => bucket().getPublicUrl(path).data.publicUrl,
    remove: (paths) => bucket().remove(paths),
    authHeaders: async () => {
      const { data } = await supabase.auth.getSession();
      const apikey = (supabase as unknown as { supabaseKey?: string }).supabaseKey;
      const headers: Record<string, string> = {};
      if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
      if (apikey) headers.apikey = apikey;
      return headers;
    },
    upload: uploadToSignedUrlWithProgress,
    saveUrl: (url) => updateProfile({ [column]: url } as ProfileUpdates),
  };

  return {
    hasImage: !!previousUrl,
    currentUrl: previousUrl,
    start: (file: File, onProgress?: (fraction: number) => void) => {
      if (!user) throw new Error("Not signed in");
      const upload = uploadProfileImage(deps, { userId: user.id, file, kind, previousUrl, onProgress });
      return { abort: upload.abort, promise: upload.promise.then((r) => { refresh(); return r; }) };
    },
    /** Remove it and fall back to the default (initial / purple gradient). */
    clear: async () => {
      const { error } = await updateProfile({ [column]: null } as ProfileUpdates);
      if (error) throw error;
      const old = storagePathFromPublicUrl(previousUrl);
      if (old && user && old.startsWith(`${user.id}/`)) await bucket().remove([old]).catch(() => undefined);
      refresh();
    },
  };
}

/** Report someone else's profile through the existing moderation table. */
export function useReportProfile() {
  const { user } = useAuth();
  return useMutation({
    mutationFn: async ({ profileId, reason, details }: { profileId: string; reason: string; details?: string }) => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase.from("content_reports").insert({
        reporter_id: user.id, content_type: "profile", content_id: profileId, reason, description: details?.trim() || null,
      });
      if (error) {
        // A person can have one OPEN report per profile (the database enforces it).
        if ((error as { code?: string }).code === "23505") throw new Error("You've already reported this profile. Our team is reviewing it.");
        throw error;
      }
    },
  });
}
