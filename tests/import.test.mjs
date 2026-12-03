import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import init, { RelateDb } from "@relate/relate-wasm";
import { initialize, query, trace } from "../app/graph.js";
import { previewDispatches, importDispatches } from "../app/import.js";
import { notice } from "../app/notice.js";
import { dispatchLedger } from "../app/dispatch.js";

await init({module_or_path: await readFile(new URL(import.meta.resolve("@relate/relate-wasm/relate_bg.wasm")))});
const csv = await readFile(new URL("../app/dispatch-import-example.csv",import.meta.url),"utf8");
const count = db => query(db,"MATCH (n) RETURN count(n) AS n")[0].n;
function fixture(t) {
  const db = new RelateDb();
  t.after(() => db.free());
  initialize(db,"rejoin");
  return db;
}
function report(db, anchor = "SES-7") {
  return notice({anchor,...trace(db, anchor, "PREP-R1")}, "rejoin");
}
test("three dispatch notes add real destinations, retained source portions and no prep tickets", t => {
  const db = fixture(t), before = count(db);
  assert.equal(report(db).recipients.length,2);
  assert.deepEqual(previewDispatches(db,csv).map(r=>r.status),["New","New","New"]);
  assert.equal(count(db),before);
  assert.deepEqual(importDispatches(db,csv),{added:3,skipped:0});
  assert.equal(count(db),before+3);
  const n = report(db), ledger = dispatchLedger(n);
  assert.equal(n.recipients.length,4);
  assert.deepEqual(ledger.rows.filter(r=>r.id.startsWith("DN-WH")).map(r=>r.knownG),[50,80,null]);
  assert.deepEqual([ledger.knownSubtotal,ledger.unknownCount,ledger.overallG],[230,2,null]);
  const evidence = n.recipients.flatMap(r=>r.evidence).filter(e=>e.dispatch_id.startsWith("DN-WH"));
  assert.equal(evidence.length,4);
  assert.ok(evidence.every(e=>e.prep_id===null && e.shipped_date===null && e.relationships.at(-1)==="DESTINED_FOR"));
  assert.deepEqual(importDispatches(db,csv),{added:0,skipped:3});
  assert.equal(count(db),before+3);
  assert.equal(dispatchLedger(report(db,"DN-WH-01")).overallG,200);
});
test("invalid, conflicting, duplicate or stale input cannot partially write a sheet", t => {
  const db = fixture(t), before = count(db);
  const invalid = csv.replace("SES-B","MISSING");
  assert.equal(previewDispatches(db,invalid).at(-1).line,4);
  for (const bad of [invalid,csv.replace("ST-UP","MISSING"),csv.replace(",200",",-1"),csv.replace("DN-WH-03","DN-WH-01"),csv.replace("DN-WH-03","DN-R1"),csv.replace("shipped_g","grams")]) {
    assert.throws(()=>importDispatches(db,bad));
    assert.equal(count(db),before);
  }
  importDispatches(db,csv.replace("DN-WH-02","DN-OTHER").replace(",200",",199"));
  assert.throws(()=>importDispatches(db,csv),/different evidence/);
  assert.equal(count(db),before+3);
  const mixed = csv.replace("DN-WH-01","DN-NEW");
  assert.deepEqual(importDispatches(db,mixed),{added:2,skipped:1});
});
const slip = await readFile(new URL("../app/signed-weight-example.csv",import.meta.url),"utf8");
test("signed weight attaches once, preserves the unknown original and keeps the recipient set", t => {
  const db = fixture(t);
  importDispatches(db,csv);
  const initial = report(db);
  const before = count(db);
  assert.equal(previewDispatches(db,slip)[0].status,"Record measurement");
  assert.equal(count(db),before);
  assert.equal(importDispatches(db,slip).added,1);
  assert.equal(importDispatches(db,slip).skipped,1);
  assert.deepEqual(importDispatches(db,csv),{added:0,skipped:3});
  assert.equal(count(db),before+1);
  const [proof] = query(db,`MATCH (l:Lot)-[w:DISPATCHED]->(d:Shipment {id:'DN-WH-03'})-[:DESTINED_FOR]->(s:Store),
    (d)-[:HAS_WEIGHT_RECORD]->(m:WeightMeasurement)
    RETURN l.id AS lot,s.id AS store,w.massG AS original,m.grams AS grams,m.sourceRef AS ref`);
  assert.deepEqual(proof,{lot:"SES-B",store:"ST-HS",original:null,grams:60,ref:"SCALE-SLIP-403"});
  const after = report(db), ledger = dispatchLedger(after);
  assert.deepEqual(after.recipients.map(r=>r.store_id),initial.recipients.map(r=>r.store_id));
  assert.deepEqual([ledger.knownSubtotal,ledger.unknownCount,ledger.overallG],[290,1,null]);
  assert.equal(ledger.rows.find(r=>r.id==="DN-TOP").shippedG,null);
  const revised = after.recipients.flatMap(r=>r.evidence).filter(e=>e.weight_measurement);
  assert.equal(revised.length,1);
  assert.equal(revised[0].weight.sourceG,60);
  assert.equal(revised[0].weight_measurement.original_shipped_g,null);
});
test("invalid or conflicting slips fail without writing a second weight or redirecting a dispatch", t => {
  const db = fixture(t);
  assert.throws(()=>importDispatches(db,slip),/original dispatch/);
  importDispatches(db,csv);
  const before=count(db);
  for (const [from,to,message] of [
    ["ST-HS","ST-UP",/destination/],["SES-B","SES-A",/Lot/],["SCALE-SLIP-403","",/reference/],
    ["2026-12-02","2026-02-30",/valid measurement date/],[",60,",",0,",/positive measured/]
  ]) assert.throws(()=>importDispatches(db,slip.replace(from,to)),message);
  assert.throws(()=>importDispatches(db,slip.replace("DN-WH-03,SES-B","DN-WH-01,LOT-R1")),/already records 200 g/);
  assert.equal(count(db),before);
  importDispatches(db,slip);
  for (const conflict of [slip.replace(",60,",",59,"),slip.replace("403","404"),slip.replace("12-02","12-01")])
    assert.throws(()=>importDispatches(db,conflict),/existing measurement records 60 g/);
  assert.equal(count(db),before+1);
});
test("weigh slips use the Taipei calendar at preview and again at commit", t => {
  const db = fixture(t);
  importDispatches(db,csv);
  const before = count(db);
  const last = new Date("2026-12-02T15:59:59.999Z");
  const midnight = new Date("2026-12-02T16:00:00.000Z");
  for (const day of ["2026-12-01","2026-12-02"])
    assert.equal(previewDispatches(db,slip.replace("2026-12-02",day),last)[0].status,"Record measurement");
  const next = slip.replace("2026-12-02","2026-12-03");
  assert.equal(previewDispatches(db,next,midnight)[0].status,"Record measurement");
  assert.throws(()=>importDispatches(db,next,last),/after 2026-12-02 in Asia\/Taipei/);
  assert.throws(()=>importDispatches(db,slip.replace("2026-12-02","2099-01-01"),midnight),/after 2026-12-03/);
  assert.equal(count(db),before);
  assert.equal(importDispatches(db,next,midnight).added,1);
  const proof=query(db,"MATCH (m:WeightMeasurement) RETURN m.recordedAt AS utc,m.measuredOn AS day")[0];
  assert.deepEqual(proof,{utc:midnight.toISOString(),day:"2026-12-03"});
});
test("a historical slip dated after entry remains on hold after its date passes", t => {
  const db = fixture(t);
  importDispatches(db,csv);
  const signed = slip.replace("2026-12-02","2026-12-03");
  importDispatches(db,signed,new Date("2026-12-03T16:00:00Z"));
  // Reproduce the previous release's persisted shape and actual UTC entry order.
  query(db,"MATCH (m:WeightMeasurement) SET m.recordedAt='2026-12-02T11:29:02.000Z'");
  const before=count(db);
  const now=new Date("2026-12-05T00:00:00Z");
  const paths=trace(db,"SES-7","PREP-R1",now);
  const ledger=dispatchLedger(notice({anchor:"SES-7",...paths},"rejoin"));
  const row=ledger.rows.find(r=>r.id==="DN-WH-03");
  assert.deepEqual([row.shippedG,row.knownG,ledger.knownSubtotal,ledger.unknownCount],[null,null,230,2]);
  assert.equal(row.measurement.date_status,"review_required");
  assert.deepEqual([row.measurement.measured_g,row.measurement.original_shipped_g],[60,null]);
  assert.throws(()=>importDispatches(db,signed,now),/retained for date review/);
  assert.equal(count(db),before);
  assert.equal(query(db,"MATCH (m:WeightMeasurement) RETURN m.measuredOn AS day")[0].day,"2026-12-03");
});
const replacement = await readFile(new URL("../app/weight-replacement-example.csv",import.meta.url),"utf8");
test("a reviewed replacement retains two dated source records, counts one mass and is idempotent",t => {
  const db = new RelateDb();
  t.after(()=>db.free());
  initialize(db,"review");
  const now = new Date("2026-12-04T03:00:00Z");
  const current = () => dispatchLedger(notice({anchor:"SES-7",...trace(db,"SES-7","PREP-R1",now)},"review"));
  const start = count(db);
  assert.deepEqual([current().knownSubtotal,current().unknownCount],[230,2]);
  assert.equal(previewDispatches(db,replacement,now)[0].status,"Close date review");
  assert.equal(count(db),start);
  assert.equal(importDispatches(db,replacement,now).added,1);
  assert.equal(importDispatches(db,replacement,now).skipped,1);
  assert.equal(count(db),start+1);
  const l = current(), m = l.rows.find(r=>r.id==="DN-WH-03").measurement;
  assert.deepEqual([l.knownSubtotal,l.unknownCount,l.overallG],[295,1,null]);
  assert.deepEqual([m.measured_g,m.source_ref,m.reviewed_by,m.review_reason,m.superseded.measured_g,m.superseded.source_ref],
    [65,"QA-SCALE-R2","SUP-7","reweighed",60,"QA-SCALE"]);
  assert.deepEqual(query(db,`MATCH (:Lot)-[w:DISPATCHED]->(d:Shipment {id:'DN-WH-03'})-[:HAS_WEIGHT_RECORD]->(m:WeightMeasurement)<-[:SUPERSEDES]-(r:WeightReview)
    RETURN w.massG AS original, m.recordedAt AS entered, r.recordedAt AS closed`),
    [{original:null,entered:"2026-12-02T11:30:00.000Z",closed:now.toISOString()}]);
  for (const conflict of [replacement.replace(",65,",",66,"),replacement.replace("SUP-7","SUP-8"),
    replacement.replace("reweighed","corrected_slip")])
    assert.throws(()=>importDispatches(db,conflict,now),/already closed/);
  assert.deepEqual(importDispatches(db,csv,now),{added:0,skipped:3});
  assert.equal(count(db),start+1);
});
test("insufficient evidence, changed destination, an accepted weight or missing prior slip cannot close a review",t=>{
  const db = new RelateDb();
  t.after(()=>db.free());
  initialize(db,"review");
  const now = new Date("2026-12-04T03:00:00Z");
  const start = count(db);
  for(const [from,to] of [["QA-SCALE-R2",""],["QA-SCALE-R2","QA-SCALE"],[",QA-SCALE,",",WRONG,"],
    ["SUP-7",""],["reweighed",""],["ST-HS","ST-UP"],["SES-B","SES-A"],["2026-12-02","2099-01-01"],[",65,",",,"]])
    assert.throws(()=>importDispatches(db,replacement.replace(from,to),now));
  assert.equal(count(db),start);
  const fresh=fixture(t);
  importDispatches(fresh,csv,now);
  assert.throws(()=>importDispatches(fresh,replacement,now),/No previous weight/);
  importDispatches(fresh,slip.replace("SCALE-SLIP-403","QA-SCALE"),now);
  assert.throws(()=>importDispatches(fresh,replacement,now),/accepted/);
});
test("equipment evidence also reaches dispatch-only destinations with cleaning and unknown boundaries intact", t => {
  const db = fixture(t);
  const header = csv.split(/\r?\n/)[0];
  importDispatches(db,header+"\nDN-BEFORE,LOT-R2,ST-UP,\nDN-AFTER,LOT-R3,ST-UP,20\nDN-TIME,LOT-R4,ST-EQ,");
  const n = report(db);
  assert.ok(n.recipients.flatMap(r=>r.evidence).some(e=>e.dispatch_id==="DN-BEFORE" && e.basis==="possible_contact" && e.prep_id===null));
  assert.ok(n.recorded_boundaries.some(e=>e.dispatch_id==="DN-AFTER" && e.line_evidence.cleaning.id==="CLEAN-17"));
  assert.ok(n.review_queue.some(e=>e.dispatch_id==="DN-TIME"));
  importDispatches(db,slip.replace("DN-WH-03,SES-B,ST-HS","DN-BEFORE,LOT-R2,ST-UP"));
  const weighed=report(db);
  const contact=weighed.recipients.flatMap(r=>r.evidence).find(e=>e.dispatch_id==="DN-BEFORE");
  assert.equal(contact.weight_measurement.measured_g,60);
  assert.equal(contact.weight,null);
  const row=dispatchLedger(weighed).rows.find(r=>r.id==="DN-BEFORE");
  assert.deepEqual([row.shippedG,row.knownG,row.status],[60,null,"equipment_only"]);
});
