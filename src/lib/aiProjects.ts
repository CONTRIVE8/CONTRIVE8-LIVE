import type { AIConversation } from "@/hooks/useAIConversations";

/** Use the saved record, not a query string or the active startup workspace, when reopening a chat. */
export function draftChatPath(projectId: string | null = null) {
  return projectId ? `/dashboard/ai/general?project=${encodeURIComponent(projectId)}` : "/dashboard/ai";
}

export function conversationPath(chat: Pick<AIConversation, "id" | "module_type">) {
  return `/dashboard/ai/${chat.module_type}/${chat.id}`;
}

/** Only private general conversations may be moved. Older startup conversations retain their associations. */
export function canMoveToProject(chat: Pick<AIConversation, "module_type" | "workspace_id" | "is_shared" | "share_slug">) {
  return chat.module_type === "general" && !chat.workspace_id && !chat.is_shared && !chat.share_slug;
}
