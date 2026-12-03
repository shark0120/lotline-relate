import { query, trace } from "./graph.js";
import { notice, followupState } from "./notice.js";
import { taipeiDay } from "./measurement-date.js";

export function followupEvents(db, anchor) {
  return query(db, `MATCH (a {id:$anchor})-[:HAS_FOLLOWUP]->(f:FollowUp)-[:FOR_STORE]->(s:Store)
    OPTIONAL MATCH (f)-[:RETRACTS_RECEIPT]->(target:FollowUp)
    RETURN target.reference AS targetRef, f.reason AS reason, f.incident AS incident, f.priorStatus AS priorStatus, f.nextStatus AS nextStatus,
           s.id AS store_id, f.reference AS reference, f.kind AS kind, f.day AS occurred_on,
           f.operator AS operator, f.channel AS channel, f.respondent AS confirmed_by, f.recorded AS recorded_utc
    ORDER BY occurred_on DESC, recorded_utc DESC, reference DESC`, {anchor})
    .map(({targetRef,reason,incident,priorStatus,nextStatus,...event}) => event.kind === "receipt_correction"
      ? {...event, correction:{target_reference:targetRef,incident_id:incident,reason,previous_status:priorStatus,resulting_status:nextStatus}}
      : event);
}

export function followupSnapshot(db, anchor, meal) {
  return {...trace(db, anchor, meal), followups: followupEvents(db, anchor)};
}

export function recordFollowup(db, exercise, input, now = new Date()) {
  const {anchor, store_id, kind, channel, occurred_on} = input;
  const reference = String(input.reference ?? "").trim().toUpperCase();
  const operator = String(input.operator ?? "").trim();
  const confirmed_by = String(input.confirmed_by ?? "").trim();
  const correcting = kind === "receipt_correction";
  if (!["attempted","confirmed","receipt_correction"].includes(kind) || !["phone","email","in_person"].includes(channel))
    throw new Error("Choose an activity and channel.");
  if (!/^[A-Z0-9][A-Z0-9._/-]{0,63}$/.test(reference))
    throw new Error("Enter a dated contact-log or reply reference (up to 64 letters, digits, dots, underscores, slashes or hyphens).");
  if (!operator || operator.length > 64 || confirmed_by.length > 80)
    throw new Error("Enter the recording operator and use a short respondent name or role.");
  if (kind === "confirmed" && !confirmed_by)
    throw new Error("Identify the store respondent who confirmed receipt.");
  if (kind !== "confirmed" && confirmed_by)
    throw new Error("A contact attempt cannot identify a confirming respondent.");
  const time = Date.parse(occurred_on);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(occurred_on) || !Number.isFinite(time) ||
      new Date(time).toISOString().slice(0,10) !== occurred_on || occurred_on > taipeiDay(now))
    throw new Error("Enter a valid contact date on or before today in Asia/Taipei.");
  const snapshot = followupSnapshot(db,anchor,"");
  const report = notice({anchor,...snapshot},exercise,now);
  const recipient = report.recipients.find(r=>r.store_id === store_id);
  if (!recipient)
    throw new Error("This store is outside the selected notice list.");
  const entry = {store_id, reference, kind, channel, occurred_on, operator, confirmed_by: confirmed_by || null};
  const old = snapshot.followups.find(e=>e.reference === reference);
  const targetRef = String(input.target_reference ?? "").trim().toUpperCase();
  const reason = String(input.reason ?? "").trim();
  if (correcting && (input.target_incident !== report.incident_id || !targetRef || !reason || reason.length > 240))
    throw new Error("Identify the original incident and confirmation, and give a reason of 1–240 characters.");
  if (old) {
    if (Object.keys(entry).every(k=>entry[k] === old[k]) &&
        (!correcting || (old.correction.target_reference === targetRef && old.correction.reason === reason)))
      return {duplicate:true};
    throw new Error("That reference already identifies different evidence in this notice. Check the original entry.");
  }
  if (correcting) {
    const history = recipient.follow_up.history;
    const target = history.find(e=>e.reference === targetRef && e.kind === "confirmed");
    if (!target) throw new Error("That confirmation does not belong to this incident and store.");
    if (history.some(e=>e.correction?.target_reference === targetRef)) throw new Error("This reply already has a correction. Check the recorded evidence.");
    if (occurred_on < target.occurred_on || now.getTime() < Date.parse(target.recorded_utc))
      throw new Error("A correction must follow the original reply and its entry time.");
    const previous = recipient.follow_up.status;
    const next = followupState([{kind,correction:{target_reference:targetRef}},...history]).status;
    const [result] = query(db,`MATCH (a {id:$anchor})-[:HAS_FOLLOWUP]->(t:FollowUp {reference:$targetRef,kind:'confirmed'})-[:FOR_STORE]->(s:Store {id:$store_id})
      CREATE (a)-[:HAS_FOLLOWUP]->(c:FollowUp {id:$eventId,reference:$reference,kind:$kind,day:$occurred_on,operator:$operator,
        channel:$channel,recorded:$recorded,reason:$reason,incident:$incident,priorStatus:$previous,nextStatus:$next})-[:FOR_STORE]->(s),
        (c)-[:RETRACTS_RECEIPT]->(t) RETURN count(*) AS written`,
      {...entry,anchor,targetRef,reason,incident:report.incident_id,previous,next,eventId:"FOLLOWUP:"+anchor+":"+reference,recorded:now.toISOString()});
    if (result.written !== 1) throw new Error("Check the original reply before retrying.");
    return {duplicate:false};
  }
  const [result] = query(db,`MATCH (a {id:$anchor}),(s:Store {id:$store_id})
    CREATE (a)-[:HAS_FOLLOWUP]->(:FollowUp {id:$eventId,reference:$reference,kind:$kind,day:$occurred_on,
      operator:$operator,channel:$channel,respondent:$confirmed_by,recorded:$recorded})-[:FOR_STORE]->(s)
    RETURN count(*) AS written`, {...entry, anchor, eventId:"FOLLOWUP:"+anchor+":"+reference, recorded:now.toISOString()});
  if (result.written !== 1) throw new Error("Check the selected record and store before retrying.");
  return {duplicate:false};
}
