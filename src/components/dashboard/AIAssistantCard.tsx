import { useState, useTransition } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowRight, MessageCircle, Loader2, BrainCircuit } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

interface AIAssistantCardProps {
  delay?: number;
  /** The existing CONTRIVER AI route to open. The Co-Founder (mentor) module is startup guidance. */
  to?: string;
}

export function AIAssistantCard({ delay = 0, to = "/dashboard/ai/mentor" }: AIAssistantCardProps) {
  const navigate = useNavigate();
  const [pending, startTransition] = useTransition();
  const [clicked, setClicked] = useState(false);
  const busy = pending || clicked;
  const open = () => {
    setClicked(true);
    startTransition(() => { void navigate(to); });
  };
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay }}
    >
      <Card className="relative overflow-hidden bg-primary/10 border-primary/20">
        {/* Decorative elements */}
        <CardContent className="p-6 relative">
          <div className="flex items-start gap-4">
            <div className="p-3 rounded-lg bg-accent shadow-lg shadow-accent/20">
              <BrainCircuit className="h-6 w-6 text-white" />
            </div>
            <div className="flex-1 space-y-3">
              <div>
                <h3 className="font-semibold text-foreground text-lg">AI Startup Mentor</h3>
                <p className="text-muted-foreground text-sm mt-1">
                  Need guidance? Ask anything about your startup journey – from ideation to scaling.
                </p>
              </div>
              <Button type="button" onClick={open} disabled={busy} aria-busy={busy} className="bg-primary focus-visible:ring-2 focus-visible:ring-accent text-primary-foreground shadow-lg shadow-accent/20 hover:shadow-accent/30 transition-all group">
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <MessageCircle className="mr-2 h-4 w-4" />}
                {busy ? "Opening…" : "Start Conversation"}
                <ArrowRight className="ml-2 h-4 w-4 transition-transform" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}
