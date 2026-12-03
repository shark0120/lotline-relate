# Recall notice list and evidence

Both buttons export the current anchor across all stores. Changing the displayed prep only changes the provenance view. The buttons create local downloads; the exercise sends nothing. Version 1 is a synthetic, pre-dispatch review format.

## Dispatch notes without prep tickets

An imported note ends in `Lot → DISPATCHED → Shipment → DESTINED_FOR → Store`. The store can enter the notice list using that documented destination. JSON preserves the exact edge sequence and leaves `prep_id`, `product` (prepared meal) and `shipped_date` null. CSV uses empty cells. The shipped lot and its product name remain available. The shipment worksheet still counts each dispatch once. The import sample uses four raw input columns; the worksheet also contains calculated quantities and a summary.

## Late weighing evidence

A previously unweighed imported dispatch may have one `HAS_WEIGHT_RECORD` edge. Its original DISPATCHED edge keeps its missing mass. An accepted measurement supplies the effective shipped grams used in the worksheet and recipe estimate. Direct and equipment evidence both retain the source of the shipment weight. Equipment residue remains unmeasured. JSON and the notice CSV's `evidence_json` include a `weight_measurement` object on supplemented paths with original weight, measured grams, dispatch and record IDs, source reference, measurement date and local clock time of entry in UTC. When a worksheet contains a supplement it appends `original_weight_status`, `weight_source_ref`, `weight_measured_on`, `weight_recorded_utc`, `weight_date_status`, `weight_date_reason` and `slip_claimed_g`. `shipped_g` is the effective weight. A held claim keeps its numeric value only in the source evidence and `slip_claimed_g`. The nested JSON fields `date_status` and `date_reason` record the same assessment. Keep the signed slip to verify the entered reference.

### Measurement calendar

Use the calendar date printed on the slip. Lotline compares this date with the current day in **Asia/Taipei**, independent of the operator's browser timezone. The local device clock supplies the instant. Date precision is one business day. Today's slip needs no invented time of weighing. On confirmation the worker rechecks the date and records the same instant in UTC.

For existing graph evidence, the slip must also have a valid date on or before its original UTC entry instant converted to **Asia/Taipei**. An invalid sequence or unusable entry time leaves the source attached for review. A later wall-clock date alone cannot resolve the original discrepancy. No graph rewrite occurs. Review the signed original and the entry timestamp separately.

### Closing a held date review

The nine-column replacement CSV extends the signed-weight format with `replaces_source_ref`, `reviewed_by` and `review_reason`. Provide one row, one distinct signed source, and either `corrected_slip` or `reweighed`. Dispatch, lot, destination and prior source must match. The existing entry must be on date hold. The replacement must pass the current Taipei calendar check and review time must be at or after the prior entry. A complete matching replay produces no new record. Conflicting decisions require separate reconciliation.

One new WeightReview node points via SUPERSEDES to the original WeightMeasurement. The original shipment, unknown raw mass and original weight observation stay intact. The review records its own UTC timestamp, source, measured date, grams, reviewer and reason. JSON and the evidence CSV's nested object use the accepted source at the top level and retain the prior claim under `weight_measurement.superseded`. The worksheet appends review status, reviewer, reason and superseded-source fields for a closed case. Sum the known recipe estimate column. The superseded claimed grams are audit evidence only.

## Shift handover

Each activity links its selected graph record to its destination store through a FollowUp node. Each exercise has its own OPFS store. The incident and store scope follows the currently selected anchor and its unique material or possible-contact recipients. Activity records carry the operator, channel, source reference, contact date in Asia/Taipei and UTC time logged. Confirming receipt requires a named store respondent or role. Operators retain their external evidence. Receipt says nothing about stock disposition or whether a later revision was delivered.

`pending` means there is no effective confirmation or logged attempt for this incident and store. `attempted` means there is a contact attempt but no effective receipt confirmation. `confirmed` requires at least one effective confirmation record. The most recent effective confirmation by contact date supplies the evidence for confirmed status; a later attempt does not erase it. Within a date, UTC time logged and reference break ties. An exact replay is idempotent. A reference can identify only one event and one store within an incident, so conflicting reuse requires operator reconciliation. A documented inbound acknowledgment can be entered even if the prior shift never logged an attempt.

The handover CSV contains one row per recipient with status, supporting event and full activity history as JSON. The notice JSON adds `follow_up.status`, `basis` and `history` to each recipient. Evidence-level notice CSV rows repeat the recipient’s status, reference and contact date for traceability. Count stores in the handover worksheet. Historical notice snapshots generated without an activity log retain their original export format.

## How to read the list

| Field or section | Meaning |
| --- | --- |
| Incident ID, selected record, UTC generation time, reason and hazard | Identify the simulated case and the review snapshot. The drill brief is separate from analytical evidence. |
| Store, consignee address/contact, product, shipped lot, dispatch date and ID, prep ticket | Identify the documented store and shipped product. An imported destination alone establishes neither receipt nor consumption. The filler exercise contains fictional addresses and reserved .invalid contacts. Missing records produce JSON null or an empty CSV cell. |
| recorded_material | A material path through the selected record reaches the store by a prep ticket or a dispatch note's DESTINED_FOR edge. |
| possible_contact | A selected ingredient reached a source run; a later run shared its line before any established sanitation boundary in the covered log. This inference carries no residue estimate. |
| review_queue | Equipment comparisons with missing or conflicting evidence. A missing equipment assignment is listed by run in coverage_notes. Neither is a negative finding. |
| recorded_boundaries | The same line has a completed cleaning interval, marked verified and linked to an evidence record, between the runs. The appendix includes the cleaning ID, time, record, source and candidate run. |
| Disposition, response, acknowledgment, quantity on hand, sender and required review | Support holding stock, reconciling distribution and collecting a response. An actual incident lead must confirm the hazard, contacts and approved disposition before issuing any notice. |

JSON groups all actionable evidence by unique store ID. A store with an unresolved route can also have an independently documented material path. CSV has one row per actionable path. Each row carries the same nested evidence as JSON in its evidence_json field, as well as separate identifiers and quantity columns. Avoid summing rows for a dispatch that appears in more than one path. The CSV includes the unresolved-path count. The JSON contains the case-level appendix and coverage notes even when the recipient list is empty. Neither a screenshot nor an export asserts that a kitchen's food is safe.

The field selection uses U.S. FDA guidance on consignee communication as a design reference: identification, reason/hazard, action and response instructions, and a means of contact. Legal obligations depend on the food, jurisdiction and actual recall. This draft does not certify compliance or replace required communications. [FDA recall communication guidance](https://www.fda.gov/regulatory-information/search-fda-guidance-documents/using-electronic-means-distribute-certain-product-information) · [FDA industry recalls guidance](https://www.fda.gov/regulatory-information/search-fda-guidance-documents/product-recalls-including-removals-and-corrections)

### Worked repeated-delivery example

In the split/rejoin replay, the same two sesame branches account for 40 g and 60 g in dispatch DN-R1. Two prep tickets refer to that single 400 g dispatch. Its four material evidence rows support one 100 g source estimate. DN-TOP is a distinct delivery to the same store with unknown shipment weight. Its two branches still sum to a 25% recipe share. Only the known subtotal can be reported in grams. For this fixture, reconcile at the grain of a dispatch and distinct ingredient branch, and count recipients by store ID. [Hand calculation and replay](tests/split-rejoin.json)

## Dispatch reconciliation CSV

**Download dispatch CSV** produces a separate local worksheet for the selected record. Each dispatch ID appears once across lots, prep tickets and stores. Each selected-material route from the anchor to an outbound lot contributes once for that lot and dispatch. Selecting a downstream lot measures the linked portion of that lot, even when it has multiple upstream supplier paths. If one dispatch reaches several stores, the row lists those store IDs together. It does not allocate the mass to each kitchen.

| Column | Reading the worksheet |
| --- | --- |
| known_recipe_estimate_g | Additive numeric column on dispatch rows. Includes the known component of a partly quantified shipment. Values estimate selected material by recipe. Inventory on hand and equipment residue require separate measurements. |
| direct_estimate_status | known, unknown (at least one required weight or share is missing), or equipment_only. Equipment-only rows contribute no grams to the direct-material measure. |
| known_subtotal_g | The single summary row reports the sum of known contributions. If none can be measured the cell is blank. The summary leaves the additive dispatch column empty. |
| unknown_direct_dispatch_count | Counts distinct direct dispatches with any unresolved amount. |
| overall_recipe_estimate_g and overall_status | The overall amount is populated only when all direct shipments are quantified. The status distinguishes unknown and no direct dispatches. |

The original recall CSV/JSON are the evidence-level files. They keep individual route and prep identifiers. [Operational worksheet](demo/split-rejoin-dispatch.csv) · [Evidence CSV](demo/split-rejoin.csv)

## Material weights

Each INPUT_TO edge may carry a positive massG, ratio, or both. The fraction for an input is its share of the whole run by mass. A complete set of measured masses is normalized by the sum; a complete set of ratios must sum to one. When both are recorded the figures must agree. A subsequent mix multiplies the contributions along its path. A homogeneous split preserves composition. The DISPATCHED edge may carry a shipment mass in grams.

The displayed estimate is source-order fraction times mass of the identified outbound lot. It is specific to a supplier path. It does not quantify how much a guest consumed. Unrecorded or contradictory recipe weights leave the fraction unknown; missing shipment mass leaves estimated grams unknown even if the fraction is known. Raw input evidence accompanies the computed fraction when available. The form accepts at most two inputs per new run; any number of recorded inputs can be read. The estimate assumes complete recipe inputs, homogeneous output and no selective losses.

## Equipment boundary

The engine returns source ingredient paths to runs, line assignments, downstream material paths from candidate runs, and cleaning events attached by SANITATION_BREAK. The application compares intervals on the same line, in minutes since the log's UTC origin. Edge direction distinguishes membership on a line from ingredient transfer. Source and candidate material paths, both run intervals, line and log identity accompany every equipment decision.

A boundary requires an evidenced, verified cleaning that starts on or after the source run ends and finishes on or before the candidate starts. Earlier runs do not receive carryover from later runs. Missing/overlapping run times, an incomplete line log without an established boundary, or inconclusive intervening cleaning evidence remain unresolved. A cleaning on another line cannot close the path. An independent material path survives a cleaning. The exercise follows one equipment-mediated transition and subsequent documented material edges; it does not infer chains of successive unmeasured transfers across different lines.

The two-kettle and basil exercises retain their original data and have no equipment log. Their exports identify this coverage gap. The new filler exercise uses a separate persistent store.

### Correcting a misfiled receipt

A `receipt_correction` retains its own date, reference, channel, operator and UTC entry time. Its `correction` object identifies the incident, target confirmation reference, reason and the store’s status immediately before and after this entry. The graph edge `RETRACTS_RECEIPT` connects the two records. The reply remains in history. Only confirmations without such a correction can supply a receipt basis. If none remain, the most recent attempt supplies the basis. With no remaining attempt, the basis is null and the status is pending.

When corrections exist, the handover worksheet shows the most recent correction by contact date in separate columns alongside the effective status and basis. Earlier corrections are available in `history_json`. The path-level notice CSV carries the correction reference and corrected reply. The JSON includes both the full history and `latest_correction`. Replaying the same correction returns the previously saved result. Changing its reason under the same reference or submitting another correction against the withdrawn reply raises a conflict.
