/**
 * The map's continuous colour scale, as on the 2025 Autumn Budget
 * dashboard (PolicyEngine/uk-autumn-budget-dashboard,
 * src/components/ConstituencyMap.jsx, lines 13-16 and 213-232, and
 * ConstituencyMap.css lines 177-182): amber #D97706 for a loss, through
 * light grey #E5E7EB at no change, to teal #14B8A6 for a gain, each half
 * interpolated in RGB, symmetric round 0 (always the neutral grey) and
 * clamping at its ends. The domain is fixed in advance, never derived
 * from the figures on screen (as classify.js's breaks are): each year has
 * one range, the same for every selection and policy. It is ±0.05% of
 * income, or ±£50 a year (Vahid, 28 October: the stacked effects are a few
 * hundredths of a per cent, so the earlier ±1% left every seat grey),
 * except in 2026-27, when the one-off payment makes changes several times
 * larger and nearly every seat took the end colour: ±0.3%, or ±£150 (#331).
 */

import * as d3 from "d3";
import { formatFigure } from "./format";
import { CHART_COLOURS } from "../chartTheme";

export const SCALE_COLOURS = Object.freeze({
  loss: CHART_COLOURS.loss,
  neutral: CHART_COLOURS.grid,
  gain: CHART_COLOURS.mapGain,
});

/** The fixed extent, in each outcome's units (a fraction, or £). */
export const SCALE_EXTENT = Object.freeze({
  relative_change: 0.0005,
  average_change: 50,
});

/** The years with a fixed extent of their own, by the year they start in. */
export const SCALE_EXTENT_BY_YEAR = Object.freeze({
  2026: Object.freeze({ relative_change: 0.003, average_change: 150 }),
});

// Steps the scale is drawn in: a hundred, too fine to see, and a bounded
// set of dot textures for the approximate seats.
const STEPS = 100;

/** The scale's fixed extent for an outcome in a year. */
export const colourExtent = (outcome, year) => {
  const extents = SCALE_EXTENT_BY_YEAR[year] ?? SCALE_EXTENT;
  return extents[outcome] ?? extents.relative_change;
};

const lossHalf = d3.interpolateRgb(SCALE_COLOURS.loss, SCALE_COLOURS.neutral);
const gainHalf = d3.interpolateRgb(SCALE_COLOURS.neutral, SCALE_COLOURS.gain);

/** A value's colour, as #rrggbb, on a scale from −extent to +extent. */
export function scaleColour(value, extent) {
  const number = Number(value);
  if (!Number.isFinite(number) || !(extent > 0)) return SCALE_COLOURS.neutral;
  const t = Math.max(-1, Math.min(1, number / extent));
  const step = Math.round(Math.abs(t) * STEPS) / STEPS;
  if (step === 0) return SCALE_COLOURS.neutral;
  const colour = t < 0 ? lossHalf(1 - step) : gainHalf(step);
  return d3.color(colour).formatHex();
}

/** The scale's three labels: "−1%", "0%", "+1%" (or £). */
export function scaleLabels(outcome, extent) {
  const show = (number) => formatFigure(outcome, String(number), { signed: false });
  return [`−${show(extent)}`, show(0), `+${show(extent)}`];
}

/** The scale as a CSS gradient, left (loss) to right (gain). */
export const SCALE_GRADIENT = `linear-gradient(to right, ${SCALE_COLOURS.loss}, ${SCALE_COLOURS.neutral}, ${SCALE_COLOURS.gain})`;
