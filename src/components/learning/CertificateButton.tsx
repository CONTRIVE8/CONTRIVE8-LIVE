import { Award, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { certificateHtml } from "@/lib/learning";
import { useToast } from "@/hooks/use-toast";
import type { LearningCertificate } from "@/hooks/useLearning";

/** Opens a printable certificate (use "Save as PDF" in the print dialog). */
export function CertificateButton({ cert, variant = "outline" }: { cert: { title: string; code: string; issued_at?: string; score_percent?: number | null } | LearningCertificate; variant?: "outline" | "default" }) {
  const { profile } = useAuth();
  const { toast } = useToast();
  const print = () => {
    const w = window.open("", "_blank", "width=1100,height=800");
    if (!w) { toast({ variant: "destructive", title: "Pop-up blocked", description: "Allow pop-ups for this site to print your certificate." }); return; }
    const holder = (profile as { full_name?: string | null } | null)?.full_name || "Learner";
    w.document.open(); w.document.write(certificateHtml({ title: cert.title, code: cert.code, issued_at: cert.issued_at ?? new Date().toISOString(), score_percent: cert.score_percent }, holder)); w.document.close();
  };
  return <Button variant={variant} size="sm" onClick={print}><Award className="mr-1.5 h-4 w-4" />Certificate<Printer className="ml-1.5 h-3.5 w-3.5 opacity-60" /></Button>;
}
