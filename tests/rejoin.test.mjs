import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import init, { RelateDb } from "@relate/relate-wasm";
import { initialize, query, trace } from "../app/graph.js";
import { notice } from "../app/notice.js";

const fixture = JSON.parse(
  await readFile(new URL("./split-rejoin.json", import.meta.url)),
);
await init({
  module_or_path: await readFile(
    new URL(import.meta.resolve("@relate/relate-wasm/relate_bg.wasm")),
  ),
});
test("split and rejoin: reconcile two prep tickets, two deliveries and one original input", (t) => {
  const db = new RelateDb();
  t.after(() => db.free());
  assert.equal(initialize(db, fixture.base), "1.5.0");
  query(db, fixture.augment);
  const e = fixture.expected;
  const inputs = query(
    db,
    `MATCH (:Lot {id:'SES-7'})-[:SPLIT_INTO]->(l:Lot)-[w:INPUT_TO]->(:Transformation {id:'R1'})
    RETURN l.id AS lot,w.massG AS grams ORDER BY lot`,
  );
  assert.deepEqual(inputs, [
    { lot: "SES-A", grams: 100 },
    { lot: "SES-B", grams: 150 },
  ]);
  const { impact, sources, equipment } = trace(db, fixture.anchor, "PREP-R1");
  assert.equal(impact.length, e.directPathCount);
  assert.equal(
    new Set(impact.map((p) => p.steps.at(-2).id)).size,
    e.directPrepCount,
  );
  assert.deepEqual(
    [...new Set(impact.map((p) => p.steps.at(-1).id))],
    e.directStores,
  );
  assert.equal(sources.length, 6); // Three ingredients per delivery, two deliveries feeding this prep.
  const routes = new Set(impact.map((p) => p.steps.map((n) => n.id).join("/")));
  assert.equal(routes.size, 6);
  const amounts = [];
  for (const [dn, expected] of Object.entries(e.receipts)) {
    const paths = impact.filter((p) => p.steps.at(-3).id === dn);
    assert.equal(paths.length, expected.paths);
    const branchWeights = new Map();
    for (const path of paths) {
      const input = path.weight.inputs[0];
      assert.equal(input.run, "R1");
      assert.equal(input.runInputG, 1000);
      assert.equal(path.weight.shippedG, expected.shipped);
      assert.equal(path.weight.sourceFraction, expected.shares[input.lot]);
      assert.equal(path.weight.sourceG, expected.grams[input.lot]);
      branchWeights.set(input.lot, path.weight);
    }
    assert.equal(branchWeights.size, 2);
    const weights = [...branchWeights.values()];
    assert.equal(
      weights.reduce((sum, w) => sum + w.sourceFraction, 0),
      e.fraction,
    );
    const amount = weights.some((w) => w.sourceG === null)
      ? null
      : weights.reduce((sum, w) => sum + w.sourceG, 0);
    assert.equal(amount, expected.source);
    amounts.push(amount);
  }
  assert.equal(
    amounts.filter((n) => n !== null).reduce((a, b) => a + b, 0),
    e.knownSubtotal,
  );
  assert.equal(
    amounts.includes(null) ? null : amounts.reduce((a, b) => a + b, 0),
    e.allDirectSourceG,
  );
  const report = notice(
    { anchor: fixture.anchor, impact, equipment },
    fixture.base,
  );
  assert.deepEqual(
    report.recipients.map((r) => r.store_id),
    e.recipients,
  );
  assert.deepEqual(
    report.recipients[1].evidence.map((row) => row.weight),
    [null, null],
  );
  assert.deepEqual(
    [
      ...new Set(
        report.recorded_boundaries.map((row) => row.line_evidence.cleaning.id),
      ),
    ],
    ["CLEAN-17"],
  );
  assert.deepEqual(
    [...new Set(report.review_queue.map((row) => row.store_id))],
    ["ST-UP"],
  );
});
