export type Delivery = { id:string; conversationId:string; role:"assistant"|"user"; content:string };

// One stable message id across manual retries after a lost acknowledgement.
export function prepareDelivery(last: Delivery | null, conversationId:string, role:Delivery["role"], content:string):Delivery {
  return last && last.conversationId===conversationId && last.role===role && last.content===content
    ? last : {id:crypto.randomUUID(),conversationId,role,content};
}
export function matchesDelivery(input:Delivery, row:unknown) {
  if(!row || typeof row !== "object") return false;
  const r=row as Record<string,unknown>;
  return input.id===r.id && input.conversationId===r.conversation_id && input.content===r.content && input.role===r.role;
}
export function chatFailure(status:number, code:unknown):string {
  if (status===401) return "Sign in again to continue.";
  if (status===403) return "You don’t have access to this conversation.";
  if (status===429 && code==="provider_quota_exhausted") return "Free AI quota is exhausted. Try again after the limit resets.";
  if (status===429) return "Request limit reached. Try again later.";
  if (status===413) return "Shorten your message or attachment and try again.";
  if (status===503 && (code==="generation_paused" || code==="ai_spend_shutdown")) return "AI replies are paused.";
  if (status===504) return "The reply timed out. Please try again.";
  return "The assistant could not complete your request. Please try again.";
}
