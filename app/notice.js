import { dispatchLedger, basisLabel } from "./dispatch.js";
const labels = {
  possible_contact: "Possible equipment contact",
  boundary: "Recorded cleaning boundary",
  unknown: "Insufficient evidence",
};
export const decisionLabel = (status) => labels[status] ?? status;

function evidence(path, kind) {
  const store = path.steps.at(-1);
  const prep = path.steps.find(n => n.kind === "Meal");
  const lotIndex = path.links.indexOf("DISPATCHED");
  const lot = path.steps[lotIndex], shipment = path.steps[lotIndex + 1];
  return {
    store_id: store.id,
    store: store.name,
    consignee_contact: store.contact ?? null,
    consignee_address: store.address ?? null,
    shipped_date: shipment.shippedOn ?? null,
    shipped_product: lot.name,
    shipped_g: path.shippedG ?? null,
    ...(path.measurement ? {weight_measurement: path.measurement} : {}),
    product: prep?.name ?? null,
    prep_id: prep?.id ?? null,
    shipped_lot: lot.id,
    dispatch_id: shipment.id,
    basis: kind,
    nodes: path.steps,
    relationships: path.links,
    weight: path.weight ?? null,
    line_evidence: path.line
      ? {
          line: path.line,
          source: path.sourceRun,
          target: path.targetRun,
          decision: path.reason,
          cleaning: path.cleaning ?? null,
        }
      : null,
  };
}

export function followupState(history) {
  const corrections = history.filter(e => e.kind === "receipt_correction");
  const withdrawn = new Set(corrections.map(e => e.correction.target_reference));
  const basis = history.find(e => e.kind === "confirmed" && !withdrawn.has(e.reference))
    ?? history.find(e => e.kind === "attempted") ?? null;
  return {status: basis?.kind ?? "pending", basis, history,
    ...(corrections.length ? {latest_correction: corrections[0]} : {})};
}

export function notice(snapshot, exercise, date = new Date()) {
  const { anchor, impact, equipment } = snapshot;
  const header = {
    schema: "lotline.recall-review.v1",
    exercise,
    selected_record: anchor,
    generated_utc: date.toISOString(),
    status: "SYNTHETIC DRAFT • REVIEW REQUIRED",
    incident_id: "DRILL-" + exercise.toUpperCase() + "-" + anchor,
    reason:
      exercise === "line" && anchor === "SES-7"
        ? "Synthetic incident brief: investigate a reported sesame-label discrepancy for SES-7."
        : "Training exercise: trace the selected record.",
    hazard: "Undetermined; incident lead to verify.",
    sender: "Lotline exercise desk",
    sender_contact: "recall-desk@example.invalid",
    response:
      "Record quantity on hand, prior redistribution and acknowledgment; return the response to the incident lead.",
    required_review: [
      "Confirm incident reason and hazard",
      "Confirm consignee address and contact",
      "Confirm distribution dates and quantity on hand",
      "Approve disposition, contact details and any external notification",
    ],
  };
  const groups = new Map();
  const actionable = [
    ...impact.map((p) => evidence(p, "recorded_material")),
    ...equipment.rows
      .filter((r) => r.status === "possible_contact")
      .map((p) => evidence(p, p.status)),
  ];
  for (const row of actionable) {
    if (!groups.has(row.store_id)) {
      const history = (snapshot.followups ?? []).filter(e => e.store_id === row.store_id);
      const followup = followupState(history);
      const basis = followup.basis;
      groups.set(row.store_id, {
        store_id: row.store_id,
        store: row.store,
        consignee_contact: row.consignee_contact,
        consignee_address: row.consignee_address,
        acknowledgment: "Pending draft review",
        ...(snapshot.followups ? {
          acknowledgment: basis?.kind === "confirmed" ? "Receipt confirmed" : basis ? "Attempted · awaiting reply" : "Needs contact",
          follow_up: followup,
        } : {}),
        quantity_on_hand_g: null,
        disposition:
          "Hold identified stock and reconcile dispatch and prep tickets; await approved instructions.",
        evidence: [],
      });
    }
    groups.get(row.store_id).evidence.push(row);
  }
  return {
    ...header,
    recipients: [...groups.values()].sort((a, b) =>
      a.store_id.localeCompare(b.store_id),
    ),
    review_queue: equipment.rows
      .filter((r) => r.status === "unknown")
      .map((p) => evidence(p, p.status)),
    recorded_boundaries: equipment.rows
      .filter((r) => r.status === "boundary")
      .map((p) => evidence(p, p.status)),
    coverage_notes: equipment.gaps,
  };
}

export function handoverCsv(report) {
  const fields = ["incident_id","store_id","store","exposure_basis","evidence_paths","followup_status","occurred_on",
    "reference","channel","operator","confirmed_by","recorded_utc","history_json"];
  if (report.recipients.some(r=>r.follow_up?.latest_correction)) fields.push("correction_reference","corrected_reply","correction_reason","correction_date","status_before_correction","status_after_correction");
  const rows = [fields.join(",")];
  for (const r of report.recipients) {
    const f = r.follow_up;
    const values = {...f.basis, incident_id:report.incident_id, store_id:r.store_id, store:r.store,
      exposure_basis:[...new Set(r.evidence.map(e=>e.basis))].join(" | "), evidence_paths:r.evidence.length,
      followup_status:f.status, history_json:JSON.stringify(f.history),
      correction_reference:f.latest_correction?.reference, corrected_reply:f.latest_correction?.correction.target_reference,
      correction_reason:f.latest_correction?.correction.reason, correction_date:f.latest_correction?.occurred_on,
      status_before_correction:f.latest_correction?.correction.previous_status, status_after_correction:f.latest_correction?.correction.resulting_status};
    rows.push(fields.map(k=>cell(values[k])).join(","));
  }
  return "\uFEFF" + rows.join("\r\n") + "\r\n";
}

const columns = [
  "status",
  "incident_id",
  "generated_utc",
  "selected_record",
  "store_id",
  "store",
  "consignee_contact",
  "consignee_address",
  "shipped_date",
  "shipped_product",
  "product",
  "prep_id",
  "shipped_lot",
  "dispatch_id",
  "basis",
  "source_order_ratio",
  "shipped_g",
  "source_order_estimated_g",
  "path_ids",
  "relationships",
  "evidence_json",
  "reason",
  "hazard",
  "disposition",
  "response",
  "acknowledgment",
  "quantity_on_hand_g",
  "sender",
  "sender_contact",
  "required_review",
  "unresolved_path_count",
  "coverage_notes",
];
export function dispatchCsv(report) {
  const ledger = dispatchLedger(report);
  const columns = [
    "row_type",
    "selected_record",
    "dispatch_id",
    "store_ids",
    "shipped_lots",
    "basis",
    "shipped_g",
    "known_recipe_estimate_g",
    "direct_estimate_status",
    "known_subtotal_g",
    "unknown_direct_dispatch_count",
    "overall_recipe_estimate_g",
    "overall_status",
    "scope",
  ];
  if (ledger.rows.some(r => r.measurement)) columns.push("original_weight_status", "weight_source_ref", "weight_measured_on", "weight_recorded_utc", "weight_date_status", "weight_date_reason", "slip_claimed_g");
  if (ledger.rows.some(r => r.measurement?.superseded))
    columns.push("review_status", "reviewed_by", "review_reason", "superseded_source_ref", "superseded_claimed_g", "superseded_measured_on", "superseded_recorded_utc", "superseded_hold_reason");
  const rows = [columns.join(",")];
  const add = (fields) =>
    rows.push(
      columns
        .map((key) => {
          const value = fields[key];
          if (value == null) return "";
          return typeof value === "number" ? String(value) : cell(value);
        })
        .join(","),
    );
  for (const r of ledger.rows)
    add({
      row_type: "dispatch",
      selected_record: report.selected_record,
      dispatch_id: r.id,
      store_ids: r.stores.join(" | "),
      shipped_lots: r.lots.join(" | "),
      basis: basisLabel(r),
      shipped_g: r.shippedG,
      known_recipe_estimate_g: r.knownG,
      direct_estimate_status: r.status,
      original_weight_status: r.measurement ? "unknown" : null,
      weight_source_ref: r.measurement?.source_ref,
      weight_measured_on: r.measurement?.measured_on,
      weight_recorded_utc: r.measurement?.recorded_utc,
      weight_date_status: r.measurement?.date_status,
      weight_date_reason: r.measurement?.date_reason,
      slip_claimed_g: r.measurement?.measured_g,
      review_status: r.measurement?.review_status,
      reviewed_by: r.measurement?.reviewed_by,
      review_reason: r.measurement?.review_reason,
      superseded_source_ref: r.measurement?.superseded?.source_ref,
      superseded_claimed_g: r.measurement?.superseded?.measured_g,
      superseded_measured_on: r.measurement?.superseded?.measured_on,
      superseded_recorded_utc: r.measurement?.superseded?.recorded_utc,
      superseded_hold_reason: r.measurement?.superseded?.date_reason,
    });
  add({
    row_type: "summary",
    selected_record: report.selected_record,
    known_subtotal_g: ledger.knownSubtotal,
    unknown_direct_dispatch_count: ledger.unknownCount,
    overall_recipe_estimate_g: ledger.overallG,
    overall_status: ledger.overallStatus,
    scope:
      "Selected material in direct dispatches, estimated by recipe. Inventory and equipment residue are unmeasured.",
  });
  return "\uFEFF" + rows.join("\r\n") + "\r\n";
}
function cell(value) {
  let s = String(value ?? "");
  if (/^[\s\u0000-\u001f]*[=+@-]/u.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
export function noticeCsv(report) {
  const fields = report.recipients.some(r=>r.follow_up) ? [...columns,"followup_status","followup_reference","followup_date"] : [...columns];
  if (report.recipients.some(r=>r.follow_up?.latest_correction)) fields.push("correction_reference","corrected_reply");
  const rows = [fields.join(",")];
  for (const recipient of report.recipients)
    for (const e of recipient.evidence) {
      const values = {
        ...report,
        ...recipient,
        ...e,
        followup_status: recipient.follow_up?.status,
        followup_reference: recipient.follow_up?.basis?.reference,
        followup_date: recipient.follow_up?.basis?.occurred_on,
        correction_reference: recipient.follow_up?.latest_correction?.reference,
        corrected_reply: recipient.follow_up?.latest_correction?.correction.target_reference,
        source_order_ratio: e.weight?.sourceFraction,
        shipped_g: e.shipped_g,
        source_order_estimated_g: e.weight?.sourceG,
        path_ids: e.nodes.map((n) => n.id).join(" > "),
        relationships: e.relationships.join(" > "),
        evidence_json: JSON.stringify(e),
        required_review: report.required_review.join(" | "),
        unresolved_path_count: report.review_queue.length,
        coverage_notes: report.coverage_notes.join(" | "),
      };
      rows.push(fields.map((c) => cell(values[c])).join(","));
    }
  return "\uFEFF" + rows.join("\r\n") + "\r\n";
}
