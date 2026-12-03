import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import init, { RelateDb } from "@relate/relate-wasm";
import { addBatch, initialize, query, records, trace } from "../app/graph.js";

await init({
  module_or_path: await readFile(
    new URL(import.meta.resolve("@relate/relate-wasm/relate_bg.wasm")),
  ),
});
const old = JSON.parse(
  await readFile(new URL("./split-only-queries.json", import.meta.url)),
);
const cases = [
  "PO-41 CH-41 KET-41 JAR-41A TRAY-41 DN-E1 PREP-E1 ST-EQ",
  "PO-08 OIL-8 KET-41 JAR-41A TRAY-41 DN-E1 PREP-E1 ST-EQ",
  "PO-41 CH-41 KET-41 JAR-41B DN-M1 PREP-M1 ST-MH",
  "PO-08 OIL-8 KET-41 JAR-41B DN-M1 PREP-M1 ST-MH",
  "PO-42 CH-42 KET-42 JAR-42 DN-H2 PREP-H2 ST-HS",
  "PO-08 OIL-8 KET-42 JAR-42 DN-H2 PREP-H2 ST-HS",
].map((s) => s.split(" "));

function fixture(t) {
  const db = new RelateDb();
  t.after(() => db.free());
  assert.equal(initialize(db, "blend"), "1.5.0");
  return db;
}
const ids = (row) => row.steps.map((n) => n.id).join(" ");
const prep = {
  parent: "TRAY-41",
  secondParent: "OIL-8",
  store: "ST-HS",
  id: "REWORK-7",
  meal: "Second blend",
};

test("identical graph and bindings: frozen split-only query vs event-aware query", (t) => {
  const db = fixture(t);
  const params = { anchor: "CH-41", meal: "PREP-E1" };
  const before = query(db, old.impactQuery, params);
  const beforeSources = query(db, old.sourceQuery, params);
  const after = trace(db, params.anchor, params.meal);
  const stores = (rows) => new Set(rows.map((p) => p.steps.at(-1).id)).size;
  assert.deepEqual(
    [stores(before), before.length, beforeSources.length],
    [0, 0, 0],
  );
  assert.deepEqual(
    [stores(after.impact), after.impact.length, after.sources.length],
    [2, 2, 2],
  );
  t.diagnostic(
    "CH-41 / PREP-E1 — stores, impact paths, prep source paths: 0/0/0 → 2/2/2",
  );
});

test("all six manually specified paths match in both directions for every selectable anchor", (t) => {
  const db = fixture(t);
  // A shared line is useful context, but does not carry an ingredient.
  query(
    db,
    "MATCH (a:Transformation {id:'KET-41'}),(b:Transformation {id:'KET-42'}) CREATE (a)-[:SAME_LINE]->(b)",
  );
  const catalog = records(db);
  for (const anchor of catalog.filter(
    (row) => !["Meal", "Store"].includes(row.kind),
  )) {
    for (const meal of catalog.filter((row) => row.kind === "Meal")) {
      const { impact, sources } = trace(db, anchor.id, meal.id);
      assert.deepEqual(
        impact.map(ids).sort(),
        cases
          .filter((p) => p.includes(anchor.id))
          .map((p) => p.join(" "))
          .sort(),
        anchor.id,
      );
      assert.deepEqual(
        sources.map(ids).sort(),
        cases
          .filter((p) => p.includes(meal.id))
          .map((p) => p.join(" "))
          .sort(),
        meal.id,
      );
    }
  }
});

test("rework can mix an already transformed split; the same oil has two evidence routes", (t) => {
  const db = fixture(t);
  const { id, prep: meal } = addBatch(db, prep);
  const { impact, sources } = trace(db, "OIL-8", meal);
  assert.equal(sources.length, 3);
  assert.deepEqual(
    sources
      .filter((p) => p.steps.some((n) => n.id === "OIL-8"))
      .map(ids)
      .sort(),
    [
      "PO-08 OIL-8 KET-41 JAR-41A TRAY-41 MIX-REWORK-7 REWORK-7 DN-REWORK-7 PREP-REWORK-7 ST-HS",
      "PO-08 OIL-8 MIX-REWORK-7 REWORK-7 DN-REWORK-7 PREP-REWORK-7 ST-HS",
    ].sort(),
  );
  assert.equal(impact.length, 5);
  assert.equal(trace(db, id, meal).impact.length, 3);
  assert.equal(
    trace(db, "CH-41", "PREP-H2").sources.filter((p) =>
      p.steps.some((n) => n.id === "CH-41"),
    ).length,
    0,
  );
});

test("mixed write validates both parents, event-ID conflicts and the destination before creating records", (t) => {
  const db = fixture(t);
  query(db, "CREATE (:Lot {id:'MIX-TAKEN',name:'Reserved',detail:'Test'})");
  const previous = records(db);
  for (const fields of [
    { secondParent: "TRAY-41" },
    { secondParent: "absent" },
    { parent: "absent" },
    { store: "absent" },
    { id: "TAKEN" },
  ]) {
    assert.throws(() => addBatch(db, { ...prep, ...fields }));
    assert.deepEqual(records(db), previous);
  }
});
