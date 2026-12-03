import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import init,{RelateDb} from "@relate/relate-wasm";
import { initialize,query } from "../app/graph.js";
import { followupSnapshot,recordFollowup } from "../app/followup.js";
import { notice,dispatchCsv,handoverCsv } from "../app/notice.js";

await init({module_or_path:await readFile(new URL(import.meta.resolve("@relate/relate-wasm/relate_bg.wasm")))});
const now=new Date("2026-12-03T00:00:00Z");
const attempt={anchor:"SES-7",store_id:"ST-EQ",reference:"CALL-EQ-01",kind:"attempted",
  channel:"phone",occurred_on:"2026-12-01",operator:"SHIFT-A",confirmed_by:""};
const reply={...attempt,reference:"REPLY-EQ-02",kind:"confirmed",occurred_on:"2026-12-02",
  channel:"email",operator:"SHIFT-B",confirmed_by:"East Quay duty manager"};
function setup(t) {
  const db=new RelateDb();
  t.after(()=>db.free());
  initialize(db,"review");
  return db;
}
const report=(db,anchor="SES-7")=>notice({anchor,...followupSnapshot(db,anchor,"PREP-R1")},"review",now);
const log=(db,entry)=>recordFollowup(db,"review",entry,now);

test("one confirmed store across six paths; receipt and attempted evidence persist without changing exposure or grams",t=>{
  const db=setup(t), before=report(db);
  assert.equal(before.recipients.length,4);
  assert.ok(before.recipients.every(r=>r.follow_up.status==="pending"));
  log(db,attempt); log(db,reply);
  assert.deepEqual(log(db,{...reply,reference:"reply-eq-02"}),{duplicate:true});
  log(db,{...attempt,reference:"CALL-MH-01",store_id:"ST-MH"});
  log(db,{...attempt,reference:"LATE-ENTRY",occurred_on:"2026-12-03"});
  const after=report(db), east=after.recipients.find(r=>r.store_id==="ST-EQ");
  assert.deepEqual(after.recipients.map(r=>r.follow_up.status),["confirmed","pending","attempted","pending"]);
  assert.equal(east.evidence.length,6);
  assert.equal(east.follow_up.basis.reference,"REPLY-EQ-02");
  assert.equal(east.follow_up.history.length,3);
  assert.equal(east.follow_up.basis.confirmed_by,reply.confirmed_by);
  assert.deepEqual(after.recipients.map(r=>r.evidence),before.recipients.map(r=>r.evidence));
  assert.equal(dispatchCsv(after),dispatchCsv(before));
  assert.equal(handoverCsv(after).trim().split("\r\n").length,5);
  assert.ok(report(db,"DN-WH-01").recipients.every(r=>r.follow_up.status==="pending"));
});
test("missing respondent, bad date, mismatched reference or ineligible recipient writes no history",t=>{
  const db=setup(t);
  log(db,attempt);
  for(const e of [{...reply,confirmed_by:""}, {...reply,occurred_on:"2026-12-04"}, {...reply,occurred_on:"2026-02-30"},
    {...reply,operator:""}, {...reply,reference:""}, {...attempt,store_id:"ST-UP"},
    {...reply,anchor:"DN-WH-01"}, {...attempt,confirmed_by:"Someone"}]) assert.throws(()=>log(db,e));
  assert.equal(query(db,"MATCH (n:FollowUp) RETURN count(n) AS count")[0].count,1);
  assert.equal(report(db).recipients.find(r=>r.store_id==="ST-EQ").follow_up.status,"attempted");
});

const correction = {...attempt,kind:"receipt_correction",reference:"ERR-EQ-03",target_reference:reply.reference,
  target_incident:"DRILL-REVIEW-SES-7",reason:"Store reports the reply concerned the separate rice drill.",occurred_on:"2026-12-03"};
const eastState=(db,anchor)=>report(db,anchor).recipients.find(r=>r.store_id==="ST-EQ").follow_up;

test("one correction preserves the original and restores the last attempt; replay and conflicts leave the graph intact",t=>{
  const db=setup(t);
  log(db,attempt); log(db,reply);
  const before=report(db),original=eastState(db).basis;
  assert.deepEqual(log(db,correction),{duplicate:false});
  assert.deepEqual(log(db,correction),{duplicate:true});
  const state=eastState(db);
  assert.equal(state.status,"attempted");
  assert.equal(state.basis.reference,attempt.reference);
  assert.deepEqual(state.history.find(e=>e.reference===reply.reference),original);
  assert.deepEqual(state.latest_correction.correction,{target_reference:reply.reference,incident_id:correction.target_incident,
    reason:correction.reason,previous_status:"confirmed",resulting_status:"attempted"});
  for (const changed of [{reason:"Another reason"},{reference:"ERR-SECOND"},{target_reference:attempt.reference,reference:"ERR-ATTEMPT"}])
    assert.throws(()=>log(db,{...correction,...changed}));
  assert.equal(state.history.length,3);
  assert.equal(eastState(db).history.length,3);
  assert.deepEqual(query(db,"MATCH (c:FollowUp)-[:RETRACTS_RECEIPT]->(t:FollowUp) RETURN c.reference AS c, t.reference AS t"),[{c:correction.reference,t:reply.reference}]);
  assert.deepEqual(report(db).recipients.map(r=>r.evidence),before.recipients.map(r=>r.evidence));
  assert.equal(dispatchCsv(report(db)),dispatchCsv(before));
});

test("a second valid reply keeps the store confirmed; withdrawing the last reply with no attempt restores needs contact",t=>{
  const db=setup(t);
  log(db,{...reply,reference:"OTHER-RECEIPT"});log(db,reply);log(db,correction);
  assert.equal(eastState(db).basis.reference,"OTHER-RECEIPT");
  assert.equal(eastState(db).latest_correction.correction.resulting_status,"confirmed");
  log(db,{...correction,reference:"ERR-04",target_reference:"OTHER-RECEIPT"});
  const state=eastState(db);
  assert.equal(state.status,"pending");
  assert.equal(state.basis,null);
  assert.equal(state.history.length,4);
  assert.match(handoverCsv(report(db)),/OTHER-RECEIPT/);
});

test("corrections require a matching store, incident, reference, reason and chronology even when references coincide",t=>{
  const db=setup(t);
  log(db,reply);log(db,{...reply,anchor:"DN-R1"});log(db,{...reply,store_id:"ST-MH",reference:"MH-REPLY"});
  for (const changed of [{target_incident:"DRILL-REVIEW-DN-R1"},{anchor:"DN-R1"},{store_id:"ST-MH"},{target_reference:"MH-REPLY"},
    {target_reference:""},{reason:" "},{reason:"x".repeat(241)},{occurred_on:"2026-12-01"}])
    assert.throws(()=>log(db,{...correction,...changed}));
  assert.equal(query(db,"MATCH (n:FollowUp) RETURN count(n) AS n")[0].n,3);
  log(db,correction);
  assert.equal(eastState(db).status,"pending");
  assert.equal(eastState(db,"DN-R1").status,"confirmed");
  assert.equal(report(db).recipients.find(r=>r.store_id==="ST-MH").follow_up.status,"confirmed");
});
