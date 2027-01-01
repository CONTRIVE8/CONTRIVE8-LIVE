import { phase1Available } from "./phase1Availability";

// This is a UI hint. The server reauthorizes every request independently.
export async function checkChatReadiness(
  url: string | undefined, signedIn: boolean,
  read: () => Promise<{data: unknown; error: unknown}>,
): Promise<boolean> {
  if (!signedIn || !phase1Available(url)) return false;
  try {
    const {data,error} = await read();
    if (error || !data || typeof data !== "object") return false;
    const reply = data as Record<string,unknown>;
    return reply.protocol === 1 && reply.workload === "general_chat" && reply.ready === true;
  } catch { return false; }
}
