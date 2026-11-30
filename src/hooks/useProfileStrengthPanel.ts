import { useCallback, useEffect, useState } from "react";

/** Whether the owner's Profile strength panel is open. Remembered per account on this device, so a refresh keeps it. */
export const STRENGTH_DEFAULT_OPEN = false;
export const strengthStorageKey = (userId: string) => `contriver:profile-strength-open:${userId}`;

function read(userId?: string): boolean {
  if (!userId) return STRENGTH_DEFAULT_OPEN;
  try {
    const v = window.localStorage.getItem(strengthStorageKey(userId));
    return v === "1" ? true : v === "0" ? false : STRENGTH_DEFAULT_OPEN;
  } catch { return STRENGTH_DEFAULT_OPEN; } // storage blocked (private mode): just don't remember
}

export function useProfileStrengthPanel(userId?: string) {
  const [open, setOpenState] = useState<boolean>(() => read(userId));
  useEffect(() => { setOpenState(read(userId)); }, [userId]);
  const setOpen = useCallback((next: boolean | ((cur: boolean) => boolean)) => {
    setOpenState((cur) => {
      const value = typeof next === "function" ? next(cur) : next;
      try { if (userId) window.localStorage.setItem(strengthStorageKey(userId), value ? "1" : "0"); } catch { /* not remembered */ }
      return value;
    });
  }, [userId]);
  const toggle = useCallback(() => setOpen((cur) => !cur), [setOpen]);
  return { open, setOpen, toggle };
}
