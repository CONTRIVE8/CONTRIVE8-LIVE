import { sortRules, type AvailabilityRule } from "@/lib/mentorPlatform";

/** Monday first, the way people read a week. Values are the weekday numbers the database uses (0 = Sunday). */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const WORKDAYS = [1, 2, 3, 4, 5] as const;
export const DEFAULT_RANGE = { start: "09:00", end: "17:00" } as const;
export const MAX_RANGES_PER_DAY = 4;

export const rulesForDay = (rules: AvailabilityRule[], day: number) => rules.filter((r) => r.weekday === day);

/** Turns a day on (with a sensible first range) or off (removes all its ranges). Other days are untouched. */
export function setDayOn(rules: AvailabilityRule[], day: number, on: boolean): AvailabilityRule[] {
  if (!on) return rules.filter((r) => r.weekday !== day);
  if (rulesForDay(rules, day).length) return rules;
  return sortRules([...rules, { weekday: day, ...DEFAULT_RANGE }]);
}

/** Adds another range to a day, starting after the day's last one when there is room. */
export function addRange(rules: AvailabilityRule[], day: number): AvailabilityRule[] {
  const mine = rulesForDay(rules, day);
  if (mine.length >= MAX_RANGES_PER_DAY) return rules;
  const lastEnd = mine.map((r) => r.end).sort().pop();
  const [h, m] = (lastEnd ?? "08:00").split(":").map(Number);
  const startH = Math.min(h + 1, 22);
  const start = `${String(startH).padStart(2, "0")}:${String(m || 0).padStart(2, "0")}`;
  const end = `${String(Math.min(startH + 2, 23)).padStart(2, "0")}:${String(m || 0).padStart(2, "0")}`;
  return sortRules([...rules, { weekday: day, start, end: end > start ? end : "23:59" }]);
}

export function removeRange(rules: AvailabilityRule[], day: number, index: number): AvailabilityRule[] {
  const target = rulesForDay(rules, day)[index];
  return target ? rules.filter((r) => r !== target) : rules;
}

export function updateRange(rules: AvailabilityRule[], day: number, index: number, patch: Partial<Pick<AvailabilityRule, "start" | "end">>): AvailabilityRule[] {
  const target = rulesForDay(rules, day)[index];
  return target ? rules.map((r) => (r === target ? { ...r, ...patch } : r)) : rules;
}

/** Copies one day's ranges onto the chosen days, replacing whatever they had. */
export function copyDay(rules: AvailabilityRule[], from: number, to: readonly number[]): AvailabilityRule[] {
  const source = rulesForDay(rules, from);
  const targets = new Set(to.filter((d) => d !== from));
  const kept = rules.filter((r) => !targets.has(r.weekday));
  const copies = [...targets].flatMap((d) => source.map((r) => ({ weekday: d, start: r.start, end: r.end })));
  return sortRules([...kept, ...copies]);
}

/** The same hours on each given day, replacing the whole week. */
export const sameHours = (days: readonly number[], start: string = DEFAULT_RANGE.start, end: string = DEFAULT_RANGE.end): AvailabilityRule[] =>
  sortRules(days.map((weekday) => ({ weekday, start, end })));

export const sameRules = (a: AvailabilityRule[], b: AvailabilityRule[]) => JSON.stringify(sortRules(a)) === JSON.stringify(sortRules(b));
