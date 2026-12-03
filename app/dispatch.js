// Prep tickets may follow a dispatch. They do not allocate shipment mass.
function selectedContribution(e, anchor) {
  const start = e.nodes.findIndex((n) => n.id === anchor);
  const end = e.relationships.indexOf("DISPATCHED") + 1;
  if (start < 0 || start > end)
    throw new Error("Selected record is missing from the material route.");
  let share = 1;
  for (let i = start; i < end; i++) {
    if (e.relationships[i] !== "INPUT_TO") continue;
    const input = e.weight?.inputs.find(
      (w) => w.lot === e.nodes[i].id && w.run === e.nodes[i + 1].id,
    );
    if (input?.share == null) {
      share = null;
      break;
    }
    share *= input.share;
  }
  // Keep full lineage after the selected record; upstream suppliers and downstream prep tickets
  // can multiply evidence for exactly the same physical portion.
  const key = JSON.stringify(e.nodes.slice(start, end + 1).map((n) => n.id));
  return { key, share };
}

function sumKnown(values) {
  const known = values.filter(Number.isFinite);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

export function dispatchLedger(report) {
  const groups = new Map();
  for (const recipient of report.recipients)
    for (const e of recipient.evidence) {
      if (!groups.has(e.dispatch_id))
        groups.set(e.dispatch_id, {
          id: e.dispatch_id,
          stores: new Set(),
          lots: new Map(),
          contact: false,
        });
      const group = groups.get(e.dispatch_id);
      group.stores.add(e.store_id);
      if (e.weight_measurement) group.measurement = e.weight_measurement;
      if (!group.lots.has(e.shipped_lot))
        group.lots.set(e.shipped_lot, {
          mass: e.shipped_g,
          branches: new Map(),
        });
      const lot = group.lots.get(e.shipped_lot);
      if (lot.mass !== e.shipped_g) lot.mass = null;
      if (e.basis === "possible_contact") {
        group.contact = true;
        continue;
      }
      const { key, share } = selectedContribution(e, report.selected_record);
      if (lot.branches.has(key) && lot.branches.get(key) !== share)
        lot.branches.set(key, null);
      else lot.branches.set(key, share);
    }

  const rows = [...groups.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((group) => {
      let direct = false,
        unknown = false;
      const amounts = [];
      for (const lot of group.lots.values()) {
        for (const share of lot.branches.values()) {
          direct = true;
          if (share === null || lot.mass === null) unknown = true;
          else amounts.push(share * lot.mass);
        }
      }
      const masses = [...group.lots.values()].map((l) => l.mass);
      return {
        id: group.id,
        ...(group.measurement ? {measurement: group.measurement} : {}),
        stores: [...group.stores].sort(),
        lots: [...group.lots.keys()].sort(),
        direct,
        contact: group.contact,
        shippedG: masses.every(Number.isFinite) ? sumKnown(masses) : null,
        knownG: sumKnown(amounts),
        status: !direct ? "equipment_only" : unknown ? "unknown" : "known",
      };
    });
  const direct = rows.filter((r) => r.direct);
  const knownSubtotal = sumKnown(direct.map((r) => r.knownG));
  const unknownCount = direct.filter((r) => r.status === "unknown").length;
  const overallStatus = !direct.length
    ? "no_direct_dispatches"
    : unknownCount
      ? "unknown"
      : "known";
  return {
    rows,
    knownSubtotal,
    unknownCount,
    overallStatus,
    overallG: overallStatus === "known" ? knownSubtotal : null,
  };
}

export function basisLabel(row) {
  if (row.direct && row.contact) return "Material and possible contact";
  return row.direct ? "Recorded material" : "Possible contact only";
}
