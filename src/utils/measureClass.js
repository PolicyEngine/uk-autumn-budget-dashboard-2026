import { CALCULATOR_ONLY_MEASURES } from "./calculatorOnlyMeasures";
import { UNMODELLED_MEASURES } from "./unmodelledMeasures";

/**
 * The three classes a Budget policy is in, as the Policies tab shows them:
 *
 * - "population": modelled for the whole population and for any household.
 *   The publishable measures in the catalogue (utils/measureCatalogue.jsx),
 *   shown under "Policies we model".
 * - "household": modelled for one household only, in the Household
 *   calculator (utils/calculatorOnlyMeasures.js, the one list of them), and
 *   in no national figure.
 * - "none": not modelled at all (utils/unmodelledMeasures.js).
 *
 * A card's `measureId` identifies its reform even when the measure moves
 * out of the calculator-only registry and into the publication.
 */
export const MEASURE_CLASSES = Object.freeze(["population", "household", "none"]);

export const HOUSEHOLD_ONLY_TITLE = "Policies we model for households only";

/** The household-only class, said plainly: the section's line under its title. */
export const householdOnlyLine = (count = 1) =>
  `Household calculator only: our survey data can't yet estimate ${count === 1 ? "its national effect" : "their national effects"}.`;

/**
 * A policy's class: published ids (the catalogue's) first, so a measure
 * we come to publish never counts as household-only too; then the
 * calculator-only ones; any other is not modelled.
 */
export function classOf(id, { published = [], calculatorOnly = CALCULATOR_ONLY_MEASURES } = {}) {
  if (published.includes(id)) return "population";
  if (Object.hasOwn(calculatorOnly, id)) return "household";
  return "none";
}

/**
 * The cards in each class, in the list's order. Policies we model already
 * shows published reforms, so the other two sections use only `household`
 * and `none`.
 */
export function splitUnmodelled(measures = UNMODELLED_MEASURES, { calculatorOnly = CALCULATOR_ONLY_MEASURES, published = [] } = {}) {
  const split = { population: [], household: [], none: [] };
  for (const measure of measures) {
    const cls = measure.measureId ? classOf(measure.measureId, { published, calculatorOnly }) : "none";
    split[cls].push(measure);
  }
  if (split.none.length === measures.length) split.none = measures;
  return split;
}
