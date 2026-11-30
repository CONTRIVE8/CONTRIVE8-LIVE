import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /dashboard/ideas?idea=<id> opens that idea's detail view (this is how Saved
 * Ideas on a profile open an idea). The idea may not be on the first page of the
 * Hub list, so it is fetched by id - published ideas only, the same rule the
 * database applies to everyone. The parameter is removed afterwards so closing
 * the detail view doesn't reopen it.
 */
export function useIdeaDeepLink(onIdea: (idea: Record<string, unknown>) => void) {
  const [params, setParams] = useSearchParams();
  const { toast } = useToast();
  const id = params.get("idea");
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (!id || handled.current === id) return;
    handled.current = id;
    const clear = () => setParams((p) => { const n = new URLSearchParams(p); n.delete("idea"); return n; }, { replace: true });
    if (!UUID_RE.test(id)) { clear(); return; }
    supabase.from("ideas").select("*").eq("id", id).eq("is_published", true).maybeSingle().then(({ data }) => {
      clear();
      if (data) onIdea(data as Record<string, unknown>);
      else toast({ title: "That idea is no longer available" });
    }, () => { clear(); toast({ variant: "destructive", title: "Couldn't open that idea" }); });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
}
