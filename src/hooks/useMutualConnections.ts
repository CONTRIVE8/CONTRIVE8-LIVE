import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

/**
 * Mutual connections = people who are an ACCEPTED connection of both the signed-in viewer and the profile owner.
 * The database does the intersection (list_mutual_connections); the browser only receives the rows it shows, never a
 * whole connection list. The database also applies the privacy rules, so a private profile simply returns nothing.
 */
export interface MutualPerson { id: string; full_name: string | null; username: string | null; avatar_url: string | null; headline: string | null }
export interface MutualPreview { total: number; people: MutualPerson[] }

/** Every mutual-connection query starts with this key, so one invalidate refreshes all of them. */
export const MUTUAL_KEY = "mutual";
export const PREVIEW_COUNT = 3;
export const PAGE_SIZE = 30;

type Row = MutualPerson & { total_count: number | string };
const strip = ({ total_count: _t, ...person }: Row): MutualPerson => person;
const totalOf = (rows: Row[]) => (rows.length ? Number(rows[0].total_count) || 0 : 0);

async function fetchPage(other: string, limit: number, offset: number): Promise<{ total: number; people: MutualPerson[] }> {
  const { data, error } = await supabase.rpc("list_mutual_connections", { _other: other, _limit: limit, _offset: offset });
  if (error) throw error;
  const rows = (data ?? []) as Row[];
  return { total: totalOf(rows), people: rows.map(strip) };
}

/** The small preview for the profile header: the total, and the first few people. */
export function useMutualPreview(otherId?: string, enabled = true) {
  const { user } = useAuth();
  const me = user?.id;
  return useQuery({
    queryKey: [MUTUAL_KEY, "preview", me, otherId],
    enabled: !!me && !!otherId && me !== otherId && enabled,
    staleTime: 30_000, // connections change rarely, but a stale count should not linger
    queryFn: (): Promise<MutualPreview> => fetchPage(otherId as string, PREVIEW_COUNT, 0),
  });
}

/** The complete list for the dialog, loaded a page at a time. Only fetched while the dialog is open. */
export function useMutualList(otherId?: string, enabled = true) {
  const { user } = useAuth();
  const me = user?.id;
  return useInfiniteQuery({
    queryKey: [MUTUAL_KEY, "list", me, otherId],
    enabled: !!me && !!otherId && me !== otherId && enabled,
    staleTime: 0, // always re-check when the dialog opens
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchPage(otherId as string, PAGE_SIZE, pageParam as number),
    getNextPageParam: (last, all) => {
      const loaded = all.reduce((n, p) => n + p.people.length, 0);
      return last.people.length > 0 && loaded < last.total ? loaded : undefined;
    },
  });
}

const display = (p?: MutualPerson) => p?.full_name?.trim() || (p?.username ? `@${p.username}` : "A CONTRIVE8 member");

/** LinkedIn-style sentence: "Ana, Ben and 26 other mutual connections". */
export function mutualSummary(total: number, people: MutualPerson[]): string {
  if (total <= 0) return "";
  const [a, b] = people;
  if (total === 1 && a) return `${display(a)} is a mutual connection`;
  if (total === 2 && a && b) return `${display(a)} and ${display(b)} are mutual connections`;
  if (total >= 3 && a && b) { const rest = total - 2; return `${display(a)}, ${display(b)} and ${rest} other mutual connection${rest === 1 ? "" : "s"}`; }
  return `${total} mutual connection${total === 1 ? "" : "s"}`; // names not available: still say how many
}
