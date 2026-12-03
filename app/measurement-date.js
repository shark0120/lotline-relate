const calendar = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
  calendar: "gregory", numberingSystem: "latn",
});

export function taipeiDay(instant) {
  const parts = Object.fromEntries(calendar.formatToParts(instant).map(p => [p.type, p.value]));
  return parts.year.padStart(4, "0") + "-" + parts.month + "-" + parts.day;
}

export function measurementDateError(day, today) {
  const value = Date.parse(day);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(value) || new Date(value).toISOString().slice(0,10) !== day)
    return "Supply a valid measurement date as YYYY-MM-DD.";
  return day > today ? "Measurement date " + day + " is after " + today + " in Asia/Taipei. Submit after weighing." : "";
}

// Reassess the source in place. An impossible entry-time sequence remains evidence for review.
export function recordedDateError(record, today) {
  const stamp = record.recorded_utc;
  const time = Date.parse(stamp);
  if (typeof stamp !== "string" || !stamp.endsWith("Z") || !Number.isFinite(time))
    return "Missing or invalid UTC entry time.";
  const entryDay = taipeiDay(time);
  if (measurementDateError(record.measured_on, entryDay))
    return "Invalid slip date or a date after the original entry day (" + entryDay + " in Asia/Taipei). Check the source.";
  return record.measured_on > today
    ? "The slip is later than the current Asia/Taipei business day (" + today + "). Check the clock and source."
    : "";
}
