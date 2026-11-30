// React Query hooks for platform feedback. A success message is shown only after the database confirmed the change.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import * as api from "@/lib/platformFeedbackApi";
import type { FeedbackAudience, WorkspaceFilters } from "@/lib/platformFeedback";

const msg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

// ---- the person's own feedback ------------------------------------------------------------------------------------
export function useMyFeedback(audience: FeedbackAudience) {
  const { user } = useAuth();
  return useQuery({ queryKey: ["my-feedback", user?.id, audience], queryFn: () => api.getMyFeedback(audience), enabled: !!user, refetchInterval: 60_000 });
}
export function useMyFeedbackThread(id: string | null) {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["my-feedback-thread", user?.id, id],
    enabled: !!user && !!id,
    queryFn: async () => {
      const t = await api.getMyThread(id as string);
      // opening the conversation marked its notifications read on the server: refresh the bell and the list badges
      void qc.invalidateQueries({ queryKey: ["notifications"] });
      void qc.invalidateQueries({ queryKey: ["notifications-unread"] });
      void qc.invalidateQueries({ queryKey: ["my-feedback"] });
      return t;
    },
  });
}

export function useSubmitFeedback() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.submitFeedback,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["my-feedback"] }); },
  });
}

// ---- admin ---------------------------------------------------------------------------------------------------------
export const useFeedbackSummary = () => useQuery({ queryKey: ["admin", "feedback", "summary"], queryFn: api.adminSummary, refetchInterval: 60_000 });
export function useAdminFeedbackList(audience: FeedbackAudience, filters: WorkspaceFilters, limit: number, offset: number) {
  return useQuery({ queryKey: ["admin", "feedback", "list", audience, filters, limit, offset], queryFn: () => api.adminListFeedback(audience, filters, limit, offset), placeholderData: keepPreviousData });
}
export const useAdminFeedbackThread = (id: string | null) => useQuery({ queryKey: ["admin", "feedback", "thread", id], queryFn: () => api.adminGetFeedback(id as string), enabled: !!id });
export const useFeedbackAnalytics = (audience: FeedbackAudience, days: number) => useQuery({ queryKey: ["admin", "feedback", "analytics", audience, days], queryFn: () => api.adminAnalytics(audience, days) });

function useAdminFeedbackWrite<A, R>(fn: (a: A) => Promise<R>, success: string | ((r: R) => string), failure: string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["admin", "feedback"] });
      void qc.invalidateQueries({ queryKey: ["admin", "pending"] });
      toast({ title: typeof success === "function" ? success(r) : success });
    },
    onError: (e) => toast({ title: failure, description: msg(e), variant: "destructive" }),
  });
}
export const useReplyToFeedback = () =>
  useAdminFeedbackWrite((a: { id: string; body: string; token: string }) => api.adminReply(a.id, a.body, a.token), (r) => (r.duplicate ? "That reply was already sent" : "Reply sent. The person has been notified."), "Could not send the reply");
export const useSetFeedbackStatus = () =>
  useAdminFeedbackWrite((a: { id: string; status: string }) => api.adminSetStatus(a.id, a.status), "Status updated", "Could not update the status");
