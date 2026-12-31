import { mayIndex, rankContext, type Memory } from "./memoryPolicy.ts";
const ctx = {owner:"A", project:"P", conversation:"C"};
const row: Memory = {...ctx,id:"1",scope:"conversation",approved:true,sensitive:false,deleted:false,revision:2,text:"Preference"};
const on = {conversation:true,project:true,personal:true,write:true,retrieve:true};
const hit = {row, indexedRevision:2, similarity:0.8};
function check(value: boolean) { if(!value) throw Error("Policy mismatch"); }
Deno.test("memory is off by default",()=>{
 check(!mayIndex(ctx,row) && !rankContext(ctx,[hit],0.5).length);
});
for(const override of [{owner:"B"},{conversation:"X"},{project:"X"},{deleted:true},{sensitive:true},{approved:false},{scope:"personal" as const}]) {
 Deno.test("deny write and read " + JSON.stringify(override),()=>{
   const other = {...row,...override};
   check(!mayIndex(ctx,other,on) && !rankContext(ctx,[{...hit,row:other}],0.5,on).length);
 });
}
Deno.test("project and personal scopes require independent consent and valid bindings",()=>{
 for(const scope of ["personal","project"] as const) {
   const item = {...row,scope,conversation:null,project:scope==="personal"?null:"P"};
   check(mayIndex(ctx,item,on) && !mayIndex(ctx,item,{...on,[scope]:false}));
   check(!mayIndex({...ctx,owner:"B"},item,on));
   check(mayIndex({...ctx,project:"Q"},item,on) === (scope==="personal"));
 }
});
Deno.test("rank only current eligible revisions and deduplicate",()=>{
 const hits=[hit,{...hit,similarity:0.95,row:{...row,id:"2"}}];
 check(rankContext(ctx,hits,0.8,on).map(x=>x.id).join()==="2");
 for(const invalid of [{indexedRevision:1},{similarity:NaN},{similarity:0.79},{similarity:2}])
   check(!rankContext(ctx,[{...hit,...invalid}],0.8,on).length);
});

Deno.test("unlinked project history cannot inherit project or prior project-bound conversation memory",()=>{
 const unlinked={...ctx,project:null};
 for(const entry of [row,{...row,scope:"project" as const,conversation:null}]){
   check(!mayIndex(unlinked,entry,on));
   check(!rankContext(unlinked,[{...hit,row:entry}],0.5,on).length);
 }
});
Deno.test("withdrawn write and retrieval consent take effect independently",()=>{
 check(!mayIndex(ctx,row,{...on,write:false}));
 check(!rankContext(ctx,[hit],0.5,{...on,retrieve:false}).length);
 check(!rankContext(ctx,[hit],0.5,{...on,conversation:false}).length);
});
