import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDashboardCsv } from "./loadDashboard";
import { COSTING_YEARS, UNMODELLED_MEASURES, UNMODELLED_POINT_LABELS } from "./unmodelledMeasures";

it("matches every unmodelled costing to Treasury Table 6.1", () => {
  const rows = parseDashboardCsv(readFileSync("data_inputs/treasury/sources/AB2026-T6.1.csv", "utf8"));
  const sourceValues = new Map(rows.map(({ row_id, fiscal_year, value_bn }) => [
    `${row_id}:${fiscal_year}`,
    value_bn,
  ]));

  for (const { id, costings } of UNMODELLED_MEASURES) {
    const uniqueRows = new Set(costings.map(({ row }) => row));
    expect(uniqueRows.size, `${id}: duplicate Table 6.1 costing row`).toBe(costings.length);
    for (const { row, values } of costings) {
      expect(values, `${id}, Table 6.1 row ${row}`).toHaveLength(COSTING_YEARS.length);
      for (const [index, year] of COSTING_YEARS.entries()) {
        const context = `${id}, Table 6.1 row ${row}, ${year}`;
        const valueBn = sourceValues.get(`${row}:${year}`);
        // Shift the source decimal before converting to a floating-point £m value.
        const valueM = Number(`${valueBn}e3`);
        expect(Number.isFinite(valueM), `${context}: invalid source value ${valueBn}`).toBe(true);
        expect(values[index], `${context} (£m)`).toBe(valueM);
      }
    }
  }
});

// Short card text (Vahid, 29 Oct: "bullets, not long paragraphs"): a
// one-line summary and one short labelled point each for what changes, who
// it reaches and why we leave it out
const words = (text) => text.trim().split(/\s+/).length;

describe("Budget policies we do not model: card text", () => {
  it("gives every card a summary of 15 words and three labelled points of 12", () => {
    for (const measure of UNMODELLED_MEASURES) {
      expect(words(measure.summary), measure.id).toBeLessThanOrEqual(15);
      expect(measure.points.map((point) => point.label), measure.id).toEqual(UNMODELLED_POINT_LABELS);
      for (const { text } of measure.points) expect(words(text), `${measure.id}: ${text}`).toBeLessThanOrEqual(12);
    }
  });

  it("keeps the old paragraph fields out: their facts are in the summary and points", () => {
    for (const measure of UNMODELLED_MEASURES) {
      for (const field of ["changes", "reaches", "household", "notModelled", "heldBack"]) expect(measure[field], `${measure.id} ${field}`).toBeUndefined();
    }
  });

  it("says each fact once: no point repeats the summary or the start", () => {
    for (const measure of UNMODELLED_MEASURES) {
      for (const { text } of measure.points) {
        expect(text, measure.id).not.toBe(measure.summary);
        expect(text.includes(measure.starts), `${measure.id}: ${text}`).toBe(false);
      }
    }
  });

  it("says lower- or higher-income, never poor or rich", () => {
    for (const measure of UNMODELLED_MEASURES) {
      for (const text of [measure.summary, ...measure.points.map((point) => point.text)]) expect(text, measure.id).not.toMatch(/\b(?:poor|poorer|poorest|rich|richer|richest|wealthy)\b/i);
    }
  });
});
