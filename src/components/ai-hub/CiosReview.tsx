import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";

import type { EvalRecord } from "@/lib/cios/snapshot";
import { founderPortfolio, type Portfolio } from "@/lib/cios/pilotEvidence";
import { CiosEvidence } from "./CiosEvidence";
import { CiosPilotReport } from "./CiosPilotReport";

import { reviewedResult, usePilotReview, reviewDb as db, checkedReview } from "@/hooks/useCiosReviews";
export function CiosReview({ row }: { row: EvalRecord }) {
  const { user } = useAuth(),
    qc = useQueryClient();
  const reviews = usePilotReview(row);
  const allowed = useQuery({
    queryKey: ["cios-review-access", user?.id, row.id],
    enabled: !!user,
    queryFn: async () => {
      const r = await db.rpc("cios_can_review", { evaluation: row.id });
      if (r.error) throw r.error;
      return r.data;
    },
  });
  const [draft, setDraft] = useState(() => founderPortfolio(row.inputs.pilot?.portfolio));
  const save = useMutation({
    mutationFn: async (payload: Portfolio) => {
      const checked = checkedReview(row.inputs.pilot?.portfolio, {
        reviewer_id: user!.id, created_at: "", payload: {
        ...payload,
        items: payload.items.map(({ id, weight, quality }) => ({ id, weight, quality })) as Portfolio["items"] },
      });
      const { error } = await db.from("cios_reviews").insert({ evaluation_id: row.id, payload: checked.payload });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["cios-reviews", user?.id, row.id] }),
  });
  const latest = reviews.data?.accepted[0];
  return (
    <div className="space-y-3">
      {(allowed.isError || reviews.isError) && <p role="alert">Could not load reviews. Showing the original assessment.</p>}
      {!!reviews.data?.rejected && <p role="alert">{reviews.data.rejected} invalid review(s) excluded.</p>}
      {latest && (
        <p className="break-all text-xs">
          Mentor review · {new Date(latest.created_at).toLocaleString()} · {latest.reviewer_id}
        </p>
      )}
      <CiosPilotReport result={reviewedResult(row, latest)} inputs={row.inputs} savedAt={row.created_at} />
      {row.workspace_id && draft.items.map(i => i.documentId && <DownloadRecord key={i.id} workspace={row.workspace_id!} id={i.documentId} claim={i.claim}/>)}
      {reviews.data?.accepted.map((r) => (
        <details key={r.created_at}>
          <summary>Review inputs · {new Date(r.created_at).toLocaleString()}</summary>
          <pre className="whitespace-pre-wrap break-all text-xs">{JSON.stringify(r.payload, null, 2)}</pre>
        </details>
      ))}
      {allowed.data && !!draft.items.length && (
        <details>
          <summary>Submit mentor review</summary>
          <CiosEvidence value={draft} onChange={setDraft} reviewer={user!.id} />
          <button
            className="rounded bg-primary p-2 text-primary-foreground"
            disabled={save.isPending || save.isSuccess}
            onClick={() => save.mutate(draft)}
          >
            Save review
          </button>
          {save.isError && <p role="alert">Review could not be saved. Check your access and ratings.</p>}
          {save.isSuccess && <p>Review saved</p>}
        </details>
      )}
    </div>
  );
}

// Resolve the ID in the active evaluation workspace and download with the current JWT.
// Never follow URLs from founder input, or put signed URLs into the assessment.
function DownloadRecord({ workspace, id, claim }: {workspace:string; id:string; claim:string}) {
  const download = useMutation({
    mutationFn: async () => {
      const {data,error}=await supabase.from("idea_documents").select("name,file_url,user_id").eq("workspace_id",workspace).eq("id",id).single();
      if (error || !data) throw new Error("Record unavailable");
      const path=data.file_url;
      if (!path.startsWith(data.user_id+"/"+workspace+"/") || path.split("/").length!==3 || !/^[\w. ()-]+$/.test(path.split("/")[2]) || path.endsWith("/..") || path.endsWith("/."))
        throw new Error("Invalid document reference");
      const file=await supabase.storage.from("idea-documents").download(path);
      if (file.error || !file.data) throw new Error("Document unavailable");
      const href=URL.createObjectURL(file.data);
      const link=document.createElement("a");
      link.href=href;
      link.download=data.name;
      link.click();
      setTimeout(()=>URL.revokeObjectURL(href),30000);
    }
  });
  return <div><button type="button" disabled={download.isPending} className="underline" onClick={()=>download.mutate()}>Download evidence · {claim}</button>
  {download.isError&&<p role="alert">File unavailable or access denied.</p>}</div>;
}
