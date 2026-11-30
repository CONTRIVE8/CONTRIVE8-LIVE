import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import type { ApplicationView } from "@/components/mentor/ApplicationDetails";

// The review functions are newer than the generated Supabase types. Each one checks the caller is an admin inside the database.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function rpc<T = any>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args ?? {});
  if (error) throw error;
  return data as T;
}

export type ReviewStatus = "pending" | "approved" | "rejected" | "suspended";
export interface QueueItem {
  id: string; user_id: string; status: ReviewStatus; created_at: string; reviewed_at: string | null; years_experience: number | null;
  expertise_areas: string[] | null; organization: string | null; job_title: string | null; name: string | null; headline: string | null; username: string | null; avatar_url: string | null;
}
export interface Queue { total: number; counts: Record<ReviewStatus | "all", number>; items: QueueItem[] }

export interface ReviewRecord {
  application: ApplicationView & { id: string; user_id: string; status: ReviewStatus; admin_feedback: string | null; created_at: string; reviewed_at: string | null; reviewed_by: string | null };
  applicant: { id: string; full_name: string | null; username: string | null; avatar_url: string | null; headline: string | null; location: string | null; skills: string[] | null; bio: string | null; is_banned: boolean; joined: string | null };
  account: { email: string | null; created_at: string | null; last_sign_in_at: string | null; roles: string[] };
  mentor: { id: string; is_verified: boolean } | null;
  private_notes: string | null;
  history: { id: string; action: string; note: string | null; created_at: string; actor_id: string | null; actor_name: string }[];
  other_applications: number;
}

export const QUEUE_PAGE = 20;
const KEY = ["admin", "mentor-applications-v2"] as const;

export function useApplicationQueue(status: string, q: string, page: number) {
  return useQuery({
    queryKey: [...KEY, "list", status, q.trim(), page],
    placeholderData: keepPreviousData,
    queryFn: () => rpc<Queue>("admin_list_mentor_applications", { _status: status === "all" ? null : status, _q: q.trim() || null, _limit: QUEUE_PAGE, _offset: page * QUEUE_PAGE }),
  });
}

export function useApplicationRecord(id: string | undefined) {
  return useQuery({ queryKey: [...KEY, "record", id], enabled: !!id, queryFn: () => rpc<ReviewRecord>("admin_get_mentor_application", { _application_id: id }) });
}

/** Every decision is one database transaction; the screen only reports success after the database answered. */
export function useApplicationDecisions() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const done = (title: string, description: string) => { void qc.invalidateQueries({ queryKey: ["admin"] }); toast({ title, description }); };
  const fail = (title: string) => (e: Error) => toast({ title, description: e.message, variant: "destructive" });
  const approve = useMutation({
    mutationFn: (a: { id: string; feedback?: string; notes?: string }) => rpc("admin_review_mentor_application", { _application_id: a.id, _approve: true, _feedback: a.feedback?.trim() || null, _notes: a.notes?.trim() || null }),
    onSuccess: () => done("Application approved", "The applicant is now a verified mentor and was notified."), onError: fail("Could not approve"),
  });
  const reject = useMutation({
    mutationFn: (a: { id: string; feedback: string; notes?: string }) => {
      if (!a.feedback.trim()) throw new Error("Please give the applicant a reason.");
      return rpc("admin_review_mentor_application", { _application_id: a.id, _approve: false, _feedback: a.feedback.trim(), _notes: a.notes?.trim() || null });
    },
    onSuccess: () => done("Application rejected", "The applicant was told why and can apply again."), onError: fail("Could not reject"),
  });
  const suspend = useMutation({
    mutationFn: (a: { id: string; reason: string; notes?: string }) => rpc<{ cancelled_sessions: number }>("admin_suspend_mentor", { _application_id: a.id, _reason: a.reason.trim(), _notes: a.notes?.trim() || null }),
    onSuccess: (r) => done("Mentor suspended", `They are hidden from Find Mentor and cannot be booked.${r?.cancelled_sessions ? ` ${r.cancelled_sessions} upcoming session(s) were cancelled and the participants told.` : ""}`), onError: fail("Could not suspend"),
  });
  const reinstate = useMutation({
    mutationFn: (a: { id: string; note?: string }) => rpc("admin_reinstate_mentor", { _application_id: a.id, _note: a.note?.trim() || null }),
    onSuccess: () => done("Mentor reinstated", "They are visible and bookable again and were notified."), onError: fail("Could not reinstate"),
  });
  return { approve, reject, suspend, reinstate };
}
