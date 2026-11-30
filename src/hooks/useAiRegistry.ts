import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchRegistry, fetchRegistryHistory, setCapability, type CapabilityChange } from "@/lib/aiRegistry";

export const useAiRegistry = () => useQuery({ queryKey: ["admin", "ai-registry"], queryFn: fetchRegistry, refetchInterval: 60_000 });
export const useAiRegistryHistory = (key: string | null, enabled: boolean) => useQuery({ queryKey: ["admin", "ai-registry-history", key], queryFn: () => fetchRegistryHistory(key), enabled });
export function useSetCapability() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (c: CapabilityChange) => setCapability(c),
    onSuccess: () => {
      for (const k of [["admin", "ai-registry"], ["admin", "ai-registry-history"], ["admin", "ai-settings"], ["admin", "activity"]]) void qc.invalidateQueries({ queryKey: k });
    },
  });
}
