const fields =
  "[n IN nodes(p) | {id:n.id, name:n.name, kind:head(labels(n)),contact:n.contact,address:n.address,shippedOn:n.shippedOn}] AS steps, [r IN relationships(p) | type(r)] AS links";
const originQuery = `MATCH p=(o:SupplyOrder)-[:SUPPLIED]->(:Lot)-[:SPLIT_INTO|INPUT_TO|PRODUCED*1..]->(r:Transformation)
WHERE any(n IN nodes(p) WHERE n.id=$anchor)
RETURN ${fields}, r.id AS run, r.start AS start, r.finish AS finish`;
const targetsQuery = `MATCH p=(r:Transformation)-[:PRODUCED]->(:Lot)-[:SPLIT_INTO|INPUT_TO|PRODUCED*0..]->(:Lot)-[:DISPATCHED]->(:Shipment)-[:USED_IN|SERVED_AT|DESTINED_FOR*1..2]->(:Store)
RETURN ${fields}, r.id AS run, r.start AS start, r.finish AS finish,
head([edge IN relationships(p) WHERE type(edge)='DISPATCHED' | edge.massG]) AS shippedG`;
const interval = (r) =>
  Number.isFinite(r.start) && Number.isFinite(r.finish) && r.start < r.finish;

function classify(source, target, line, cleanings) {
  if (!line.origin || !Number.isFinite(Date.parse(line.origin)))
    return {
      status: "unknown",
      reason: "The line log has no recorded time origin.",
    };
  if (!interval(source) || !interval(target))
    return { status: "unknown", reason: "Run time is missing or invalid." };
  if (target.finish <= source.start) return null;
  if (target.start < source.finish)
    return { status: "unknown", reason: "Run intervals overlap." };
  const onLine = cleanings.filter((c) => c.line === line.id);
  const completed = onLine.find(
    (c) =>
      c.verified === true &&
      c.record &&
      interval(c) &&
      c.start >= source.finish &&
      c.finish <= target.start,
  );
  if (completed)
    return {
      status: "boundary",
      reason: "Verified cleaning record separates these runs.",
      cleaning: completed,
    };
  if (
    !line.log ||
    !Number.isFinite(line.coverageFrom) ||
    !Number.isFinite(line.coverageTo) ||
    line.coverageFrom > source.finish ||
    line.coverageTo < target.start
  )
    return {
      status: "unknown",
      reason: "The line log does not cover the interval.",
    };
  if (
    onLine.some(
      (c) =>
        (!interval(c) ||
          (c.finish > source.finish && c.start < target.start)) &&
        (!interval(c) ||
          c.verified !== true ||
          !c.record ||
          c.start < source.finish ||
          c.finish > target.start),
    )
  )
    return {
      status: "unknown",
      reason:
        "A cleaning record has incomplete verification, timing or coverage.",
    };
  return {
    status: "possible_contact",
    reason:
      "Ordered runs share a logged line with no intervening documented break.",
  };
}

export function equipmentTrace(read, anchor) {
  const lines = read(
    "MATCH (l:Line) RETURN l.id AS id,l.log AS log,l.origin AS origin,l.coverageFrom AS coverageFrom,l.coverageTo AS coverageTo",
  );
  if (!lines.length)
    return {
      available: false,
      rows: [],
      gaps: ["No equipment log in this exercise."],
    };
  const assignments = read(
    "MATCH (r:Transformation)-[:RAN_ON]->(l:Line) RETURN r.id AS run,l.id AS line",
  );
  const cleanings = read(
    "MATCH (c:Cleaning)-[:SANITATION_BREAK]->(l:Line) RETURN c.id AS id,c.start AS start,c.finish AS finish,c.verified AS verified,c.record AS record,l.id AS line ORDER BY c.finish,c.id",
  );
  const sources = read(originQuery, { anchor });
  const targets = read(targetsQuery);
  const rows = [];
  const gaps = new Set();
  if (!sources.length)
    gaps.add("No downstream input run is recorded for this anchor.");
  for (const r of [...sources, ...targets])
    if (!assignments.some((a) => a.run === r.run))
      gaps.add("No equipment assignment for " + r.run + ".");
  for (const source of sources) {
    for (const line of lines.filter((l) =>
      assignments.some((a) => a.run === source.run && a.line === l.id),
    )) {
      for (const target of targets) {
        if (
          source.run === target.run ||
          !assignments.some((a) => a.run === target.run && a.line === line.id)
        )
          continue;
        const decision = classify(source, target, line, cleanings);
        if (!decision) continue;
        rows.push({
          ...decision,
          line,
          shippedG: target.shippedG,
          sourceRun: {
            id: source.run,
            start: source.start,
            finish: source.finish,
          },
          targetRun: {
            id: target.run,
            start: target.start,
            finish: target.finish,
          },
          steps: [
            ...source.steps,
            { id: line.id, name: "Equipment log", kind: "Line" },
            ...target.steps,
          ],
          links: [...source.links, "RAN_ON", "REVERSE_RAN_ON", ...target.links],
        });
      }
    }
  }
  return { available: true, rows, gaps: [...gaps] };
}
