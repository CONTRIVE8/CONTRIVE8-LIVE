/** Day separators for the message list ("Today", "Yesterday", "Mon, 3 Oct"). */

export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  );
}

export function dayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (isSameDay(d, now)) return "Today";

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(d, yesterday)) return "Yesterday";

  const sameYear = d.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat("en-GB", {
    weekday: sameYear ? "short" : undefined,
    day: "numeric",
    month: "short",
    year: sameYear ? undefined : "numeric",
  }).format(d);
}

/** True when `current` starts a new day relative to `previous` (or has none). */
export function startsNewDay(previousIso: string | undefined, currentIso: string): boolean {
  if (!previousIso) return true;
  return !isSameDay(new Date(previousIso), new Date(currentIso));
}
