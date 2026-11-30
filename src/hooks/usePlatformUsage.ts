import { useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as u from "@/lib/platformUsage";
import type { Filters, PolicyInput, Range, RangePreset } from "@/lib/platformUsage";

/** Date range shared by the usage pages. A preset is anchored at the moment it was chosen (or refreshed), so the query key is stable between renders. */
export function useUsageRange(initial: RangePreset = "7d") {
  const [preset, setPreset] = useState<RangePreset>(initial);
  const [anchor, setAnchor] = useState(() => Math.floor(Date.now() / 60000) * 60000);
  const today = new Date().toISOString().slice(0, 10);
  const [fromDay, setFromDay] = useState(new Date(Date.now() - 6 * 86400e3).toISOString().slice(0, 10));
  const [toDay, setToDay] = useState(today);
  const custom = useMemo(() => u.customRange(fromDay, toDay), [fromDay, toDay]);
  const range: Range | null = preset === "custom" ? custom.range : u.presetRange(preset, anchor);
  return {
    preset, setPreset: (p: RangePreset) => { setPreset(p); if (p !== "custom") setAnchor(Math.floor(Date.now() / 60000) * 60000); },
    fromDay, setFromDay, toDay, setToDay, today, range, error: preset === "custom" ? custom.error : null,
    refresh: () => setAnchor(Math.floor(Date.now() / 60000) * 60000),
  };
}

const key = (name: string, r: Range | null, f: Filters, ...rest: unknown[]) => ["usage", name, r?.from, r?.to, f.feature ?? "", f.user ?? "", f.provider ?? "", f.model ?? "", f.status ?? "", f.rateLimited ?? "", ...rest];
export const useRlOverview = (r: Range | null, f: Filters) => useQuery({ queryKey: key("rl", r, f), queryFn: () => u.getRlOverview(r!, f), enabled: !!r, placeholderData: keepPreviousData, refetchInterval: 60_000 });
export const useAiOverview = (r: Range | null, f: Filters) => useQuery({ queryKey: key("ai", r, f), queryFn: () => u.getAiOverview(r!, f), enabled: !!r, placeholderData: keepPreviousData, refetchInterval: 60_000 });
export const useRequestLog = (r: Range | null, f: Filters, limit: number, offset: number) => useQuery({ queryKey: key("log", r, f, limit, offset), queryFn: () => u.getRequestLog(r!, f, limit, offset), enabled: !!r, placeholderData: keepPreviousData });
export const useRequestDetail = (id: string | null) => useQuery({ queryKey: ["usage", "detail", id], queryFn: () => u.getRequestDetail(id!), enabled: !!id });
export const usePolicies = () => useQuery({ queryKey: ["usage", "policies"], queryFn: u.listPolicies });
export const usePolicyHistory = (id: string | null) => useQuery({ queryKey: ["usage", "policy-history", id], queryFn: () => u.getPolicyHistory(id!), enabled: !!id });
export const usePricing = () => useQuery({ queryKey: ["usage", "pricing"], queryFn: u.listPricing });

export function useSavePolicy() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (p: PolicyInput) => u.savePolicy(p), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["usage"] }); } });
}
export function useSavePricing() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (p: Parameters<typeof u.savePricing>[0]) => u.savePricing(p), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["usage", "pricing"] }); } });
}
export function usePurgeRequests() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (a: { days: number; reason: string }) => u.purgeRequests(a.days, a.reason), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["usage"] }); } });
}
