import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAdminExport } from "@/hooks/useAdmin";
import type { ExportDataset } from "@/lib/adminApi";

/**
 * "Export CSV" for an admin list. It exports what the current filters match (not just the visible page), through the server,
 * which allows only admins, picks the safe columns, and records the export in the activity log.
 */
export function ExportCsvButton({ dataset, filters = {}, label = "Export CSV", className }: { dataset: ExportDataset; filters?: Record<string, unknown>; label?: string; className?: string }) {
  const exp = useAdminExport(dataset);
  return (
    <Button type="button" variant="outline" className={className} disabled={exp.running} onClick={() => void exp.run(filters)} aria-label={`${label} (${dataset.replace("_", " ")})`}>
      {exp.running ? <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden /> : <Download className="h-4 w-4 mr-2" aria-hidden />}
      {exp.running ? (exp.total != null ? `Exporting ${exp.rows}/${exp.total}…` : "Exporting…") : label}
    </Button>
  );
}
