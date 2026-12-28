import { expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { evaluateCios } from "@/lib/cios/engine";
import { CiosReport } from "./CiosReport";
import { CiosHistoryPanel } from "./CiosHistory";
it("renders a preliminary report without invented ratings", () => {
  expect(CiosHistoryPanel).toBeDefined();
  const inputs = { pilot: { mode: "Quick Check" } };
  render(<CiosReport inputs={inputs} result={evaluateCios(inputs, { pilot: true, approvedDecisionIds: [] })} />);
  expect(screen.getByText("Preliminary assessment")).toBeTruthy();
  expect(screen.getByText("Next experiment")).toBeTruthy();
  expect(screen.getByText("Awaiting review")).toBeTruthy();
});

import {useState} from "react";
import {vi} from "vitest";
import {fireEvent,cleanup} from "@testing-library/react";
import {QuestionCard} from "./QuestionCard";
import {pilotSpec} from "@/lib/questioning/pilot";
import type {AnswerMap} from "@/lib/questioning/types";
it("walks all seven Quick Check prompts through review and calculation",async()=>{
 cleanup();
 Element.prototype.scrollIntoView=vi.fn();
 const onRun=vi.fn();
 const spec=pilotSpec("Quick Check");
 function Journey(){
  const [a,set]=useState<AnswerMap>({});
  return <QuestionCard spec={spec} request={spec.title} ctx={{}} answers={a} onAnswers={set} onRun={onRun}/>;
 }
 render(<Journey/>);
 fireEvent.click(screen.getByRole("radio",{name:/^Idea/}));
 fireEvent.click(await screen.findByRole("radio",{name:/^idea$/i}));
 for(const f of spec.fields.slice(2)){
  fireEvent.change(await screen.findByLabelText(f.label),{target:{value:"A confirmed example"}});
  fireEvent.click(screen.getByRole("button",{name:"Continue"}));
 }
 fireEvent.click(await screen.findByRole("button",{name:"Calculate"}));
 expect(onRun).toHaveBeenCalledWith("full");
});

import { checkedReview } from "@/hooks/useCiosReviews";
import type { Observation, ReviewRecord } from "@/lib/cios/pilotEvidence";
it("checks a review against the immutable evidence set and strips client identity",()=>{
 const item:Observation={id:"record",dimension:"team",origin:"release",claim:"delivery",segment:"builders",kind:"Document",record:"release record",date:"2026-01-01",stance:"supports",provenance:"Self-reported"};
 const rating={reviewer:"asserted name",score:0,rationale:"Assessment",evidenceId:item.id};
 const review:ReviewRecord={reviewer_id:"db-identity",created_at:"2026-01-01",payload:{items:[item],ratings:{delivery:rating}}};
 const checked=checkedReview({items:[item]},review);
 expect(checked.reviewer_id).toBe("db-identity");
 expect(checked.payload.ratings.delivery).not.toHaveProperty("reviewer");
 expect(checked.payload.ratings.delivery.score).toBe(0);
 expect(()=>checkedReview({items:[{...item,id:"different"}]},review)).toThrow();
 expect(()=>checkedReview({items:[{...item,dimension:"market"}]},review)).toThrow();
 expect(()=>checkedReview({items:[{...item,provenance:"AI-inferred"}]},review)).toThrow();
 expect(()=>checkedReview({items:[item]},{...review,payload:{items:[item]}})).toThrow();
});
