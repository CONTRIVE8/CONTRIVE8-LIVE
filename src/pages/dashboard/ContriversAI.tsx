import { Navigate, useParams } from "react-router-dom";
import { AIHubLayout } from "@/components/ai-hub/AIHubLayout";
import { AIChat } from "@/components/ai-hub/AIChat";
import { getModule } from "@/lib/aiModules";

/** /dashboard/ai opens the AI Co-Founder; /dashboard/ai/:module opens a module; /dashboard/ai/:module/:id reopens a saved chat. */
export default function ContriversAI() {
  const { moduleKey, conversationId } = useParams<{ moduleKey?: string; conversationId?: string }>();
  // Pitch Studio moved to the benchmark-based page; saved old chats (with an id) still open.
  if (moduleKey === "pitch_feedback" && !conversationId) return <Navigate to="/dashboard/pitch-evaluation" replace />;
  const mod = getModule(moduleKey);
  return (
    <AIHubLayout moduleKey={mod.key} conversationId={conversationId ?? null}>
      {/* key: switching module or chat starts from clean local state */}
      <AIChat key={`${mod.key}:${conversationId ?? "new"}`} moduleKey={mod.key} conversationId={conversationId ?? null} />
    </AIHubLayout>
  );
}
