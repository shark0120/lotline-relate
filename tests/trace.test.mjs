import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import init, { RelateDb } from "@relate/relate-wasm";
import { initialize, records, trace, addBatch } from "../app/graph.js";

await init({
  module_or_path: await readFile(
    new URL(import.meta.resolve("@relate/relate-wasm/relate_bg.wasm")),
  ),
});
function fixture(t) {
  const db = new RelateDb();
  t.after(() => db.free());
  assert.equal(initialize(db), "1.5.0");
  return db;
}
const pathIds = (row) => row.steps.map((n) => n.id).join(">");
const base = {
  parent: "BAS-614",
  store: "ST-HS",
  id: "JURY-01",
  meal: "Pesto flatbread",
};

test("independent routes to the same prep remain visible, including a second split", (t) => {
  const db = fixture(t);
  const { impact, sources } = trace(db, "BAS-614", "PREP-21");
  assert.deepEqual(
    impact.map(pathIds).sort(),
    [
      "PO-614>BAS-614>614-A>DN-81>PREP-21>ST-EQ",
      "PO-614>BAS-614>614-A>614-A2>DN-83>PREP-21>ST-EQ",
      "PO-614>BAS-614>614-B>DN-82>PREP-22>ST-MH",
    ].sort(),
  );
  assert.equal(new Set(impact.map((p) => p.steps.at(-1).id)).size, 2);
  assert.equal(sources.length, 3);
  assert.ok(sources.some((p) => p.steps[0].id === "PO-701"));
  assert.ok(impact.every((p) => p.steps.length === p.links.length + 1));
});
test("same dish and supplier, independent lot and unaffected store", (t) => {
  const db = fixture(t);
  const { impact, sources } = trace(db, "BAS-614", "PREP-23");
  assert.equal(sources.length, 1);
  assert.equal(pathIds(sources[0]), "PO-615>BAS-615>DN-84>PREP-23>ST-HS");
  assert.ok(!impact.some((p) => p.steps.at(-1).id === "ST-HS"));
  assert.ok(!sources[0].steps.some((n) => n.id === "BAS-614"));
});
test("order, shipment and deep split can independently anchor the trace", (t) => {
  const db = fixture(t);
  for (const [id, count] of [
    ["PO-614", 3],
    ["DN-81", 1],
    ["614-A", 2],
    ["614-A2", 1],
  ]) {
    const paths = trace(db, id, "PREP-21").impact;
    assert.equal(paths.length, count);
    assert.ok(paths.every((p) => p.steps.some((n) => n.id === id)));
  }
});
test("new lot, dispatch and prep commit together and can be traced both ways", (t) => {
  const db = fixture(t);
  const { prep } = addBatch(db, base);
  assert.equal(trace(db, "BAS-614", prep).impact.length, 4);
  assert.equal(
    pathIds(trace(db, base.id, prep).sources[0]),
    "PO-614>BAS-614>JURY-01>DN-JURY-01>PREP-JURY-01>ST-HS",
  );
  const before = records(db).length;
  initialize(db);
  assert.equal(records(db).length, before);
});
test("duplicate, derived-ID collision, bad ID and unknown parent/store leave graph unchanged", (t) => {
  const db = fixture(t);
  const original = records(db);
  for (const fields of [
    { id: "BAS-614" },
    { id: "81" },
    { id: "x/" },
    { parent: "missing" },
    { store: "missing" },
    { meal: " " },
  ]) {
    assert.throws(() => addBatch(db, { ...base, ...fields }));
    assert.deepEqual(records(db), original);
  }
});
