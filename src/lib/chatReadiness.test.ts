import { expect, it, vi } from "vitest";
import { checkChatReadiness } from "./chatReadiness";
const dev = "https://pvtjbwhwehujmywfgtjj.supabase.co";
const valid = {protocol:1, workload:"general_chat", ready:true};
it("does not probe outside DEV or before sign-in",async()=>{
  const read = vi.fn();
  for (const url of [undefined,dev+".invalid","https://example.org"]) expect(await checkChatReadiness(url,true,read)).toBe(false);
  expect(await checkChatReadiness(dev,false,read)).toBe(false);
  expect(read).not.toHaveBeenCalled();
});
it("fails closed on a paused, incompatible or failed endpoint",async()=>{
  for (const data of [null,{}, {...valid,ready:false},{...valid,ready:"true"},{...valid,protocol:2},{...valid,workload:"mentor_ai"}])
    expect(await checkChatReadiness(dev,true,async()=>({data,error:null}))).toBe(false);
  expect(await checkChatReadiness(dev,true,async()=>({data:valid,error:"401"}))).toBe(false);
  expect(await checkChatReadiness(dev,true,async()=>{throw Error()})).toBe(false);
});
it("accepts only the positive general chat contract",async()=>{
  expect(await checkChatReadiness(dev,true,async()=>({data:valid,error:null}))).toBe(true);
});
