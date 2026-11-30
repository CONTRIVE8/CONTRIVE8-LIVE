import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { probeImage } from "@/lib/imageProbe";
import { computeProfileCompletion, isOwnUpload, isValidPhotoUrl, type ProfileCompletion } from "@/lib/profileCompletion";

export type PhotoCheck = "idle" | "checking" | "ok" | "broken";

/** Does the saved photo address load? Idle when there is nothing to check. */
export function usePhotoCheck(url: string | null | undefined): PhotoCheck {
  const [state, setState] = useState<{ url: string | null; result: PhotoCheck }>({ url: null, result: "idle" });
  useEffect(() => {
    if (!url) { setState({ url: null, result: "idle" }); return; }
    let cancelled = false;
    setState({ url, result: "checking" });
    probeImage(url).then((r) => { if (!cancelled) setState({ url, result: r }); });
    return () => { cancelled = true; };
  }, [url]);
  // the very first render for a new address is "checking", never a stale answer for the previous one
  return url ? (state.url === url ? state.result : "checking") : "idle";
}

export interface ProfileCompletionState extends ProfileCompletion {
  /** the photo address looks valid but we are still waiting to learn whether it loads (only for photos not uploaded here) */
  checking: boolean;
  photoBroken: boolean;
}

/**
 * The signed-in user's profile completion, computed from the profile row that was loaded from the database for THIS
 * account (never from localStorage / sessionStorage). It updates the moment a field is saved.
 */
export function useProfileCompletion(): ProfileCompletionState {
  const { profile } = useAuth();
  const url = profile?.avatar_url ?? null;
  const formatOk = isValidPhotoUrl(url);
  const check = usePhotoCheck(formatOk ? url : null);
  const photoBroken = check === "broken";
  const completion = computeProfileCompletion(profile, { photoBroken });
  // Photos uploaded through CONTRIVE8 are trusted immediately (and checked quietly); a photo from elsewhere, such as a
  // sign-in provider's picture, is worth waiting a moment for, because those links do expire.
  const checking = formatOk && check === "checking" && !isOwnUpload(url);
  return { ...completion, checking, photoBroken };
}
