// Amounts in £bn as the costings cards show them (official costings
// comparison, revenue tooltip): under £1bn in £m, to the nearest £5m as the
// Treasury's policy costings round them (−£30m, not "£0.0bn", which would
// read as no effect); from £1bn in £bn with one decimal (or `decimals`).
// A real zero is "£0". A true minus sign throughout.

const MINUS = "−";
const isValue = (value) => typeof value === "number" && Number.isFinite(value);
function roundMagnitude(value, scale) {
  const scaled = value * scale;
  if (Number.isInteger(scaled)) return scaled / scale;
  const lower = Math.floor(scaled);
  // Compare in £bn to avoid moving the amount across the midpoint when scaling.
  return (value >= (lower + 0.5) / scale ? lower + 1 : lower) / scale;
}

/**
 * The amount as shown, in £bn: to the nearest £5m under £1bn (to the
 * nearest £1m where that would be nothing for an amount that is not
 * zero), else to `decimals` of a £bn. Halfway amounts round away from zero.
 * Null without a value.
 */
export function shownBn(value, decimals = 1) {
  if (!isValue(value)) return null;
  const abs = Math.abs(value);
  const fives = roundMagnitude(abs, 200);
  const rounded = fives < 1
    ? fives || roundMagnitude(abs, 1000)
    : roundMagnitude(abs, 10 ** decimals);
  if (rounded === 0) return 0;
  return value < 0 ? -rounded : rounded;
}

function words(rounded, decimals, sign) {
  if (rounded === 0) return "£0";
  const abs = Math.abs(rounded);
  if (abs < 1) return `${sign}£${Math.round(abs * 1000)}m`;
  return `${sign}£${abs.toFixed(decimals)}bn`;
}

/** −£30m / −£3.1bn / £0; "" without a value. An amount under £0.5m that is not zero reads "under £1m". */
export function formatBnOrM(value, decimals = 1) {
  if (!isValue(value)) return "";
  const rounded = shownBn(value, decimals);
  if (rounded === 0 && value !== 0) return `${value < 0 ? MINUS : ""}under £1m`;
  return words(rounded, decimals, rounded < 0 ? MINUS : "");
}

/** A difference of two shown amounts, always signed: +£25m / −£300m / £0. "—" without a value. */
export function formatSignedBnOrM(value, decimals = 1) {
  if (!isValue(value)) return "—";
  // Already a difference of shown amounts: only float noise to clear
  const abs = Math.abs(value);
  const rounded = roundMagnitude(abs, abs < 1 ? 1000 : 10 ** decimals);
  return words(rounded, decimals, value < 0 ? MINUS : "+");
}
