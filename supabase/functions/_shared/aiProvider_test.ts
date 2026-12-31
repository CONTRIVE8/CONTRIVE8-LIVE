import { resolveCandidate, requireGeneration, workloadPermitted, WORKLOADS, type Candidate } from "./aiProvider.ts";
import { geminiAdapter } from "./gemini.ts";
const route = (workload: Candidate["workload"]): Candidate => ({
 version:1,workload,provider:"google-gemini",model:"gemini-3.5-flash-lite",generation_allowed:false,
 reason:"phase_a2_hold",account_verified:false,streaming:true,structured_json:true,input_limit:1048576,output_limit:65536,quotas:{rpm:15,tpm:250000,rpd:500},
});
async function rejects(action: () => unknown) {
 try {await action();} catch {return;}
 throw new Error("Unexpectedly accepted");
}
Deno.test("all 13 workloads resolve explicit candidate only", async () => {
 for(const w of WORKLOADS) {
  let calls=0;
  const r=await resolveCandidate(w, x=>{calls++;return Promise.resolve(route(x));});
  if(r.generation_allowed || r.model!==route(w).model || calls!==1) throw new Error("Invalid route");
 }
});
Deno.test("reject malformed, incompatible, unsafe and activation decisions",async()=>{
 for(const invalid of [
  {...route("coding"),generation_allowed:true},
  {...route("coding"),provider:"groq"},
  {...route("coding"),model:"https://evil.invalid"},
  {...route("coding"),streaming:false},
  {...route("coding"),quotas:{rpm:-1,tpm:1,rpd:1}},
  {...route("coding"),workload:"general_chat"},
  null,
 ]) await rejects(()=>resolveCandidate("coding",()=>Promise.resolve(invalid)));
 await rejects(()=>resolveCandidate("unknown" as never,()=>Promise.resolve(route("coding"))));
});
Deno.test("unassigned route is not replaced; no provider activation even for verified metadata",async()=>{
 const result=await resolveCandidate("coding",()=>Promise.resolve({version:2,workload:"coding",generation_allowed:false,reason:"unassigned"}));
 if(result.model) throw new Error("Fallback");
 await rejects(()=>requireGeneration({...route("coding"),account_verified:true}));
 await rejects(()=>geminiAdapter.request(route("coding"),{messages:[{role:"user",content:"local test"}]}));
});

Deno.test("workload does not expand feature authorization",()=>{
 if(!workloadPermitted("ai-chat","coding") || !workloadPermitted("pitch-feedback","pitch_studio") ||
    workloadPermitted("ai-chat","admin_intelligence") || workloadPermitted("unknown","general_chat") ||
    workloadPermitted("constructor","coding")) throw new Error("Unauthorized workload");
});

Deno.test("revision 2 Flash 3.8 zero quotas never authorize any of the 13 workloads",async()=>{
 for(const w of WORKLOADS) {
   const r=await resolveCandidate(w,async()=>({...route(w),version:2,model:"gemini-3.8-flash",quotas:{rpm:0,tpm:0,rpd:0}}));
   if(r.model!=="gemini-3.8-flash"||r.account_verified!==false||r.generation_allowed!==false) throw Error("Unsafe selection");
   await rejects(()=>requireGeneration(r));
 }
});
