import { useSearchParams } from "react-router-dom";
import { useAIConversation } from "./useAIConversations";
import { useAIProjects } from "./useAIProjects";

/** The URL selects a project only for a new chat. A saved chat is scoped by its database row. */
export function useAIProjectScope(moduleKey: string, conversationId: string | null) {
  const [params] = useSearchParams();
  const general = moduleKey === "general";
  const projects = useAIProjects();
  const conversation = useAIConversation(conversationId);
  const requestedId = general ? (conversationId ? conversation.data?.project_id ?? null : params.get("project")) : null;
  const project = projects.list.data?.find((p) => p.id === requestedId) ?? null;
  const checking = !!(general && (conversationId && conversation.isLoading || requestedId && projects.list.isLoading));
  const unavailable = !!(general && !checking && (
    conversationId && (conversation.isError || !conversation.data || conversation.data.module_type !== "general") ||
    requestedId && !project
  ));
  return { ...projects, project, checking, unavailable, conversation };
}
