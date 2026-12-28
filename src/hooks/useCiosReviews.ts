import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { evaluateCios } from "@/lib/cios/engine";
import type { EvalRecord } from "@/lib/cios/snapshot";
import { type ReviewRecord, type Portfolio, mergeReview } from "@/lib/cios/pilotEvidence";

interface ReviewDb {
  from(name: "cios_reviews"): {
    select(cols: string): {
      eq(
        col: string,
        id: string,
      ): { order(col: string, options: { ascending: boolean }): Promise<{ data: ReviewRecord[]; error: unknown }> };
    };
    insert(row: object): Promise<{ error: unknown }>;
  };
  rpc(name: "cios_can_review", args: { evaluation: string }): Promise<{ data: boolean; error: unknown }>;
}
export const reviewDb = supabase as unknown as ReviewDb;
const score = z.number().finite().min(0).max(100);
const reason = z.object({ evidenceId: z.string().min(1), rationale: z.string().trim().min(1) });
const rating = reason.extend({ score });
export const reviewSchema = z
  .object({
    items: z
      .array(
        z.object({
          id: z.string().min(1),
          weight: z.number().finite().positive().optional(),
          quality: z.record(z.string(), score).optional(),
        }),
      )
      .min(1)
      .max(200),
    agreement: rating.optional(),
    consistency: rating.optional(),
    ratings: z.record(z.string(), rating).optional(),
    readiness: reason.extend({ decision: z.string().trim().min(1) }).optional(),
  })
  .refine((r) => new Set(r.items.map((i) => i.id)).size === r.items.length);
/** Bind evidence IDs and dimensions to the immutable founder snapshot. The database supplies identity. */
export function checkedReview(portfolio: Portfolio | undefined, record: ReviewRecord): ReviewRecord {
  const payload = reviewSchema.parse(record.payload) as ReviewRecord["payload"];
  const checked = { ...record, payload };
  const merged = mergeReview(portfolio, checked);
  if (merged.items.length !== payload.items.length || merged.items.some(i => !payload.items.some(entry => entry.id === i.id)))
    throw new Error("The evidence list does not match this evaluation.");
  if (Object.keys(payload.ratings ?? {}).some(key => !Object.prototype.hasOwnProperty.call(merged.ratings,key) || !merged.ratings[key]) ||
      (payload.consistency && !merged.consistency) || (payload.agreement && !merged.agreement) ||
      (payload.readiness && !merged.items.some(i=>i.id===payload.readiness?.evidenceId && i.provenance!=="AI-inferred")))
    throw new Error("A rating needs a linked observation in the correct dimension.");
  if (!payload.readiness && !payload.agreement && !payload.consistency && !Object.keys(payload.ratings??{}).length &&
      !payload.items.some(i=>i.quality && Object.keys(i.quality).length))
    throw new Error("Empty review");
  return checked;
}
export function usePilotReview(row?: EvalRecord) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["cios-reviews", user?.id, row?.id],
    enabled: !!user && !!row?.inputs.pilot?.mode,
    queryFn: async () => {
      const { data, error } = await reviewDb
        .from("cios_reviews")
        .select("payload,reviewer_id,created_at")
        .eq("evaluation_id", row!.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      const accepted: ReviewRecord[] = [];
      for (const review of data) {
        try { accepted.push(checkedReview(row!.inputs.pilot?.portfolio,review)); }
        catch { /* A malformed review must never replace a valid earlier review. */ }
      }
      return { accepted, rejected: data.length - accepted.length };
    },
  });
}
export function reviewedResult(row: EvalRecord, review?: ReviewRecord) {
  return row.inputs.pilot?.mode
    ? evaluateCios(row.inputs, { pilot: true, approvedDecisionIds: [], reviewRecord: review })
    : row.result;
}
