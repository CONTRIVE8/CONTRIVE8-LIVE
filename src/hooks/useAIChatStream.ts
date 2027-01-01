import { readChatStream } from "@/lib/readChatStream";
import { SUPABASE_FUNCTIONS_BASE } from "@/lib/supabaseUrl";
import { useCallback, useState, useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import type { AIModuleKey } from "@/lib/aiModules";
import { chatFailure } from "@/lib/chatDelivery";

export interface StreamMessage {
  role: "user" | "assistant";
  content: string;
}

export function useAIChatStream() {
  const { toast } = useToast();
  const [isStreaming, setIsStreaming] = useState(false);
  /** message of the last failure, cleared at the start of the next request; lets the chat show a Retry instead of only a toast */
  const [error, setError] = useState<string | null>(null);

  const active = useRef<AbortController | null>(null);
  const stop = useCallback(() => active.current?.abort(), []);
  useEffect(() => stop, [stop]);
  const stream = useCallback(
    async (input: {
      moduleType: AIModuleKey;
      history: StreamMessage[];
      workspaceContext?: Record<string, unknown> | null;
      workspaceId?: string | null;
      userId?: string | null;
      conversationId?: string | null;
      /** results from the deterministic engines, for the model to explain (never to recompute) */
      taskContext?: Record<string, unknown> | null;
      onDelta: (chunk: string) => void;
    }): Promise<string> => {
      if (active.current) return "";
      const controller = new AbortController();
      active.current = controller;
      let expired = false;
      const timer = setTimeout(() => { expired = true; controller.abort(); }, 90000);
      setIsStreaming(true);
      setError(null);
      let assistant = "";
      try {
        const session = (await supabase.auth.getSession()).data.session;
        const res = await fetch(
          `${SUPABASE_FUNCTIONS_BASE}/ai-chat`,
          {
            method: "POST", signal: controller.signal,
            headers: {
              "Content-Type": "application/json",
              ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
            },
            body: JSON.stringify({
              moduleType: input.moduleType,
              messages: input.history,
              workspaceContext: input.workspaceContext ?? null,
              workspaceId: input.workspaceId ?? null,
              userId: input.userId ?? null,
              conversationId: input.conversationId ?? null,
              taskContext: input.taskContext ?? null,
            }),
          },
        );

        if (!res.ok) {
          const details = await res.json().catch(()=>null);
          throw new Error(chatFailure(res.status,details?.code));
        }
        if (!res.body || !res.headers.get("content-type")?.toLowerCase().startsWith("text/event-stream")) {
          await res.body?.cancel().catch(()=>{});
          throw new Error("Unexpected AI response format.");
        }
        assistant = await readChatStream(res.body, input.onDelta);
        if (controller.signal.aborted) return "";
      } catch (e) {
        if (controller.signal.aborted && !expired) return "";
        const failure = expired ? "The reply timed out. Please try again." : e instanceof Error ? e.message : "Failed";
        // Never persist a partial response after a failed stream.
        assistant = "";
        setError(failure);
        toast({
          title: "AI error",
          description: failure,
          variant: "destructive",
        });
      } finally {
        clearTimeout(timer); active.current = null; setIsStreaming(false);
      }
      return assistant;
    },
    [toast],
  );

  return { stream, stop, isStreaming, error };
}