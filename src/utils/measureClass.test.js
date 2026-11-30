import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { CALCULATOR_ONLY_MEASURES, isCalculatorOnly, withCalculatorOnly, withoutCalculatorOnly } from "./calculatorOnlyMeasures";
import { HOUSEHOLD_ONLY_TITLE, MEASURE_CLASSES, classOf, householdOnlyLine, splitUnmodelled } from "./measureClass";
import { UNMODELLED_MEASURES } from "./unmodelledMeasures";

// Cards may name a reform. Its membership in the publication and the
// calculator-only registry varies independently.
const world = fc
  .record({
    cards: fc.uniqueArray(fc.integer({ min: 0, max: 30 }), { maxLength: 18 }),
    calculatorOnly: fc.uniqueArray(fc.integer({ min: 0, max: 30 }), { maxLength: 12 }),
    published: fc.uniqueArray(fc.integer({ min: 0, max: 30 }), { maxLength: 12 }),
  })
  .map(({ cards, calculatorOnly, published }) => ({
    list: cards.map((n) => ({ id: `c${n}`, name: `Card ${n}`, measureId: n % 2 === 0 ? `m${n}` : undefined })),
    calculatorOnly: Object.fromEntries(calculatorOnly.map((n) => [`m${n}`, { id: `m${n}` }])),
    published: published.map((n) => `m${n}`),
  }));

const ids = (items) => items.map(({ id }) => id);
const isSubsequence = (part, whole) => {
  let at = 0;
  for (const id of whole) if (id === part[at]) at += 1;
  return at === part.length;
};

describe("the three classes (measureClass.js)", () => {
  it("put every policy in exactly one class, published first", () => {
    fc.assert(
      fc.property(world, fc.string(), ({ calculatorOnly, published }, other) => {
        for (const id of [...Object.keys(calculatorOnly), ...published, other]) {
          const cls = classOf(id, { published, calculatorOnly });
          expect(MEASURE_CLASSES).toContain(cls);
          expect(cls === "population").toBe(published.includes(id));
          expect(cls === "household").toBe(!published.includes(id) && Object.hasOwn(calculatorOnly, id));
        }
      }),
    );
  });

  it("split the not-modelled cards into disjoint classes that cover the list, each in the list's order", () => {
    fc.assert(
      fc.property(world, ({ list, calculatorOnly, published }) => {
        const split = splitUnmodelled(list, { calculatorOnly, published });
        const parts = [split.population, split.household, split.none].map(ids);
        expect(parts.flat().sort()).toEqual(ids(list).sort());
        expect(new Set(parts.flat()).size).toBe(list.length);
        for (const part of parts) expect(isSubsequence(part, ids(list))).toBe(true);
      }),
    );
  });

  it("keep each card's words and classify its reform using the publication and registry", () => {
    fc.assert(
      fc.property(world, ({ list, calculatorOnly, published }) => {
        const split = splitUnmodelled(list, { calculatorOnly, published });
        for (const card of list) {
          const { measureId } = card;
          const expected = published.includes(measureId) ? "population" : Object.hasOwn(calculatorOnly, measureId) ? "household" : "none";
          expect(split[expected].find(({ id }) => id === card.id)).toBe(card);
        }
      }),
    );
  });

  it("leave the not-modelled list as it is when none of its cards are modelled", () => {
    fc.assert(
      fc.property(world, ({ list, calculatorOnly, published }) => {
        const bare = list.map(({ id, name }) => ({ id, name }));
        expect(splitUnmodelled(bare, { calculatorOnly, published })).toEqual({ population: [], household: [], none: bare });
        expect(splitUnmodelled(bare, { calculatorOnly, published }).none).toBe(bare);
        expect(splitUnmodelled(list, { calculatorOnly: {} }).none).toBe(list);
      }),
    );
  });

  it("say the class plainly, for one policy or several", () => {
    expect(HOUSEHOLD_ONLY_TITLE).toBe("Policies we model for households only");
    expect(householdOnlyLine(1)).toBe("Household calculator only: our survey data can't yet estimate its national effect.");
    expect(householdOnlyLine(2)).toBe("Household calculator only: our survey data can't yet estimate their national effects.");
  });
});

describe("the calculator-only measures' requests (calculatorOnlyMeasures.js)", () => {
  // Any selection of published ids, with or without a calculator-only one
  const selection = fc.uniqueArray(fc.constantFrom("a", "b", "c", "d", "e", "f", "g", ...Object.keys(CALCULATOR_ONLY_MEASURES)), { maxLength: 8 });

  it("always add every one after the selection, once each, and take them off again for every national figure", () => {
    fc.assert(
      fc.property(selection, (selected) => {
        const request = withCalculatorOnly(selected);
        // Nothing selected: no request, so nothing added
        if (selected.length === 0) {
          expect(request).toEqual([]);
          return;
        }
        expect(request.slice(0, selected.length)).toEqual(selected);
        expect(new Set(request).size).toBe(request.length);
        for (const id of request.slice(selected.length)) expect(isCalculatorOnly(id)).toBe(true);
        for (const id of Object.keys(CALCULATOR_ONLY_MEASURES)) expect(request).toContain(id);
        expect(withoutCalculatorOnly(request)).toEqual(withoutCalculatorOnly(selected));
        // Idempotent: a request that has them all gains nothing
        expect(withCalculatorOnly(request)).toEqual(request);
      }),
    );
  });
});

describe("the page's own lists", () => {
  it("give every calculator-only measure exactly one card", () => {
    const measureIds = splitUnmodelled().household.map(({ measureId }) => measureId);
    expect(measureIds.sort()).toEqual(Object.keys(CALCULATOR_ONLY_MEASURES).sort());
  });

  it("move a published measure out of both sections even after it leaves the calculator-only registry", () => {
    const split = splitUnmodelled();
    expect(split.household.map(({ id, measureId }) => [id, measureId])).toEqual([
      ["savings-income-tax", "savings_income_rates_up"],
      ["machine-games-duty", "machine_games_duty_rise"],
      ["cash-isa-limit", "cash_isa_limit_kept"],
    ]);
    expect(split.none).toHaveLength(UNMODELLED_MEASURES.length - 3);
    const calculatorOnly = { ...CALCULATOR_ONLY_MEASURES };
    delete calculatorOnly.savings_income_rates_up;
    const after = splitUnmodelled(undefined, { calculatorOnly, published: ["savings_income_rates_up"] });
    expect(ids(after.population)).toEqual(["savings-income-tax"]);
    expect(ids(after.household)).toEqual(["machine-games-duty", "cash-isa-limit"]);
    expect(ids(after.none)).not.toContain("savings-income-tax");
  });

  // No household-only measure in any national figure: the manifest, its
  // package (combined) runs, the downloads or any other published file.
  // The example households' answers (household_presets.json, one household
  // each) carry it in every entry, as every household request does
  // (calculatorOnlyMeasures.js, Vahid, 28 October 2026)
  it("keep every calculator-only measure out of everything published in public/data but the examples' answers, which all carry it", () => {
    const root = join(process.cwd(), "public", "data");
    const files = [];
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else files.push(path);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(0);
    const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
    const PRESETS = "household_presets.json";
    const presets = JSON.parse(readFileSync(join(root, PRESETS), "utf8"));
    expect(presets.entries.length).toBeGreaterThan(0);
    for (const id of Object.keys(CALCULATOR_ONLY_MEASURES)) {
      // Published after all? Then it is no longer calculator-only: take it
      // out of calculatorOnlyMeasures.js in the same change
      expect(Object.keys(manifest.measures), id).not.toContain(id);
      for (const combined of Object.values(manifest.combined ?? {})) expect(combined.measures ?? [], id).not.toContain(id);
      const naming = files.filter((path) => relative(root, path) !== PRESETS && readFileSync(path, "utf8").includes(id));
      expect(naming, id).toEqual([]);
      // The examples' shared selection never has it; every example's
      // request does, for every year, and so does the answer: among the
      // measures it includes and in its split by policy
      expect(presets.policies, id).not.toContain(id);
      for (const entry of presets.entries) {
        const at = `${entry.preset_id} ${entry.year}: ${id}`;
        expect(entry.request.policies, at).toContain(id);
        expect(entry.response.included, at).toContain(id);
        expect(entry.response.by_policy.measures.map(({ id: measure }) => measure), at).toContain(id);
      }
    }
    // Each request is the shared selection with the calculator-only
    // measures after it, as the calculator sends one (withCalculatorOnly)
    for (const entry of presets.entries) {
      expect(entry.request.policies, `${entry.preset_id} ${entry.year}`).toEqual(withCalculatorOnly(presets.policies));
    }
  });
});
