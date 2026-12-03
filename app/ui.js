import { impactQuery, sourceQuery } from "./graph.js";
import { dispatchLedger, basisLabel } from "./dispatch.js";
import { notice, noticeCsv, dispatchCsv, handoverCsv, decisionLabel, followupState } from "./notice.js";

import { taipeiDay } from "./measurement-date.js";

const $ = (id) => document.getElementById(id);
const worker = new Worker("./worker.js", { type: "module" });
const pending = new Map();
let seq = 0;
let all = [];
let view = "impact";
let version;
let snapshot;
let generation = 0;
const selectedCase = new URL(location.href).searchParams.get("case");
const exercise = ["blend", "line", "rejoin", "review"].includes(selectedCase)
  ? selectedCase
  : "receiving";
const defaultLot = {
  blend: "CH-41",
  line: "SES-7",
  review: "SES-7",
  rejoin: "SES-7",
  receiving: "BAS-614",
}[exercise];
const defaultMeal = {
  blend: "PREP-E1",
  line: "PREP-R1",
  review: "PREP-R1",
  rejoin: "PREP-R1",
  receiving: "PREP-21",
}[exercise];
$("exercise").value = exercise;
$("dispatch-panel").open = exercise === "rejoin" || exercise === "review";
if (exercise === "review") $("case-description").textContent = "Hill Street has a held 60 g slip. Inspect DN-WH-03 and reconcile its signed replacement.";
$("exercise").onchange = () =>
  location.assign(
    $("exercise").value === "receiving" ? "./" : "?case=" + $("exercise").value,
  );
if (exercise === "line")
  $("case-description").textContent =
    "Sesame lot SES-7 ran on filler A. Which stores belong on the review list?";
if (exercise === "rejoin")
  $("case-description").textContent =
    "Two tubs rejoined one batch. How much sesame reached East Quay in its two deliveries?";
if (exercise === "blend")
  $("case-description").textContent =
    "Two kettle runs used the same oil. Which kitchens received chilli lot CH-41?";

function call(action, args = {}) {
  return new Promise((resolve, reject) => {
    pending.set(++seq, { resolve, reject });
    worker.postMessage({ seq, action, args });
  });
}
worker.onmessage = ({ data }) => {
  const task = pending.get(data.seq);
  if (!task) return;
  pending.delete(data.seq);
  if (data.error) task.reject(new Error(data.error));
  else task.resolve(data.result);
};
worker.onerror = (event) => {
  const error = new Error(
    event.message || "Could not start the local graph worker.",
  );
  for (const task of pending.values()) task.reject(error);
  pending.clear();
  fault(error);
};
function fault(error) {
  $("fault").hidden = false;
  $("fault").textContent = String(error.message || error);
}
function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function fill(id, kinds, selected) {
  const select = $(id);
  select.replaceChildren();
  for (const kind of kinds) {
    const group = element("optgroup");
    group.label = kind.replace("SupplyOrder", "Supply order");
    for (const n of all.filter((n) => n.kind === kind))
      group.append(new Option(n.id + " · " + n.name, n.id));
    select.append(group);
  }
  select.value = selected;
}
function selects(anchor, meal) {
  fill("anchor", ["Lot", "SupplyOrder", "Transformation", "Shipment"], anchor);
  fill("meal", ["Meal"], meal);
}
function route(row, anchor, reverse = false) {
  const block = element("div", null, "pathrow");
  const steps = reverse ? [...row.steps].reverse() : row.steps;
  const prep = row.steps.find(n => n.kind === "Meal");
  const title = reverse
    ? row.steps[0].name + " · " + row.steps[0].id
    : prep ? prep.name + " · " + prep.id : row.steps.at(-2).id + " · Dispatch only, prep unrecorded";
  const heading = element("div", title, "path-title");
  if (!reverse && prep) {
    const inspect = element("button", "Inspect prep", "inspect-prep");
    inspect.type = "button";
    inspect.setAttribute("aria-label", "Inspect prep " + row.steps.at(-2).id);
    inspect.onclick = async () => {
      $("meal").value = row.steps.at(-2).id;
      view = "source";
      try {
        await refresh();
        $("meal").focus();
      } catch (error) {
        fault(error);
      }
    };
    heading.append(inspect);
  }
  block.append(heading);
  const tags = element("div", null, "path-tags");
  steps.forEach((step, i) => {
    if (i) {
      const arrow = element("i", reverse ? "←" : "→");
      arrow.title = row.links[reverse ? row.links.length - i : i - 1];
      tags.append(arrow);
    }
    const run = step.kind === "Transformation";
    const tag = element(
      "span",
      run ? "Run " + step.id : step.id,
      [step.id === anchor ? "hit" : "", run ? "run" : ""].join(" ").trim(),
    );
    tag.title = step.kind + " · " + step.name;
    tags.append(tag);
  });
  block.append(tags);
  if (
    row.weight &&
    (exercise === "line" ||
      row.weight.shippedG !== null ||
      row.weight.inputs.some((s) => s.share !== null))
  ) {
    const w = row.weight;
    const fmt = (n) =>
      new Intl.NumberFormat("en", { maximumSignificantDigits: 6 }).format(n);
    block.append(
      element(
        "p",
        "Source share: " +
          (w.sourceFraction === null
            ? "unknown"
            : fmt(w.sourceFraction * 100) + "%") +
          " · Shipped lot: " +
          (w.shippedG === null ? "unknown" : fmt(w.shippedG) + " g") +
          " · Estimated source mass: " +
          (w.sourceG === null ? "unknown" : fmt(w.sourceG) + " g"),
        "weight-note",
      ),
    );
    if (w.inputs.length && w.sourceFraction !== null) {
      const detail = element("details", null, "weight-note");
      detail.append(element("summary", "Weight calculation"));
      for (const input of w.inputs)
        detail.append(
          element(
            "p",
            input.lot +
              " in " +
              input.run +
              " · " +
              (input.runInputG !== null
                ? fmt(input.inputG) + " / " + fmt(input.runInputG) + " g"
                : "recorded recipe share") +
              " · " +
              fmt(input.share * 100) +
              "%",
          ),
        );
      block.append(detail);
    }
  }
  return block;
}
function storeLedger(paths, anchor) {
  const ledger = $("ledger");
  ledger.replaceChildren();
  const stores = all.filter((n) => n.kind === "Store");
  const paired = stores.map((store) => ({
    store,
    rows: paths.filter((p) => p.steps.at(-1).id === store.id),
  }));
  paired.sort(
    (a, b) =>
      b.rows.length - a.rows.length || a.store.name.localeCompare(b.store.name),
  );
  paired.forEach(({ store, rows }, index) => {
    const entry = element("details", null, "entry");
    entry.open = index === 0 && rows.length > 0;
    const title = element("summary");
    title.append(
      element("span", store.id, "code"),
      element("strong", store.name),
      element(
        "span",
        rows.length + (rows.length === 1 ? " path" : " paths"),
        "counter",
      ),
      element(
        "span",
        rows.length ? "Material link" : "No material path",
        rows.length ? "pill" : "pill neutral",
      ),
    );
    entry.append(title);
    const body = element("div", null, "pathset");
    if (rows.length) rows.forEach((p) => body.append(route(p, anchor)));
    else
      body.append(
        element(
          "p",
          "No recorded ingredient path from " +
            anchor +
            " to this store in the recorded graph.",
          "empty",
        ),
      );
    entry.append(body);
    ledger.append(entry);
  });
}
function provenance(rows, anchor) {
  const card = element("div", null, "source-card");
  if (!rows.length) {
    card.append(
      element("h3", "Source evidence missing"),
      element(
        "p",
        "No complete supplier path was found for this prep ticket. Its exposure is undetermined.",
      ),
    );
    $("provenance").replaceChildren(card);
    return;
  }
  const linked = rows.filter((row) =>
    row.steps.some((n) => n.id === anchor),
  ).length;
  card.append(
    element(
      "span",
      linked
        ? "Ingredient link to " + anchor
        : "No recorded ingredient link to " + anchor,
      linked ? "pill" : "pill neutral",
    ),
  );
  if (rows.length) {
    const end = rows[0].steps;
    card.append(element("h3", end.at(-2).name + " / " + end.at(-1).name));
  }
  card.append(
    element(
      "p",
      linked +
        " of " +
        rows.length +
        " source paths contain the selected record.",
      "path-title",
    ),
  );
  rows.forEach((row) => card.append(route(row, anchor, true)));
  const lineRows = snapshot.equipment.rows.filter(
    (r) => r.steps.at(-2).id === $("meal").value,
  );
  for (const status of new Set(lineRows.map((r) => r.status)))
    card.append(
      element(
        "p",
        "Equipment assessment: " + decisionLabel(status),
        "weight-note",
      ),
    );
  $("provenance").replaceChildren(card);
}
function paintEquipment() {
  const audit = snapshot.equipment;
  $("line-review").hidden = !audit.available;
  const panel = $("line-results");
  panel.replaceChildren();
  for (const r of audit.rows) {
    const item = element("details", null, "line-card");
    const title = element("summary");
    title.append(
      element("strong", r.steps.at(-1).name),
      element(
        "span",
        decisionLabel(r.status),
        "pill " + (r.status === "possible_contact" ? "" : "neutral"),
      ),
    );
    item.append(title, element("p", r.reason));
    const range = (t) => {
      const origin = Date.parse(r.line.origin);
      if (
        !Number.isFinite(origin) ||
        !Number.isFinite(t.start) ||
        !Number.isFinite(t.finish)
      )
        return "time unknown";
      const stamp = (m) =>
        new Date(origin + m * 60000).toISOString().slice(11, 16);
      return stamp(t.start) + "–" + stamp(t.finish) + " UTC";
    };
    const timeline = element("div", null, "event-strip");
    const event = (title, time) => {
      const box = element("div");
      box.append(element("strong", title), element("span", time));
      timeline.append(box);
    };
    event("Source run " + r.sourceRun.id, range(r.sourceRun));
    if (r.cleaning)
      event(
        "SANITATION_BREAK " + r.cleaning.id,
        range(r.cleaning) + " · " + r.cleaning.record,
      );
    event("Candidate run " + r.targetRun.id, range(r.targetRun));
    item.append(timeline);
    item.append(
      element(
        "p",
        r.line.id +
          " · " +
          (r.line.log ?? "log unknown") +
          " · log origin " +
          (r.line.origin ?? "unknown"),
      ),
    );
    const lineIndex = r.steps.findIndex((n) => n.kind === "Line");
    item.append(
      element(
        "p",
        r.steps
          .slice(0, lineIndex)
          .map((n) => n.id)
          .join(" → ") +
          "  /  compare equipment log  /  " +
          r.steps
            .slice(lineIndex + 1)
            .map((n) => n.id)
            .join(" → "),
        "path-title",
      ),
    );
    panel.append(item);
  }
  for (const gap of audit.gaps) panel.append(element("p", gap));
  if (audit.available)
    panel.append(
      element(
        "small",
        "A cleaning boundary closes this inferred equipment route only. Missing evidence remains unresolved.",
      ),
    );
}
function paintDispatch(report) {
  const l = dispatchLedger(report);
  const fmt = (n) =>
    new Intl.NumberFormat("en", { maximumSignificantDigits: 8 }).format(n) +
    " g";
  const summary = $("dispatch-summary");
  summary.replaceChildren();
  const overall =
    l.overallStatus === "no_direct_dispatches"
      ? "No direct shipments"
      : l.overallStatus === "unknown"
        ? "Unknown"
        : fmt(l.overallG);
  for (const [label, value] of [
    [
      "Known recipe subtotal",
      l.knownSubtotal === null ? "No known amount" : fmt(l.knownSubtotal),
    ],
    ["Direct shipments with unknown amounts", String(l.unknownCount)],
    ["Overall direct estimate", overall],
  ]) {
    const part = element("div");
    part.append(element("span", label), element("strong", value));
    summary.append(part);
  }
  const body = $("dispatch-rows");
  body.replaceChildren();
  for (const r of l.rows) {
    const row = element("tr");
    const names = r.stores
      .map((id) => all.find((n) => n.id === id)?.name ?? id)
      .join(", ");
    const status =
      r.status === "unknown"
        ? "Unknown"
        : r.status === "known"
          ? "Known"
          : "Outside recipe total";
    for (const value of [
      r.id,
      names,
      basisLabel(r),
      r.shippedG === null ? "Unknown" : fmt(r.shippedG),
      r.knownG === null ? "—" : fmt(r.knownG),
      status,
    ])
      row.append(element("td", value));
    if (r.measurement) {
      const proof = element("details");
      const held = r.measurement.date_status === "review_required";
      proof.append(element("summary", held ? "Date review · weight excluded" : r.measurement.review_status === "closed" ? "Date review closed · source history" : "Weight record"), element("p",
        "Original dispatch: unweighed. " + (held ? "Slip claims " : "Measured ") + fmt(r.measurement.measured_g) +
        " on " + r.measurement.measured_on + " · Source " + r.measurement.source_ref +
        " · Recorded " + r.measurement.recorded_utc));
      if (held) proof.append(element("p", r.measurement.date_reason));
      const old = r.measurement.superseded;
      if (old) proof.append(element("p",
        "Superseded claim · " + fmt(old.measured_g) + " · " + old.source_ref + " · slip " + old.measured_on +
        " · entered " + old.recorded_utc + ". " + old.date_reason),
        element("p", "Reviewed by " + r.measurement.reviewed_by + " · " + r.measurement.review_reason));
      if (held && !old) {
        const link = element("a", "Download replacement template");
        const fields = [r.id, r.lots[0], r.stores[0], "", "", "", r.measurement.source_ref, "", ""];
        const header = "dispatch_id,lot_id,store_id,measured_g,measured_on,source_ref,replaces_source_ref,reviewed_by,review_reason";
        link.download = r.id + "-date-review.csv";
        link.href = "data:text/csv;charset=utf-8," + encodeURIComponent(header + "\r\n" + fields.join(",") + "\r\n");
        proof.append(link, element("p", "Complete the signed slip and reviewer fields, then select the file in Import dispatches."));
      }
      row.cells[3].append(proof);
    }
    body.append(row);
  }
}
let followScope;
function openFollowup(store, incident, target = null, saved = null) {
  if (!snapshot || snapshot.anchor !== $("anchor").value) return;
  followScope = {anchor: snapshot.anchor, store_id: store.store_id};
  $("follow-form").reset();
  $("follow-day").value = $("follow-day").max = taipeiDay(new Date());
  $("follow-kind").disabled = !!target;
  $("follow-kind").value = target ? "receipt_correction" : "attempted";
  $("follow-title").textContent = target ? "Correct a receipt confirmation" : "Log store follow-up";
  $("follow-reason-label").hidden = $("follow-effect").hidden = !target;
  $("follow-reason").required = !!target;
  $("follow-save").textContent = saved ? "Verify saved correction" : target ? "Save correction" : "Save local record";
  if (target) {
    followScope.target_incident = incident;
    followScope.target_reference = target.reference;
    $("follow-day").min = target.occurred_on;
    const remaining = followupState(store.follow_up.history.filter(e=>e !== target)).status;
    const outcome = remaining === "confirmed" ? "Another valid reply supports confirmation."
      : remaining === "attempted" ? "The store will return to awaiting reply." : "The store will return to needs contact.";
    $("follow-effect").textContent = saved ? "The original reply and its correction are on file." : outcome + " The original entry stays in history.";
    if (saved) {
      $("follow-ref").value = saved.reference;
      $("follow-day").value = saved.occurred_on;
      $("follow-channel").value = saved.channel;
      $("follow-operator").value = saved.operator;
      $("follow-reason").value = saved.correction.reason;
    }
  } else $("follow-day").removeAttribute("min");
  $("follow-kind").onchange();
  $("follow-error").textContent = "";
  $("follow-scope").textContent = incident + " · " + store.store + " · " + store.acknowledgment +
    (target ? " · Original reply " + target.reference + " · " + target.occurred_on + " · " + target.confirmed_by : "");
  $("follow-dialog").showModal();
}
$("follow-kind").onchange = () => {
  const confirmed = $("follow-kind").value === "confirmed";
  $("follow-responder").hidden = !confirmed;
  $("follow-by").required = confirmed;
  if (!confirmed) $("follow-by").value = "";
};
$("follow-cancel").onclick = () => $("follow-dialog").close();
$("follow-form").onsubmit = async event => {
  event.preventDefault();
  $("follow-save").disabled = true;
  try {
    const result = await call("followup", {...followScope, kind:$("follow-kind").value,
      channel:$("follow-channel").value, occurred_on:$("follow-day").value, operator:$("follow-operator").value,
      reference:$("follow-ref").value, reason:$("follow-reason").value, confirmed_by:$("follow-by").value});
    $("follow-dialog").close();
    await refresh();
    $("handover-feedback").textContent = result.duplicate ? "Already recorded. No new activity." : "Follow-up saved to this local graph.";
  } catch (e) {
    if ($("follow-dialog").open) $("follow-error").textContent = e.message;
    else fault(e);
  } finally { $("follow-save").disabled = false; }
};
function paintHandover(report) {
  const rank = {pending:0, attempted:1, confirmed:2};
  const recipients = [...report.recipients].sort((a,b)=>rank[a.follow_up.status]-rank[b.follow_up.status] || a.store.localeCompare(b.store));
  const counts = {pending:0,attempted:0,confirmed:0};
  const body = $("handover-rows");
  body.replaceChildren();
  for (const r of recipients) {
    const {status,basis,history} = r.follow_up;
    counts[status]++;
    const row = body.insertRow();
    row.dataset.store = r.store_id;
    row.insertCell().textContent = r.store;
    const bases = new Set(r.evidence.map(e=>e.basis === "recorded_material" ? "Recorded material" : "Possible equipment contact"));
    row.insertCell().textContent = [...bases].join(" + ") + " · " + r.evidence.length + (r.evidence.length === 1 ? " path" : " paths");
    const cell = row.insertCell();
    cell.append(element("strong",r.acknowledgment));
    if (basis) cell.append(element("p",basis.occurred_on + " · " + basis.reference + (basis.confirmed_by ? " · " + basis.confirmed_by : "")));
    if (r.follow_up.latest_correction) {
      const c = r.follow_up.latest_correction;
      cell.append(element("p","Correction " + c.reference + " · " + c.occurred_on + " · withdrew " + c.correction.target_reference));
    }
    const activity = row.insertCell();
    if (history.length) {
      const details = element("details");
      details.append(element("summary","History (" + history.length + ")"));
      for (const e of history) {
        const withdrawal = e.kind === "confirmed" && history.find(c=>c.correction?.target_reference === e.reference);
        const description = e.correction ? "Correction of " + e.correction.target_reference + " · " + e.correction.reason +
          " · " + e.correction.previous_status + " → " + e.correction.resulting_status
          : e.kind === "attempted" ? "Attempt" : (withdrawal ? "Withdrawn reply from " : "Confirmed by ") + e.confirmed_by;
        details.append(element("p",e.occurred_on + " · " + description + " · " + e.channel.replace("_"," ") +
          " · " + e.reference + " · operator " + e.operator + " · logged " + e.recorded_utc));
        if (e.kind === "confirmed") {
          const action = element("button",withdrawal ? "Verify correction " + withdrawal.reference : "Correct reply " + e.reference);
          action.onclick = () => openFollowup(r,report.incident_id,e,withdrawal || null);
          details.append(action);
        }
      }
      activity.append(details);
    }
    const button = element("button","Log follow-up");
    button.onclick = () => openFollowup(r,report.incident_id);
    activity.append(button);
  }
  $("handover-count").textContent = recipients.length + (recipients.length === 1 ? " recipient · " : " recipients · ") + counts.pending + (counts.pending === 1 ? " needs contact · " : " need contact · ") + counts.attempted +
    " awaiting reply · " + counts.confirmed + " confirmed receipt";
  $("handover").disabled = !recipients.length;
}

for (const format of ["csv", "json", "dispatch", "handover"])
  $(format).onclick = () => {
    if (
      !snapshot ||
      snapshot.anchor !== $("anchor").value ||
      $(format).disabled
    )
      return;
    const report = notice(snapshot, exercise);
    const content =
      format === "handover" ? handoverCsv(report) : format === "dispatch"
        ? dispatchCsv(report)
        : format === "csv"
          ? noticeCsv(report)
          : JSON.stringify(report, null, 2);
    const href = URL.createObjectURL(
      new Blob([content], {
        type: format === "json" ? "application/json" : "text/csv;charset=utf-8",
      }),
    );
    const link = document.createElement("a");
    link.href = href;
    link.download =
      "lotline-" +
      snapshot.anchor +
      (format === "handover" ? "-handover.csv" : format === "dispatch" ? "-dispatch.csv" : "-recall." + format);
    document.body.append(link);
    link.click();
    link.remove();
    $(format === "handover" ? "handover-feedback" : "export-feedback").textContent = link.download + " prepared.";
    setTimeout(() => URL.revokeObjectURL(href), 15000);
  };
function paint() {
  $("impact-view").hidden = view !== "impact";
  $("source-view").hidden = view !== "source";
  $("impact-tab").setAttribute("aria-pressed", String(view === "impact"));
  $("source-tab").setAttribute("aria-pressed", String(view === "source"));
  if (!snapshot) return;
  const { anchor, meal, impact, sources } = snapshot;
  $("stores").textContent = new Set(impact.map((p) => p.steps.at(-1).id)).size;
  $("meals").textContent = new Set(impact.flatMap(p => p.steps.filter(n => n.kind === "Meal").map(n => n.id))).size;
  $("paths").textContent = impact.length;
  $("origin-detail").textContent = all.find((n) => n.id === anchor)?.detail;
  storeLedger(impact, anchor);
  provenance(sources, anchor);
  paintEquipment();
  const report = notice(snapshot, exercise);
  paintDispatch(report);
  paintHandover(report);
  $("notice-count").textContent =
    report.recipients.length +
    (report.recipients.length === 1 ? " store" : " stores") +
    " on the list · " +
    report.review_queue.length +
    (report.review_queue.length === 1
      ? " unresolved equipment path."
      : " unresolved equipment paths.") +
    " JSON includes the review appendix." +
    (snapshot.equipment.available ? "" : " Equipment log unavailable.");
  $("dispatch").disabled = $("csv").disabled = $("json").disabled = false;
  $("params").textContent =
    view === "impact" ? "$anchor = " + anchor : "$meal = " + meal;
  $("cypher").textContent = view === "impact" ? impactQuery : sourceQuery;
}
async function refresh() {
  const current = ++generation;
  $("export-feedback").textContent = $("handover-feedback").textContent = "";
  $("handover").disabled = true;
  for (const button of $("handover-rows").querySelectorAll("button")) button.disabled = true;
  $("dispatch").disabled = $("csv").disabled = $("json").disabled = true;
  const anchor = $("anchor").value;
  const meal = $("meal").value;
  const result = await call("trace", { anchor, meal });
  if (current !== generation) return;
  snapshot = { anchor, meal, ...result };
  paint();
}
for (const id of ["anchor", "meal"])
  $(id).onchange = () => refresh().catch(fault);
for (const mode of ["impact", "source"])
  $(mode + "-tab").onclick = () => {
    view = mode;
    paint();
  };
const importDialog = $("import-desk");
let importRevision = 0;
let preparedCsv = null;
let importing = false;
$("open-import").onclick = () => {
  preparedCsv = null;
  $("import-file").value = "";
  $("import-confirm").textContent = "Import new dispatches";
  $("import-lots").textContent = "Lots · " + all.filter(n => n.kind === "Lot").map(n => n.id + " (" + n.name + ")").join(", ");
  $("import-stores").textContent = "Stores · " + all.filter(n => n.kind === "Store").map(n => n.id + " (" + n.name + ")").join(", ");
  $("import-status").textContent = "Choose a file to preview. Nothing has been written.";
  $("import-preview").replaceChildren();
  $("import-confirm").disabled = true;
  importDialog.showModal();
};
importDialog.onclose = () => { importRevision++; };
importDialog.oncancel = event => { if (importing) event.preventDefault(); };
$("import-cancel").onclick = () => importDialog.close();
$("import-file").onchange = async () => {
  const revision = ++importRevision;
  const file = $("import-file").files[0];
  preparedCsv = null;
  $("import-confirm").disabled = true;
  $("import-preview").replaceChildren();
  $("import-status").textContent = file ? "Checking against the local graph…" : "Choose a CSV.";
  if (!file) return;
  try {
    if (file.size > 65536) throw new Error("Choose a file up to 64 KiB.");
    const csv = new TextDecoder("utf-8", {fatal: true}).decode(await file.arrayBuffer());
    const rows = await call("previewDispatches", {csv});
    if (revision !== importRevision) return;
    const table = element("table");
    table.setAttribute("aria-label", "Dispatch import preview");
    const head = table.createTHead().insertRow();
    const replacement = rows[0].type === "replacement";
    const measurement = replacement || rows[0].type === "measurement";
    for (const name of ["Line", "Dispatch", "Lot", "Store", "Grams", ...(measurement ? ["Measured on", "Source"] : []), ...(replacement ? ["Prior source on file", "Replaces", "Reviewer", "Reason"] : []), "Result"])
      head.append(element("th", name));
    const body = table.createTBody();
    for (const r of rows) {
      const tr = body.insertRow();
      for (const value of [r.line, r.id, r.lot, r.store, Number.isFinite(r.grams) ? r.grams : "Unknown", ...(measurement ? [r.date, r.source] : []), ...(replacement ? [r.previous ? r.previous.source + " · " + r.previous.grams + " g · " + r.previous.date : "None", r.replaces, r.reviewer, r.reason] : []), r.error || r.status])
        tr.insertCell().textContent = value ?? "";
    }
    $("import-preview").append(table);
    const fresh = rows.filter(r => r.status === "New" || r.status === "Record measurement" || r.status === "Close date review").length;
    const errors = rows.filter(r => r.error).length;
    $("import-status").textContent = fresh + " new · " + (rows.length - errors - fresh) + " already imported · " + errors + " errors. " +
      (errors ? "Correct the file and select it again." : "Nothing written yet.");
    $("import-confirm").textContent = measurement ? "Record signed weight" : "Import new dispatches";
    if (measurement)
      $("import-status").textContent = errors ? "Measurement blocked. See the row for the reason."
        : fresh ? "Original dispatch: unknown weight. Confirm to attach the signed measurement."
        : "This signed measurement is already recorded. No changes.";
    if (replacement) {
      $("import-confirm").textContent = "Close date review";
      $("import-status").textContent = errors ? "Review remains unchanged. See the row for the reason."
        : fresh ? "Only the replacement weight will count. Both signed source references will remain on file."
        : "This replacement is already recorded. No changes.";
    }
    if (!errors && fresh) {
      preparedCsv = csv;
      $("import-confirm").disabled = false;
    }
  } catch (error) {
    if (revision === importRevision) $("import-status").textContent = error.message;
  }
};
$("import-confirm").onclick = async () => {
  if (importing || preparedCsv === null) return;
  importing = true;
  $("import-file").disabled = $("import-confirm").disabled = $("import-cancel").disabled = true;
  try {
    const result = await call("importDispatches", {csv: preparedCsv});
    all = result.records;
    selects($("anchor").value, $("meal").value);
    $("import-receipt").textContent = result.replacement ? "Date review closed. Both source records retained." : result.measurement
      ? (result.added ? "Signed weight recorded on the original dispatch." : "Signed weight already recorded.")
      : result.added + " dispatches imported · " + result.skipped + " already present.";
    $("import-receipt").hidden = false;
    importDialog.close();
    await refresh();
  } catch (error) {
    if (importDialog.open) $("import-status").textContent = error.message + " Select the file again to recheck.";
    else fault(error);
  } finally {
    importing = false;
    $("import-cancel").disabled = $("import-file").disabled = false;
  }
};
$("open-add").onclick = () => {
  $("form").reset();
  const anchor = all.find((n) => n.id === $("anchor").value);
  fill("parent", ["Lot"], anchor.kind === "Lot" ? anchor.id : defaultLot);
  fill("second-parent", ["Lot"], "");
  $("second-parent").prepend(new Option("None · single-lot split", ""));
  $("second-parent").value = "";
  fill("store", ["Store"], "ST-HS");
  $("form-error").hidden = true;
  $("add").showModal();
};
$("dismiss").onclick = () => $("add").close();
$("form").onsubmit = async (event) => {
  event.preventDefault();
  $("save").disabled = true;
  try {
    const args = {
      parent: $("parent").value,
      secondParent: $("second-parent").value,
      ...Object.fromEntries(
        ["firstPct", "firstG", "secondG", "shippedG"].map((k) => [
          k,
          $(k).value,
        ]),
      ),
      store: $("store").value,
      id: $("new-id").value,
      meal: $("new-meal").value,
    };
    const { added, records } = await call("add", args);
    all = records;
    selects(added.id, added.prep);
    view = "source";
    $("add").close();
    await refresh();
  } catch (error) {
    if (!$("add").open) {
      fault(error);
      return;
    }
    $("form-error").hidden = false;
    $("form-error").textContent = error.message;
  } finally {
    $("save").disabled = false;
  }
};
try {
  ({ version, records: all } = await call("open", {
    exercise,
  }));
  selects(defaultLot, defaultMeal);
  await refresh();
  $("runtime").textContent = "Local graph / Relate " + version;
  $("anchor").disabled = $("open-add").disabled = $("open-import").disabled = false;
} catch (error) {
  $("runtime").textContent = "Graph unavailable";
  fault(
    new Error(
      error.message +
        " · Open in a current Chromium browser on localhost. If another tab has this desk open, close that tab and reload.",
    ),
  );
}
