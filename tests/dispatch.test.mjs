import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import init, { RelateDb } from "@relate/relate-wasm";
import { initialize, query, trace } from "../app/graph.js";
import { notice, noticeCsv } from "../app/notice.js";
import { dispatchLedger } from "../app/dispatch.js";
await init({
  module_or_path: await readFile(
    new URL(import.meta.resolve("@relate/relate-wasm/relate_bg.wasm")),
  ),
});
function dbFor(t, exercise = "rejoin") {
  const db = new RelateDb();
  t.after(() => db.free());
  initialize(db, exercise);
  return db;
}
function ledger(db, anchor) {
  return dispatchLedger(
    notice({ ...trace(db, anchor, "PREP-R1"), anchor }, "rejoin"),
  );
}

test("rollup retains two branches, two arrivals and one estimate per physical dispatch", (t) => {
  const db = dbFor(t);
  const l = ledger(db, "SES-7");
  assert.deepEqual(
    l.rows.map((r) => [r.id, r.knownG, r.status]),
    [
      ["DN-R1", 100, "known"],
      ["DN-R2", null, "equipment_only"],
      ["DN-TOP", null, "unknown"],
    ],
  );
  assert.equal(l.knownSubtotal, 100);
  assert.equal(l.unknownCount, 1);
  assert.equal(l.overallG, null);
  assert.equal(l.overallStatus, "unknown");
});
test("a shipped lot or dispatch counts once across upstream suppliers, prep tickets and receiving stores", (t) => {
  const db = dbFor(t);
  query(
    db,
    "MATCH (d:Shipment {id:'DN-R1'}),(s:Store {id:'ST-HS'}) CREATE (d)-[:USED_IN]->(:Meal {id:'OTHER-PREP',name:'Extra prep'})-[:SERVED_AT]->(s)",
  );
  const selected = ledger(db, "DN-R1");
  assert.equal(selected.rows.length, 1);
  assert.equal(selected.overallG, 400);
  assert.deepEqual(selected.rows[0].stores, ["ST-EQ", "ST-HS"]);
  const lot = ledger(db, "LOT-R1");
  assert.equal(lot.knownSubtotal, 400);
  assert.equal(lot.unknownCount, 1);
  assert.equal(ledger(db, "SES-7").knownSubtotal, 100);
  assert.equal(ledger(db, "SES-A").knownSubtotal, 40);
});
test("a weighed top-up closes the subtotal; missing recipes remain unknown, never zero", (t) => {
  const db = dbFor(t);
  query(
    db,
    "MATCH ()-[d:DISPATCHED]->(:Shipment {id:'DN-TOP'}) SET d.massG=200",
  );
  const known = ledger(db, "SES-7");
  assert.equal(known.unknownCount, 0);
  assert.equal(known.overallG, 150);
  query(
    db,
    "MATCH (:Lot {id:'SES-A'})-[a:INPUT_TO]->(:Transformation {id:'R1'}) SET a.massG=null",
  );
  const missing = ledger(db, "SES-7");
  assert.equal(missing.unknownCount, 2);
  assert.equal(missing.knownSubtotal, null);
  assert.equal(missing.overallG, null);
  assert.equal(ledger(db, "LOT-R1").overallG, 600);
});
test("old notice JSON and CSV match the original filler downloads with their recorded timestamps", async (t) => {
  const db = dbFor(t, "line"),
    anchor = "SES-7";
  const snapshot = { ...trace(db, anchor, "PREP-R1"), anchor };
  const json = JSON.parse(
    await readFile(
      new URL("../demo/lotline-SES-7-recall.json", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(
    notice(snapshot, "line", new Date(json.generated_utc)),
    json,
  );
  const csv = await readFile(
    new URL("../demo/lotline-SES-7-recall.csv", import.meta.url),
    "utf8",
  );
  const time = csv.match(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/)[0];
  assert.equal(noticeCsv(notice(snapshot, "line", new Date(time))), csv);
});
test("multi-lot dispatch preserves the known part when the second lot lacks a weight", (t) => {
  const db = dbFor(t);
  query(
    db,
    "MATCH (l:Lot {id:'SES-7'}),(d:Shipment {id:'DN-R1'}) CREATE (l)-[:DISPATCHED]->(d)",
  );
  const partial = ledger(db, "SES-7");
  assert.equal(partial.knownSubtotal, 100);
  assert.equal(partial.unknownCount, 2);
  assert.equal(partial.rows[0].shippedG, null);
  assert.deepEqual(partial.rows[0].lots, ["LOT-R1", "SES-7"]);
  query(
    db,
    "MATCH (:Lot {id:'SES-7'})-[d:DISPATCHED]->(:Shipment {id:'DN-R1'}) SET d.massG=10",
  );
  const measured = ledger(db, "SES-7");
  assert.equal(measured.rows[0].knownG, 110);
  assert.equal(measured.rows[0].shippedG, 410);
  assert.equal(measured.unknownCount, 1);
});
