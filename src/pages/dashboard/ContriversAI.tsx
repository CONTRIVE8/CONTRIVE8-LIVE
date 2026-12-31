import { phase1Enabled } from "@/lib/phase1Availability";
import { Navigate, useParams, useSearchParams } from "react-router-dom";
import { AIHubLayout } from "@/components/ai-hub/AIHubLayout";
import { AIChat } from "@/components/ai-hub/AIChat";
import { getModule } from "@/lib/aiModules";

/** /dashboard/ai opens the unified workspace; /dashboard/ai/:module opens a module; /dashboard/ai/:module/:id reopens a saved chat. */
export default function ContriversAI() {
  const { moduleKey, conversationId } = useParams<{ moduleKey?: string; conversationId?: string }>();
  const [params] = useSearchParams();
  const projectKey = modKeyForDraft(moduleKey, conversationId, params.get("project"));
  // Pitch Studio moved to the benchmark-based page; saved old chats (with an id) still open.
  if (moduleKey === "pitch_feedback" && !conversationId) return <Navigate to="/dashboard/pitch-evaluation" replace />;
  if (!phase1Enabled && moduleKey === "general") return <Navigate to="/dashboard/ai" replace />;
  const mod = getModule(moduleKey ?? (phase1Enabled ? "general" : "mentor"));
  return (
    <AIHubLayout moduleKey={mod.key} conversationId={conversationId ?? null}>
      {/* key: switching module or chat starts from clean local state */}
      <AIChat key={`${mod.key}:${conversationId ?? "new"}:${projectKey}`} moduleKey={mod.key} conversationId={conversationId ?? null} />
    </AIHubLayout>
  );
}

function modKeyForDraft(moduleKey: string | undefined, conversationId: string | undefined, projectId: string | null) {
  return !conversationId && (!moduleKey || moduleKey === "general") ? projectId ?? "" : "";
}
