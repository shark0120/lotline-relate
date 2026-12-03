import { seed } from "./seed.js";
import { blendSeed } from "./blend.js";
import { lineSeed, rejoinSeed, reviewSeed } from "./line-seed.js";
import { quantify, recipeShares, weightFields } from "./weight.js";
import { recordedDateError, taipeiDay } from "./measurement-date.js";
import { equipmentTrace } from "./equipment.js";

const shipped = "(order:SupplyOrder)-[:SUPPLIED]->(:Lot)-[:SPLIT_INTO|INPUT_TO|PRODUCED*0..]->(:Lot)-[:DISPATCHED]->(:Shipment)";
const prepChain = shipped + "-[:USED_IN]->(meal:Meal)-[:SERVED_AT]->(store:Store)";
const storeChain = shipped + "-[:USED_IN|SERVED_AT|DESTINED_FOR*1..2]->(store:Store)";
const projection = `[n IN nodes(p) | {id:n.id, name:n.name, kind:head(labels(n)),contact:n.contact,address:n.address,shippedOn:n.shippedOn}] AS steps,
       [r IN relationships(p) | type(r)] AS links,
       head([r IN relationships(p) WHERE type(r)='DISPATCHED' | r.massG]) AS shippedG`;
export const impactQuery = `MATCH p = ${storeChain}
WHERE any(n IN nodes(p) WHERE n.id = $anchor)
RETURN ${projection}
ORDER BY store.name, steps`;
export const sourceQuery = `MATCH p = ${prepChain}
WHERE meal.id = $meal
RETURN ${projection}
ORDER BY order.id, steps`;

export function query(db, statement, params = {}) {
  const result = JSON.parse(db.execute(statement, JSON.stringify(params)));
  if (result.error) throw new Error(result.error);
  return result.rows;
}

export function initialize(db, exercise = "receiving") {
  if (!query(db, "MATCH (n) RETURN count(n) AS total")[0].total)
    query(
      db,
      { line: lineSeed, blend: blendSeed, rejoin: rejoinSeed, review: reviewSeed }[exercise] ??
        seed,
    );
  return query(
    db,
    "CALL dbms.components() YIELD name, versions WHERE name = 'Relate' RETURN versions[0] AS version",
  )[0].version;
}

export function records(db) {
  return query(
    db,
    "MATCH (n) RETURN n.id AS id, n.name AS name, head(labels(n)) AS kind, n.detail AS detail ORDER BY n.id",
  );
}

export function weightMeasurements(db) {
  const records = new Map(query(db, `MATCH (d:Shipment)-[:HAS_WEIGHT_RECORD]->(m:WeightMeasurement)
    RETURN d.id AS dispatch_id, m.id AS record_id, m.grams AS measured_g,
           m.sourceRef AS source_ref, m.measuredOn AS measured_on, m.recordedAt AS recorded_utc`)
    .map(m => [m.dispatch_id, m]));
  const reviews = query(db, `MATCH (d:Shipment)-[:HAS_WEIGHT_RECORD]->(:WeightMeasurement)<-[:SUPERSEDES]-(r:WeightReview)
    RETURN d.id AS dispatch_id, r.id AS record_id, r.grams AS measured_g, r.sourceRef AS source_ref,
           r.measuredOn AS measured_on, r.recordedAt AS recorded_utc, r.reviewer AS reviewed_by, r.reason AS review_reason`);
  for (const review of reviews) records.get(review.dispatch_id).resolution = review;
  return records;
}

export function trace(db, anchor, meal, now = new Date()) {
  const params = { anchor, meal };
  const impact = query(db, impactQuery, params);
  const sources = query(db, sourceQuery, params);
  const shares = recipeShares(
    query(
      db,
      "MATCH (l:Lot)-[w:INPUT_TO]->(r:Transformation) RETURN l.id AS lot,r.id AS run,w.massG AS mass,w.ratio AS ratio",
    ),
  );
  const equipment = equipmentTrace(
    (statement, bindings) => query(db, statement, bindings),
    anchor,
  );
  const measurements = weightMeasurements(db);
  const today = taipeiDay(now);
  for (const path of [...impact, ...sources, ...equipment.rows]) {
    const shipment = path.steps[path.links.indexOf("DISPATCHED") + 1];
    const record = measurements.get(shipment.id);
    if (record) {
      const {resolution, ...original} = record;
      const effective = resolution ?? original;
      const dateError = recordedDateError(effective, today);
      path.measurement = { original_shipped_g: path.shippedG ?? null, ...effective,
        date_status: dateError ? "review_required" : "accepted", date_reason: dateError || null };
      if (resolution) {
        path.measurement.review_status = "closed";
        path.measurement.superseded = { ...original, date_reason: recordedDateError(original,today) };
      }
      if (!dateError) path.shippedG = effective.measured_g;
    }
  }
  for (const path of [...impact, ...sources]) path.weight = quantify(path, shares);
  return { impact, sources, equipment };
}

export function addBatch(db, fields) {
  const { parent, secondParent, store } = fields;
  const weights = weightFields(fields);
  if (secondParent && secondParent === parent)
    throw new Error("Choose two distinct input lots.");
  const id = String(fields.id || "")
    .trim()
    .toUpperCase();
  const meal = String(fields.meal || "").trim();
  if (!/^[A-Z0-9][A-Z0-9-]{1,23}$/.test(id))
    throw new Error("Use 2–24 letters, digits or hyphens for the lot ID.");
  if (!meal || meal.length > 60)
    throw new Error("Enter a meal name of 1–60 characters.");
  const shipment = "DN-" + id;
  const prep = "PREP-" + id;
  const event = "MIX-" + id;
  const ids = secondParent ? [id, shipment, prep, event] : [id, shipment, prep];
  if (
    query(db, "MATCH (n) WHERE n.id IN $ids RETURN n.id AS id", {
      ids,
    }).length
  )
    throw new Error(
      "That lot or a derived ticket ID already exists. Choose a new lot ID.",
    );
  let inputs = "(parent:Lot {id:$parent})";
  let product =
    "(parent)-[:SPLIT_INTO]->(lot:Lot {id:$id, name:parent.name, detail:'Judge-added split'})";
  if (secondParent) {
    inputs += ", (second:Lot {id:$secondParent})";
    product = `(parent)-[:INPUT_TO {massG:$firstG,ratio:$ratioA}]->(run:Transformation {id:$event, name:'Mixing run', detail:'Judge-added blend'}),
      (second)-[:INPUT_TO {massG:$secondG,ratio:$ratioB}]->(run), (run)-[:PRODUCED]->(lot:Lot {id:$id, name:'Mixed lot', detail:'Judge-added output'})`;
  }
  const rows = query(
    db,
    `MATCH ${inputs}, (store:Store {id:$store})
CREATE ${product},
 (lot)-[:DISPATCHED {massG:$shippedG}]->(:Shipment {id:$shipment, name:'Test delivery', detail:'Judge-added dispatch'})
 -[:USED_IN]->(:Meal {id:$prep, name:$meal, detail:'Judge-added prep'})-[:SERVED_AT]->(store)
RETURN lot.id AS id`,
    {
      parent,
      secondParent: secondParent || null,
      ...weights,
      event,
      store,
      id,
      shipment,
      prep,
      meal,
    },
  );
  if (!rows.length)
    throw new Error("Select existing input lots and a destination store.");
  return { id, prep };
}
