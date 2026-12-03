// All times are minutes after the sheet origin. Each run has its own dispatch.
const runs = [
  ["R1", "ST-EQ", "East Quay", 480, 500, 400],
  ["R2", "ST-MH", "Market Hall", 510, 530, 600],
  ["R3", "ST-HS", "Hill Street", 570, 590, 500],
  ["R4", "ST-UP", "Upper Pier", null, null, null],
];
const patterns = [
  "(sesame:Lot {id:'SES-7',name:'Sesame paste',detail:'Flagged ingredient'})",
  "(rice:Lot {id:'RICE-5',name:'Rice base',detail:'Shared base ingredient'})",
  "(:SupplyOrder {id:'PO-7',name:'Reed Mill',detail:'Receiving slip'})-[:SUPPLIED]->(sesame)",
  "(:SupplyOrder {id:'PO-5',name:'Field Kitchen',detail:'Receiving slip'})-[:SUPPLIED]->(rice)",
  "(line:Line {id:'LINE-A',name:'Sauce filler A',log:'LOG-A',origin:'2026-12-02T00:00:00Z',coverageFrom:450,coverageTo:640})",
  "(:Cleaning {id:'CLEAN-17',name:'Recorded wet clean',verified:true,start:535,finish:555,record:'QA-17'})-[:SANITATION_BREAK]->(line)",
];
for (const [id, store, name, start, finish, grams] of runs) {
  const timing = start === null ? "" : ",start:" + start + ",finish:" + finish;
  const amount = grams === null ? "" : " {massG:" + grams + "}";
  patterns.push(
    "(" +
      id +
      ":Transformation {id:'" +
      id +
      "',name:'Sauce run " +
      id +
      "',detail:'Line A run ticket'" +
      timing +
      "})-[:RAN_ON]->(line)",
    "(" +
      id +
      ")-[:PRODUCED]->(:Lot {id:'LOT-" +
      id +
      "',name:'Sauce refill',detail:'Output lot'})-[:DISPATCHED" +
      amount +
      "]->(:Shipment {id:'DN-" +
      id +
      "',name:'Refill delivery',detail:'Dispatch ticket',shippedOn:'2026-12-02'})-[:USED_IN]->(:Meal {id:'PREP-" +
      id +
      "',name:'Rice bowl',detail:'Prep ticket'})-[:SERVED_AT]->(:Store {id:'" +
      store +
      "',name:'" +
      name +
      "',detail:'Synthetic consignee',contact:'" +
      store.toLowerCase() +
      "@example.invalid',address:'Exercise unit " +
      id +
      ", Training Park'})",
    "(rice)-[:INPUT_TO" +
      (id === "R1" ? " {massG:750,ratio:0.75}" : "") +
      "]->(" +
      id +
      ")",
  );
}
export const lineSeed =
  "CREATE " +
  [...patterns, "(sesame)-[:INPUT_TO {massG:250,ratio:0.25}]->(R1)"].join(
    ",\n",
  );

export const rejoinSeed =
  "CREATE " +
  [
    ...patterns,
    "(sesame)-[:SPLIT_INTO]->(a:Lot {id:'SES-A',name:'Sesame tub A'})-[:INPUT_TO {massG:100}]->(R1)",
    "(sesame)-[:SPLIT_INTO]->(b:Lot {id:'SES-B',name:'Sesame tub B'})-[:INPUT_TO {massG:150}]->(R1)",
  ].join(",\n") +
  `
WITH count(*) AS initialized
MATCH (lot:Lot {id:'LOT-R1'}), (d:Shipment {id:'DN-R1'}), (s:Store {id:'ST-EQ'}),
      (m:Meal {id:'PREP-R1'}), (:Lot)-[w:DISPATCHED]->(:Shipment {id:'DN-R4'})
SET w.massG=300
CREATE (d)-[:USED_IN]->(:Meal {id:'PREP-R1-B',name:'Second rice bowl'})-[:SERVED_AT]->(s),
       (lot)-[:DISPATCHED]->(:Shipment {id:'DN-TOP',name:'Unweighed top-up'})-[:USED_IN]->(m)`;

// Isolated training graph in the same persisted shape as the original warehouse import.
export const reviewSeed = rejoinSeed + `
WITH count(*) AS seeded
MATCH (mix:Lot {id:'LOT-R1'}),(a:Lot {id:'SES-A'}),(b:Lot {id:'SES-B'}),
      (hill:Store {id:'ST-HS'}),(pier:Store {id:'ST-UP'})
CREATE (mix)-[:DISPATCHED {massG:200}]->(:Shipment {id:'DN-WH-01',name:'Imported dispatch',importFormat:'lotline-dispatch-v1'})-[:DESTINED_FOR]->(hill),
       (a)-[:DISPATCHED {massG:80}]->(:Shipment {id:'DN-WH-02',name:'Imported dispatch',importFormat:'lotline-dispatch-v1'})-[:DESTINED_FOR]->(pier),
       (b)-[:DISPATCHED]->(d:Shipment {id:'DN-WH-03',name:'Imported dispatch',importFormat:'lotline-dispatch-v1'})-[:DESTINED_FOR]->(hill),
       (d)-[:HAS_WEIGHT_RECORD]->(:WeightMeasurement {id:'WEIGHT:DN-WH-03',grams:60,measuredOn:'2026-12-03',sourceRef:'QA-SCALE',recordedAt:'2026-12-02T11:30:00.000Z'})`;

