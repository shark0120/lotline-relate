import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import init, { RelateDb } from "@relate/relate-wasm";
import { initialize, trace, addBatch, query, records } from "../app/graph.js";
import { notice, noticeCsv } from "../app/notice.js";
await init({
  module_or_path: await readFile(
    new URL(import.meta.resolve("@relate/relate-wasm/relate_bg.wasm")),
  ),
});
function fixture(t, scenario = "line") {
  const db = new RelateDb();
  t.after(() => db.free());
  assert.equal(initialize(db, scenario), "1.5.0");
  return db;
}
const snapshot = (db) => ({
  ...trace(db, "SES-7", "PREP-R1"),
  anchor: "SES-7",
});
const find = (s, id) => s.equipment.rows.find((r) => r.targetRun.id === id);
const blend = {
  parent: "SES-7",
  secondParent: "RICE-5",
  store: "ST-EQ",
  id: "MIX-9",
  meal: "Second sauce",
};
const mass = (db) => snapshot(db).impact[0].weight;
test("same line before cleaning, after verified cleaning, and missing time", (t) => {
  const db = fixture(t);
  const s = snapshot(db);
  assert.equal(find(s, "R2").status, "possible_contact");
  assert.equal(find(s, "R3").status, "boundary");
  assert.equal(find(s, "R3").cleaning.record, "QA-17");
  assert.equal(find(s, "R4").status, "unknown");
  assert.deepEqual(
    s.impact.map((x) => x.steps.at(-1).id),
    ["ST-EQ"],
  );
  for (const r of s.equipment.rows)
    assert.equal(r.steps.length, r.links.length + 1);
  assert.deepEqual(
    find(s, "R2").steps.map((n) => n.id),
    [
      "PO-7",
      "SES-7",
      "R1",
      "LINE-A",
      "R2",
      "LOT-R2",
      "DN-R2",
      "PREP-R2",
      "ST-MH",
    ],
  );
});
test("removing only the cleaning edge reopens the R3 inference; another line's cleaning cannot close it", (t) => {
  const db = fixture(t);
  query(
    db,
    "MATCH (c:Cleaning)-[r:SANITATION_BREAK]->(l:Line) DELETE r CREATE (c)-[:SANITATION_BREAK]->(:Line {id:'OTHER'})",
  );
  assert.equal(find(snapshot(db), "R3").status, "possible_contact");
});
test("unverified, overlapping or undated cleaning stays unresolved", (t) => {
  const db = fixture(t);
  for (const set of [
    "c.verified=false",
    "c.verified=true,c.finish=575",
    "c.finish=null",
    "c.finish=555,c.record=null",
  ]) {
    query(db, "MATCH (c:Cleaning) SET " + set);
    assert.equal(find(snapshot(db), "R3").status, "unknown");
  }
});
test("incomplete line coverage or overlapping run times stay unresolved; earlier run is skipped", (t) => {
  const db = fixture(t);
  query(db, "MATCH (l:Line) SET l.coverageFrom=509");
  assert.equal(find(snapshot(db), "R2").status, "unknown");
  query(db, "MATCH (r:Transformation {id:'R2'}) SET r.start=490");
  assert.equal(find(snapshot(db), "R2").status, "unknown");
  query(db, "MATCH (r:Transformation {id:'R2'}) SET r.start=400,r.finish=420");
  assert.equal(find(snapshot(db), "R2"), undefined);
});
test("same store still notified for a documented recipe path after a cleaning", (t) => {
  const db = fixture(t);
  query(
    db,
    "MATCH (l:Lot {id:'SES-7'}),(r:Transformation {id:'R3'}) CREATE (l)-[:INPUT_TO]->(r)",
  );
  const s = snapshot(db),
    report = notice(s, "line");
  assert.equal(find(s, "R3").status, "boundary");
  assert.equal(
    report.recipients.find((r) => r.store_id === "ST-HS").evidence[0].basis,
    "recorded_material",
  );
});
test("ratios, measured grams and missing/conflicting recipe records", (t) => {
  const db = fixture(t);
  assert.equal(mass(db).sourceG, 100);
  assert.equal(mass(db).inputs[0].runInputG, 1000);
  query(
    db,
    "MATCH ()-[w:INPUT_TO]->(:Transformation {id:'R1'}) SET w.ratio=null",
  );
  assert.equal(mass(db).sourceFraction, 0.25);
  query(
    db,
    "MATCH (:Lot {id:'SES-7'})-[w:INPUT_TO]->(:Transformation {id:'R1'}) SET w.ratio=0.8",
  );
  assert.equal(mass(db).sourceG, null);
  query(
    db,
    "MATCH (:Lot {id:'SES-7'})-[w:INPUT_TO]->(:Transformation {id:'R1'}) SET w.ratio=0.25,w.massG=null",
  );
  assert.equal(mass(db).sourceFraction, null);
  query(
    db,
    "MATCH (:Lot {id:'RICE-5'})-[w:INPUT_TO]->(:Transformation {id:'R1'}) SET w.ratio=0.75,w.massG=null",
  );
  assert.equal(mass(db).sourceG, 100);
  query(
    db,
    "MATCH ()-[w:DISPATCHED]->(:Shipment {id:'DN-R1'}) SET w.massG=null",
  );
  assert.equal(mass(db).sourceFraction, 0.25);
  assert.equal(mass(db).sourceG, null);
});
test("a second mix multiplies fractions, a split preserves composition, incomplete mass stays null", (t) => {
  const db = fixture(t);
  const { prep } = addBatch(db, {
    ...blend,
    parent: "LOT-R1",
    firstPct: 20,
    shippedG: 200,
  });
  let s = trace(db, "SES-7", prep);
  assert.equal(
    s.impact.find((x) => x.steps.at(-2).id === prep).weight.sourceG,
    10,
  );
  const next = addBatch(db, {
    ...blend,
    parent: blend.id,
    secondParent: null,
    id: "SPLIT-9",
    shippedG: 100,
  });
  s = trace(db, "SES-7", next.prep);
  assert.equal(
    s.impact.find((x) => x.steps.at(-2).id === next.prep).weight.sourceG,
    5,
  );
});
test("invalid recipe input rolls back; absent weights preserve old fixtures", (t) => {
  const db = fixture(t);
  const count = records(db).length;
  for (const invalid of [
    { firstG: 5 },
    { firstPct: 0 },
    { firstG: 5, secondG: 5, firstPct: 20 },
    { firstG: 5, secondG: 5, shippedG: 12 },
    { shippedG: -1 },
  ]) {
    assert.throws(() => addBatch(db, { ...blend, ...invalid }));
    assert.equal(records(db).length, count);
  }
  const legacy = fixture(t, "blend");
  const s = trace(legacy, "CH-41", "PREP-E1");
  assert.equal(s.impact.length, 2);
  assert.equal(s.impact[0].weight.sourceFraction, null);
  assert.equal(s.equipment.available, false);
});
test("draft notice selects recipients by basis; unknowns and boundaries kept in separate JSON evidence", (t) => {
  const db = fixture(t);
  const report = notice(snapshot(db), "line", new Date("2026-12-02T12:00:00Z"));
  assert.deepEqual(
    report.recipients.map((r) => r.store_id),
    ["ST-EQ", "ST-MH"],
  );
  const direct = report.recipients[0].evidence[0],
    possible = report.recipients[1].evidence[0];
  assert.equal(direct.weight.sourceG, 100);
  assert.equal(direct.consignee_contact, "st-eq@example.invalid");
  assert.equal(possible.weight, null);
  assert.equal(possible.shipped_g, 600);
  assert.equal(possible.line_evidence.line.log, "LOG-A");
  assert.deepEqual(
    report.review_queue.map((r) => r.prep_id),
    ["PREP-R4"],
  );
  assert.deepEqual(
    report.recorded_boundaries.map((r) => r.line_evidence.cleaning.id),
    ["CLEAN-17"],
  );
  assert(!noticeCsv(report).includes("ST-HS"));
  assert(!noticeCsv(report).includes("ST-UP"));
});
test("partial measured inputs must agree with complete ratios in a three-input recipe", (t) => {
  const db = fixture(t);
  query(
    db,
    "MATCH (r:Transformation {id:'R1'}) CREATE (:Lot {id:'EXTRA'})-[:INPUT_TO {ratio:0.25}]->(r)",
  );
  query(
    db,
    "MATCH (:Lot {id:'RICE-5'})-[w:INPUT_TO]->(:Transformation {id:'R1'}) SET w.ratio=0.5",
  );
  assert.equal(mass(db).sourceFraction, null);
  query(
    db,
    "MATCH (:Lot {id:'RICE-5'})-[w:INPUT_TO]->(:Transformation {id:'R1'}) SET w.massG=500",
  );
  assert.equal(mass(db).sourceG, 100);
});
test("one consignee can have multiple evidence bases; an empty anchor exports an empty recipient list", (t) => {
  const db = fixture(t);
  query(
    db,
    "MATCH (m:Meal {id:'PREP-R2'})-[s:SERVED_AT]->(:Store),(e:Store {id:'ST-EQ'}) DELETE s CREATE (m)-[:SERVED_AT]->(e)",
  );
  const report = notice(snapshot(db), "line");
  assert.deepEqual(
    report.recipients.map((r) => r.store_id),
    ["ST-EQ"],
  );
  assert.deepEqual(
    report.recipients[0].evidence.map((e) => e.basis),
    ["recorded_material", "possible_contact"],
  );
  const empty = notice(
    { ...trace(db, "ABSENT", "PREP-R1"), anchor: "ABSENT" },
    "line",
  );
  assert.equal(empty.recipients.length, 0);
  assert.equal(noticeCsv(empty).trim().split("\r\n").length, 1);
});
