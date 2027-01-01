import {it,expect} from "vitest";
import {prepareDelivery,matchesDelivery,chatFailure} from "./chatDelivery";
it("reuses an id only for the same outstanding message",()=>{
 const x=prepareDelivery(null,"a","user","hi");
 expect(prepareDelivery(x,"a","user","hi")).toBe(x);
 for(const y of [prepareDelivery(null,"a","user","hi"),prepareDelivery(x,"b","user","hi"),prepareDelivery(x,"a","user","bye"),prepareDelivery(x,"a","assistant","hi")]) expect(y.id).not.toBe(x.id);
});
it("a conflict is success only if the owner-visible row matches every field",()=>{
 const x=prepareDelivery(null,"a","user","hi");
 const row={...x,conversation_id:"a"};
 expect(matchesDelivery(x,row)).toBe(true);
 for(const v of [null,{...row,role:"assistant"},{...row,content:"other"},{...row,id:"other"},{...row,conversation_id:"b"}]) expect(matchesDelivery(x,v)).toBe(false);
});
it("never reflects upstream diagnostics or credentials",()=>{
 for(const status of [400,401,403,413,429,500,503,504]) expect(chatFailure(status,"secret")).not.toContain("secret");
 expect(chatFailure(429,"provider_quota_exhausted")).toContain("Free AI quota");
 expect(chatFailure(503,"generation_paused")).toContain("paused");
});
