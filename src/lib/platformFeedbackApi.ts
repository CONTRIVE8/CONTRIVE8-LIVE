// Every platform-feedback read or write goes through a database function (see supabase/migrations/20260928100000_platform_feedback.sql).
import { rpc as baseRpc } from "@/lib/adminApi";
import {
  cleanContext, type AnalyticsData, type FeedbackAudience, type FeedbackRow, type FeedbackSummary, type FeedbackThread, type SubmitInput, type WorkspaceFilters,
} from "@/lib/platformFeedback";

/** A missing database function (PGRST202 / 42883) means the feedback migration has not been run on this project: say so plainly instead of showing a raw error. */
export const NOT_SET_UP = "Feedback isn't set up on the server yet. Ask an admin to run the platform feedback database update, then try again.";
async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  try { return await baseRpc<T>(fn, args); }
  catch (e) {
    const code = (e as { code?: string }).code; const msg = e instanceof Error ? e.message : "";
    if (code === "PGRST202" || code === "42883" || /could not find the function|does not exist/i.test(msg)) throw new Error(NOT_SET_UP);
    throw e;
  }
}

export const submitFeedback = (i: SubmitInput) =>
  rpc<{ id: string; duplicate: boolean; status: string }>("submit_platform_feedback", {
    _audience: i.audience, _rating: i.rating, _category: i.category, _feedback_type: i.feedbackType, _title: i.title.trim(), _message: i.message.trim(),
    _improvement: i.improvement?.trim() || null, _goal: i.goal?.trim() || null, _context: i.audience === "mentor" ? cleanContext(i.context) : {}, _client_token: i.token,
  });

export const getMyFeedback = (audience: FeedbackAudience) => rpc<FeedbackRow[]>("my_platform_feedback", { _audience: audience });
export const getMyThread = (id: string) => rpc<FeedbackThread>("my_platform_feedback_thread", { _id: id });

export interface ListResult { total: number; limit: number; offset: number; rows: FeedbackRow[] }
export const adminListFeedback = (audience: FeedbackAudience, f: WorkspaceFilters, limit: number, offset: number) =>
  rpc<ListResult>("admin_list_platform_feedback", {
    _audience: audience, _search: f.search.trim() || null, _rating: f.rating === "all" ? null : Number(f.rating), _category: f.category === "all" ? null : f.category,
    _type: f.type === "all" ? null : f.type, _status: f.status === "all" ? null : f.status, _from: f.from || null, _to: f.to || null, _sort: f.sort, _limit: limit, _offset: offset,
  });
export const adminGetFeedback = (id: string) => rpc<FeedbackThread>("admin_get_platform_feedback", { _id: id });
export const adminReply = (id: string, body: string, token: string) => rpc<{ id: string; duplicate: boolean; status: string }>("admin_reply_platform_feedback", { _id: id, _body: body, _client_token: token });
export const adminSetStatus = (id: string, status: string) => rpc<{ id: string; status: string; previous: string }>("admin_set_platform_feedback_status", { _id: id, _status: status });
export const adminSummary = () => rpc<FeedbackSummary>("admin_platform_feedback_summary");
export const adminAnalytics = (audience: FeedbackAudience, days: number) => rpc<AnalyticsData>("admin_platform_feedback_analytics", { _audience: audience, _days: days });
