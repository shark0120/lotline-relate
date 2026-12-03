import init, { RelateDb } from "/engine/relate.js";
import { initialize, records, addBatch } from "./graph.js";

import { previewDispatches, importDispatches } from "./import.js";

import { followupSnapshot, recordFollowup } from "./followup.js";

let db, exercise;
self.onmessage = async ({ data: { seq, action, args } }) => {
  try {
    let result;
    if (action === "open") {
      await init();
      exercise = args.exercise;
      const stores = {
        review: "lotline-date-review-v1",
        rejoin: "lotline-rejoin-v1",
        line: "lotline-line-v1",
        blend: "lotline-kettle-v1",
      };
      db = await RelateDb.open(
        "opfs://" + (stores[args.exercise] ?? "lotline-v1"),
      );
      result = { version: initialize(db, args.exercise), records: records(db) };
    } else if (action === "trace") {
      result = followupSnapshot(db, args.anchor, args.meal);
    } else if (action === "followup") {
      result = recordFollowup(db, exercise, args);
    } else if (action === "previewDispatches") {
      result = previewDispatches(db, args.csv);
    } else if (action === "importDispatches") {
      result = { ...importDispatches(db, args.csv), records: records(db) };
    } else if (action === "add") {
      result = { added: addBatch(db, args), records: records(db) };
    } else throw new Error("Unknown action.");
    self.postMessage({ seq, result });
  } catch (error) {
    self.postMessage({ seq, error: String(error.message || error) });
  }
};
