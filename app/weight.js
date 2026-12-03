const positive = (v) => Number.isFinite(v) && v > 0;
const near = (a, b) => Math.abs(a - b) < 1e-8;

// Each ratio is the input's fraction by mass of the run's complete recipe.
export function recipeShares(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.run)) groups.set(row.run, []);
    groups.get(row.run).push(row);
  }
  const shares = new Map();
  for (const [run, inputs] of groups) {
    const massTotal = inputs.reduce((sum, v) => sum + (v.mass ?? 0), 0);
    const massComplete =
      inputs.every((v) => positive(v.mass)) && positive(massTotal);
    const ratiosComplete =
      inputs.every((v) => positive(v.ratio) && v.ratio <= 1) &&
      near(
        inputs.reduce((sum, v) => sum + v.ratio, 0),
        1,
      );
    const valid = inputs.every(
      (v) =>
        (v.mass == null || positive(v.mass)) &&
        (v.ratio == null || (positive(v.ratio) && v.ratio <= 1)),
    );
    if (!valid || (!massComplete && !ratiosComplete)) continue;
    if (
      massComplete &&
      inputs.some((v) => v.ratio != null && !near(v.ratio, v.mass / massTotal))
    )
      continue;
    if (ratiosComplete && !massComplete) {
      const measured = inputs.filter((v) => v.mass != null);
      if (measured.length > 1) {
        const impliedTotal = measured[0].mass / measured[0].ratio;
        if (measured.some((v) => !near(v.mass / impliedTotal, v.ratio)))
          continue;
      }
    }
    if (new Set(inputs.map((v) => v.lot)).size !== inputs.length) continue;
    shares.set(
      run,
      new Map(
        inputs.map((v) => [
          v.lot,
          {
            lot: v.lot,
            run,
            inputG: v.mass,
            runInputG: massComplete ? massTotal : null,
            recordedRatio: v.ratio,
            share: massComplete ? v.mass / massTotal : v.ratio,
          },
        ]),
      ),
    );
  }
  return shares;
}

export function quantify(path, shares) {
  let fraction = 1;
  const inputs = [];
  for (const [i, link] of path.links.entries()) {
    if (link !== "INPUT_TO") continue;
    const share = shares.get(path.steps[i + 1].id)?.get(path.steps[i].id);
    inputs.push(
      share ?? {
        run: path.steps[i + 1].id,
        lot: path.steps[i].id,
        share: null,
      },
    );
    if (!share) fraction = null;
    else if (fraction !== null) fraction *= share.share;
  }
  const shipped = positive(path.shippedG) ? path.shippedG : null;
  return {
    inputs,
    sourceFraction: fraction,
    shippedG: shipped,
    sourceG: shipped !== null && fraction !== null ? shipped * fraction : null,
  };
}

export function weightFields(fields) {
  const read = (key, max = 1e12) => {
    const raw = fields[key];
    if (raw == null || String(raw).trim() === "") return null;
    const value = Number(raw);
    if (!positive(value) || value > max)
      throw new Error(
        "Enter a positive weight or percentage within the allowed range.",
      );
    return value;
  };
  const a = read("firstG"),
    b = read("secondG"),
    pct = read("firstPct", 100),
    shipped = read("shippedG");
  if (!fields.secondParent && [a, b, pct].some((v) => v !== null))
    throw new Error("Recipe weights need two input lots.");
  if ((a === null) !== (b === null))
    throw new Error("Enter both input masses or leave both blank.");
  if (
    pct === 100 ||
    (a !== null && pct !== null && !near(a / (a + b), pct / 100))
  )
    throw new Error(
      "Input masses and recipe percentages must agree; both inputs must contribute.",
    );
  if (a !== null && shipped !== null && shipped > a + b)
    throw new Error("Shipment exceeds this new blend's input mass.");
  return {
    firstG: a,
    secondG: b,
    ratioA: pct === null ? null : pct / 100,
    ratioB: pct === null ? null : 1 - pct / 100,
    shippedG: shipped,
  };
}
