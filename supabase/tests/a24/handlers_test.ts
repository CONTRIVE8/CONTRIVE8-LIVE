// Offline only. Capture actual Deno.serve registrations. No listen or network grants.
import { devProject } from "../../functions/_shared/gemini.ts";
import { defaultWorkload } from "../../functions/_shared/aiProvider.ts";
const features = [
  "ai-chat","ai-mentor","admin-intelligence","role-intelligence","strategy-builder",
  "hackradar-ingest","idea-generator","idea-validator","idea-explorer","idea-evolution",
  "pitch-feedback","pitch-deck-generator","pitch-evaluate","pitch-regenerate","pitch-regenerator",
];
const secret = "offline-placeholder";
const encode = (v: object) => btoa(JSON.stringify(v)).replace(/=/g,"").replaceAll("+","-").replaceAll("/","_");
const sub = "00000000-0000-4000-8000-000000000123";
const token = encode({alg:"HS256",typ:"JWT"})+"."+encode({sub,exp:4102444800,role:"authenticated"})+".YWJj";
for (const feature of features) Deno.test(feature+" offline handler boundary", async () => {
  if (Deno.env.get("SUPABASE_URL") !== devProject || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") !== secret) throw Error("Run with offline fixture only");
  const original = Deno.serve, fetchBefore = globalThis.fetch;
  type Handler = (req:Request)=>Promise<Response>;
  let handler: Handler | undefined;
  const unexpected: string[] = [];
  try {
    Object.assign(Deno,{serve:(h:Handler)=>{handler=h;}});
    globalThis.fetch = async (input, init) => {
      const req = new Request(input,init);
      const url = new URL(req.url);
      if (url.origin === devProject) {
        if (url.pathname === "/auth/v1/user") return req.headers.get("authorization")==="Bearer "+token ?
          Response.json({id:sub,role:"authenticated"}) : Response.json({message:"Invalid"},{status:401});
        if (url.pathname === "/rest/v1/ai_conversations") {
          if (url.searchParams.get("user_id") !== "eq."+sub) unexpected.push("missing verified identity");
          return Response.json(url.searchParams.get("id") === "eq.owned" ?
            [{id:"owned",user_id:sub,module_type:"general",workspace_id:null}] : []);
        }
        if (url.pathname === "/rest/v1/ai_settings") return Response.json([{modules_enabled:{chat:true}}]);
        if (url.pathname === "/rest/v1/rpc/has_role") return Response.json(false);
      }
      unexpected.push("unexpected outbound attempt");
      throw Error("Network forbidden");
    };
    await import("../../functions/"+feature+"/index.ts");
    if (!handler || !defaultWorkload(feature)) throw Error("Missing registration");
    const call = async (bearer:string,status:number,body="{}")=>{
      const r=await handler!(new Request("http://localhost/"+feature,{method:"POST",body,
        headers:{"Content-Type":"application/json",...(bearer?{Authorization:"Bearer "+bearer}:{})}}));
      const result=await r.text();
      if(r.status!==status) throw Error("Expected "+status+" received "+r.status);
      const payload = result+JSON.stringify([...r.headers]);
      if(payload.includes(secret)||payload.includes(token)||unexpected.length) throw Error("Isolation failure");
      if(status===503 && JSON.parse(result).code!=="generation_paused") throw Error("Unexpected hold");
    };
    await call("",401);
    await call("invalid",401);
    if(feature==="ai-chat") {
      for (const input of ["{","null","{}",'{"messages":[]}', '{"messages":[{"role":"user","content":" "}] }',
        '{"messages":[{"role":"system","content":"invalid"},{"role":"user","content":"test"}]}',
        '{"messages":[{"role":"user","content":3}]}']) await call(token,400,input);
    }
    if(feature==="ai-chat") {
      const chat={messages:[{role:"user",content:"test"}],moduleType:"general"};
      await call(token,400,JSON.stringify(chat));
      await call(token,403,JSON.stringify({...chat,conversationId:"foreign",userId:"B"}));
      await call(token,403,JSON.stringify({...chat,conversationId:"owned",workspaceId:"foreign"}));
    }
    await call(token,feature==="hackradar-ingest"?403:503,JSON.stringify({messages:[{role:"user",content:"offline"}],conversationId:"owned",moduleType:"general"}));
  } finally {
    Object.assign(Deno,{serve:original});
    globalThis.fetch=fetchBefore;
  }
});
