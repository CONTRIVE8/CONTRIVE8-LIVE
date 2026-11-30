import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as q from "@/lib/aiQuotas";
import type { Range } from "@/lib/platformUsage";

export const useQuotaPolicies = () => useQuery({ queryKey: ["quota", "policies"], queryFn: q.listQuotaPolicies });
export const useQuotaOverview = () => useQuery({ queryKey: ["quota", "overview"], queryFn: q.getQuotaOverview, refetchInterval: 30_000 });
export const useQuotaUsage = (r: Range | null, feature: string | null) => useQuery({ queryKey: ["quota", "usage", r?.from, r?.to, feature], queryFn: () => q.getQuotaUsage(r!, feature), enabled: !!r, placeholderData: keepPreviousData, refetchInterval: 60_000 });
export const useFindPeople = (term: string) => useQuery({ queryKey: ["quota", "people", term], queryFn: () => q.findPeople(term), enabled: term.trim().length >= 2 });
export const usePersonQuota = (user: string | null, feature: string) => useQuery({ queryKey: ["quota", "person", user, feature], queryFn: () => q.getPersonQuota(user!, feature), enabled: !!user });
export const useMyQuota = (feature: string, enabled = true) => useQuery({ queryKey: ["my-quota", feature], queryFn: () => q.fetchMyQuota(feature), enabled, refetchInterval: 60_000, retry: false, staleTime: 15_000 });

function useQuotaMutation<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => { for (const k of [["quota"], ["usage"], ["admin", "activity"]]) void qc.invalidateQueries({ queryKey: k }); } });
}
export const useSaveQuotaPolicy = () => useQuotaMutation(q.saveQuotaPolicy);
export const useSaveOverride = () => useQuotaMutation(q.saveOverride);
export const useClearOverride = () => useQuotaMutation((a: { user: string; feature: string | null; reason: string }) => q.clearOverride(a.user, a.feature, a.reason));
export const useResetCounters = () => useQuotaMutation((a: { user: string; reason: string }) => q.resetPersonCounters(a.user, a.reason));
