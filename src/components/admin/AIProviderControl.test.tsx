import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AIProviderControlView, type ControlSnapshot } from "./AIProviderControl";

const a="gemini-3.5-flash-lite", b="gemini-3-flash-preview";
const fixture:ControlSnapshot={
 version:2,generation_enabled:false,database_shutdown:true,
 config:{primary:a,mode:"free_only",providers:{"google-gemini":true,groq:false},models:{[a]:true,[b]:true},assignments:{general_chat:a,coding:a},quotas:{[a]:{rpm:15,tpm:250000,rpd:500},[b]:{rpm:5,tpm:250000,rpd:20}}},
 providers:[{id:"google-gemini",display_name:"Google Gemini",api_interface:"REST",adapter_supported:true},{id:"groq",display_name:"Groq",api_interface:"REST",adapter_supported:false}],
 models:[a,b].map((id,i)=>({id,provider_id:"google-gemini",display_name:i?"Flash Preview":"Flash Lite",api_model:id,account_verified:false,verification_note:"Pending",input_limit:1048576,output_limit:65536,streaming:true,structured_json:true,tool_calling:true,rpm:i?5:15,tpm:250000,rpd:i?20:500})),
 workloads:["general_chat","coding"],
 history:[{version:2,actor_id:null,created_at:"2026-12-30T00:00:00Z",rollback_of:null},{version:1,actor_id:null,created_at:"2026-12-29T00:00:00Z",rollback_of:null}],
 usage:{calls:0,input_tokens:null,output_tokens:null,avg_latency_ms:null,recorded_cost:null,unknown_cost_calls:0},
};
const workloads = ["general_chat","coding","startup_intelligence","idea_generator","idea_validator","idea_explorer_evolution","pitch_studio","pitch_deck","strategy_builder","role_intelligence","hackradar","admin_intelligence","mentor_ai"];
const fullFixture: ControlSnapshot = {...fixture,workloads,config:{...fixture.config,assignments:Object.fromEntries(workloads.map(w=>[w,a]))}};
describe("AI provider candidate controls",()=>{
 it("saves explicit assignment and original version, with no activation or fallback",()=>{
  const save=vi.fn();render(<AIProviderControlView snapshot={fixture} onSave={save}/>);
  fireEvent.change(screen.getByLabelText("Coding & technical assistance"),{target:{value:b}});
  fireEvent.click(screen.getByRole("button",{name:"Save candidate configuration"}));
  expect(save).toHaveBeenCalledWith(expect.objectContaining({mode:"free_only",assignments:{general_chat:a,coding:b}}),2);
  expect(screen.getByText(/Generation blocked/)).toBeTruthy();
 });
 it("disabling candidate clears its assignments, never silently selects another",()=>{
  const save=vi.fn();render(<AIProviderControlView snapshot={fixture} onSave={save}/>);
  fireEvent.click(screen.getByLabelText("Register Flash Lite"));
  fireEvent.click(screen.getByRole("button",{name:"Save candidate configuration"}));
  expect(save).toHaveBeenCalledWith(expect.objectContaining({primary:null,assignments:{general_chat:null,coding:null}}),2);
 });
 it("read-only preview cannot change configuration or shutdown",()=>{
  render(<AIProviderControlView snapshot={fixture} readOnly/>);
  expect((screen.getByLabelText("Register Flash Lite") as HTMLInputElement).disabled).toBe(true);
  expect((screen.getByLabelText("Primary model proposal") as HTMLSelectElement).disabled).toBe(true);
  expect((screen.getByRole("button",{name:"Emergency shutdown"}) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button",{name:"Save candidate configuration"}) as HTMLButtonElement).disabled).toBe(true);
 });
 it("rollback passes expected version only after confirmation",()=>{
  const rollback=vi.fn();render(<AIProviderControlView snapshot={fixture} onRollback={rollback}/>);
  fireEvent.click(screen.getAllByRole("button",{name:"Restore candidate snapshot"})[1]);
  expect(rollback).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Confirm"}));
  expect(rollback).toHaveBeenCalledWith(1,2);
 });
});

describe("Phase A2.1 complete candidate registry",()=>{
 it("renders both models, both providers, all 13 named assignments, history and blocked generation",()=>{
  render(<AIProviderControlView snapshot={fullFixture}/>);
  expect(screen.getByText("Google Gemini")).toBeTruthy();
  expect(screen.getByText("Groq")).toBeTruthy();
  expect(screen.getByText("Version 2")).toBeTruthy();
  expect(screen.getByText(/Generation blocked/)).toBeTruthy();
  expect(screen.getByText(/Database spending shutdown: ON/)).toBeTruthy();
  const selects=screen.getAllByRole("combobox");
  expect(selects).toHaveLength(14); // 13 assignments plus primary proposal
  for(const select of selects) {
   expect((select as HTMLSelectElement).value).toBe(a);
   expect(select.getAttribute("aria-label")).toBeTruthy();
  }
 });
 it("shows server-side validation errors; disabled spend shutdown remains visible",()=>{
  render(<AIProviderControlView snapshot={fullFixture} error="Configuration changed; reload before saving"/>);
  expect(screen.getByRole("alert").textContent).toContain("Configuration changed");
  expect((screen.getByRole("button",{name:"Emergency shutdown"}) as HTMLButtonElement).disabled).toBe(true);
 });
});
