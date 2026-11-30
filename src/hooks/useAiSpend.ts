import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as s from "@/lib/aiSpend";

export const useSpendOverview = () => useQuery({ queryKey: ["ai-spend", "overview"], queryFn: s.getSpendOverview, refetchInterval: 30_000 });
function useSpendMutation<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => { void qc.invalidateQueries({ queryKey: ["ai-spend"] }); void qc.invalidateQueries({ queryKey: ["admin", "activity"] }); } });
}
export const useSetSpendLimit = () => useSpendMutation(s.setSpendLimit);
export const useClearSpendLimit = () => useSpendMutation((a: { scope: string; reason: string }) => s.clearSpendLimit(a.scope, a.reason));
export const useSetSpendSettings = () => useSpendMutation(s.setSpendSettings);
export const useSetSpendShutdown = () => useSpendMutation((a: { on: boolean; reason: string }) => s.setSpendShutdown(a.on, a.reason));
export const useAckSpendAlert = () => useSpendMutation(s.ackSpendAlert);
