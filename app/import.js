import { query, records, weightMeasurements } from "./graph.js";

import { measurementDateError, recordedDateError, taipeiDay } from "./measurement-date.js";

const header = ["dispatch_id", "lot_id", "store_id", "shipped_g"];
const idPattern = /^[A-Z0-9][A-Z0-9-]{0,47}$/;

// Cells in this restricted format contain only identifiers or a decimal mass.
function cells(line) {
  return line.split(",").map((part) => {
    const value = part.trim();
    return /^"[^"]*"$/.test(value) ? value.slice(1, -1) : value;
  });
}

const measurementHeader = ["dispatch_id", "lot_id", "store_id", "measured_g", "measured_on", "source_ref"];
const validGrams = value => /^\d+(\.\d{1,3})?$/.test(value) && Number(value) > 0 && Number(value) <= 1e12;

const replacementHeader = [...measurementHeader, "replaces_source_ref", "reviewed_by", "review_reason"];

function previewMeasurement(db, line, now, replacement) {
  const values = cells(line);
  const [id, lot, store, mass, date, source, replaces, reviewer, reason] = values;
  const grams = Number(mass);
  const dayError = measurementDateError(date, taipeiDay(now));
  const [original] = query(db, `MATCH (l:Lot)-[w:DISPATCHED]->(d:Shipment {id:$id})-[:DESTINED_FOR]->(s:Store)
    WHERE d.importFormat='lotline-dispatch-v1' RETURN l.id AS lot, s.id AS store, w.massG AS grams`, {id});
  const prior = weightMeasurements(db).get(id);
  let error = "", status = "Record measurement";
  if (values.length !== (replacement ? 9 : 6)) error = replacement ? "Expected nine replacement columns." : "Expected six measurement columns.";
  else if (!original) error = "Import the original dispatch before adding its weight.";
  else if (original.lot !== lot || original.store !== store)
    error = "Lot or destination differs from the original note (" + original.lot + ", " + original.store + ").";
  else if (!validGrams(mass)) error = "Supply positive measured grams, up to three decimal places.";
  else if (dayError) error = dayError;
  else if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/.test(source))
    error = "Supply the signed weighing record reference (1–80 letters, digits, dots, slashes, hyphens or underscores).";
  else if (original.grams != null)
    error = "The original note already records " + original.grams + " g. A supplement cannot replace it.";
  else if (replacement) {
    const closed = prior?.resolution;
    if (!prior) error = "No previous weight on this dispatch to review.";
    else if (!replaces || replaces !== prior.source_ref) error = "Identify the exact previous source on this dispatch.";
    else if (source === replaces) error = "Provide a distinct signed replacement source.";
    else if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/.test(reviewer)) error = "Enter the reviewer ID or initials.";
    else if (!["corrected_slip","reweighed"].includes(reason)) error = "Choose review reason corrected_slip or reweighed.";
    else if (closed) {
      if (closed.source_ref === source && closed.measured_g === grams && closed.measured_on === date &&
          closed.reviewed_by === reviewer && closed.review_reason === reason) status = "Review already closed";
      else error = "Review already closed by " + closed.reviewed_by + " with " + closed.source_ref + ".";
    } else if (Date.parse(prior.recorded_utc) > now.getTime()) error = "Check the clock: review time precedes the original entry.";
    else if (!recordedDateError(prior, taipeiDay(now))) error = "This measurement is accepted. Only held date evidence can be replaced.";
    else status = "Close date review";
  } else if (prior?.resolution) {
    error = "Review closed with " + prior.resolution.source_ref + ". Use its replacement file to verify a replay.";
  } else if (prior) {
    if (prior.measured_g === grams && prior.source_ref === source && prior.measured_on === date) {
      const review = recordedDateError(prior, taipeiDay(now));
      if (review) error = "Existing source retained for date review. " + review;
      else status = "Already recorded";
    } else error = "An existing measurement records " + prior.measured_g + " g from " + prior.source_ref + " on " + prior.measured_on + ". Reconcile the records before making any change.";
  }
  const previous = replacement && prior ? {grams: prior.measured_g, date: prior.measured_on, source: prior.source_ref} : null;
  return { previous, type: replacement ? "replacement" : "measurement", replaces, reviewer, reason, line: 2, id, lot, store, grams, date, source, error, status: error ? "Error" : status };
}

export function previewDispatches(db, csv, now = new Date()) {
  if (typeof csv !== "string" || csv.length > 65536)
    throw new Error("Choose a UTF-8 CSV up to 64 KiB.");
  const lines = csv.replace(/^\uFEFF/, "").trimEnd().split(/\r?\n/);
  const columns = cells(lines.shift()).join(",");
  const replacement = columns === replacementHeader.join(",");
  if (replacement || columns === measurementHeader.join(",")) {
    if (lines.length !== 1) throw new Error("Use one signed measurement per file.");
    return [previewMeasurement(db, lines[0], now, replacement)];
  }
  if (columns !== header.join(","))
    throw new Error("Use the dispatch or signed-weight sample header in the displayed order.");
  if (!lines.length || lines.length > 100)
    throw new Error("Include 1 to 100 dispatch rows.");
  const nodes = new Map(records(db).map(n => [n.id, n.kind]));
  const imported = query(db, `MATCH (l:Lot)-[w:DISPATCHED]->(d:Shipment)-[:DESTINED_FOR]->(s:Store)
    WHERE d.importFormat='lotline-dispatch-v1'
    RETURN d.id AS id, l.id AS lot, s.id AS store, w.massG AS grams`);
  const previous = new Map(imported.map(row => [row.id, row]));
  const seen = new Set();
  return lines.map((line, index) => {
    const values = cells(line);
    const [id, lot, store, mass] = values;
    const grams = mass === "" ? null : Number(mass);
    let error = "";
    if (values.length !== 4) error = "Expected four columns.";
    else if (![id, lot, store].every(value => idPattern.test(value)))
      error = "Use uppercase IDs of 1–48 letters, digits or hyphens.";
    else if (seen.has(id)) error = "Repeated dispatch ID within this file.";
    else if (nodes.get(lot) !== "Lot") error = "Unknown lot: " + lot;
    else if (nodes.get(store) !== "Store") error = "Unknown store: " + store;
    else if (mass !== "" && !validGrams(mass))
      error = "Enter positive grams up to 1 trillion (max 3 decimals), or leave blank.";
    const old = previous.get(id);
    const same = old && old.lot === lot && old.store === store && old.grams === grams;
    if (!error && nodes.has(id) && !same)
      error = old && old.lot === lot && old.store === store && old.grams == null
        ? "Original weight is unknown. Use the signed-weight CSV to attach the dated source."
        : "Dispatch ID already used with different evidence.";
    seen.add(id);
    return { line: index + 2, id, lot, store, grams, error, status: error ? "Error" : same ? "Already imported" : "New" };
  });
}

export function importDispatches(db, csv, now = new Date()) {
  const preview = previewDispatches(db, csv, now);
  const bad = preview.find(row => row.error);
  if (bad) throw new Error("Line " + bad.line + ": " + bad.error);
  const [entry] = preview;
  if (entry.type === "replacement") {
    if (entry.status === "Review already closed") return { replacement: true, added: 0, skipped: 1 };
    const [result] = query(db, `MATCH (:Shipment {id:$id})-[:HAS_WEIGHT_RECORD]->(old:WeightMeasurement {sourceRef:$replaces})
      CREATE (r:WeightReview {id:$recordId,grams:$grams,sourceRef:$source,measuredOn:$date,recordedAt:$stamp,
                              reviewer:$reviewer,reason:$reason})-[:SUPERSEDES]->(old)
      RETURN count(*) AS created`, { ...entry, recordId: "REVIEW:" + entry.id, stamp: now.toISOString() });
    if (result.created !== 1) throw new Error("Review did not attach to exactly one source. Recheck the dispatch.");
    return { replacement: true, added: 1, skipped: 0 };
  }
  if (entry.type === "measurement") {
    if (entry.status === "Already recorded") return { measurement: true, added: 0, skipped: 1 };
    const [result] = query(db, `MATCH (d:Shipment {id:$id})
      CREATE (d)-[:HAS_WEIGHT_RECORD]->(:WeightMeasurement {id:$recordId,grams:$grams,measuredOn:$date,sourceRef:$source,recordedAt:$recordedAt})
      RETURN count(*) AS created`, { ...entry, recordId: "WEIGHT:" + entry.id, recordedAt: now.toISOString() });
    if (result.created !== 1) throw new Error("Reopen the preview to reconcile the dispatch.");
    return { measurement: true, added: 1, skipped: 0 };
  }
  const rows = preview.filter(row => row.status === "New");
  if (rows.length) {
    // A single parameterized statement commits the complete validated batch.
    const [result] = query(db, `UNWIND $rows AS row
      MATCH (lot:Lot), (store:Store) WHERE lot.id=row.lot AND store.id=row.store
      CREATE (lot)-[:DISPATCHED {massG:row.grams}]->(:Shipment {id:row.id,name:'Imported dispatch',detail:'Dispatch note; prep unrecorded',importFormat:'lotline-dispatch-v1'})-[:DESTINED_FOR]->(store)
      RETURN count(*) AS created`, {rows});
    if (result.created !== rows.length) throw new Error("Dispatch count changed. Reopen the preview to reconcile the graph.");
  }
  return { added: rows.length, skipped: preview.length - rows.length };
}
