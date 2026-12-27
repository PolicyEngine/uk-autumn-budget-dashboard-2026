import fc from "fast-check";
import { describe, expect, it } from "vitest";
import officialCostings from "../../public/data/official_costings.json";
import { formatBnOrM, formatSignedBnOrM, shownBn } from "./moneyFormat";

const magnitudes = [0, 0.0005, 0.0025, 0.005, 0.9975, 0.9995, 1];
const boundaries = [...magnitudes, ...magnitudes.slice(1).map((x) => -x)];
const offset = fc.integer({ min: -1000, max: 1000 }).map((pounds) => pounds / 1e9);
const nearBoundary = fc.tuple(fc.constantFrom(...boundaries), offset).map(([x, delta]) => x + delta);
const amount = fc.oneof(
  fc.double({ min: -500, max: 500, noNaN: true }),
  nearBoundary,
);
const options = {
  numRuns: 500,
  examples: [
    ...boundaries, -Number.MIN_VALUE, -0, 15 / 2000, -15 / 2000, 3 / 2, 21 / 20, 9 / 8,
  ].map((x) => [x]),
};

function parseAmount(text) {
  if (text === "£0") return 0;
  const [, sign, digits, unit] = /^([+−]?)£(\d+(?:\.\d+)?)(m|bn)$/.exec(text) ?? [];
  return (sign === "−" ? -1 : 1) * Number(digits) / (unit === "m" ? 1000 : 1);
}

describe.each([0, 1, 2])("money amounts with %i billion decimal places", (decimals) => {
  const shown = (x) => shownBn(x, decimals);
  const format = (x) => formatBnOrM(x, decimals);
  const signed = (x) => formatSignedBnOrM(x, decimals);

  it("is sign symmetric", () => {
    fc.assert(fc.property(amount, (x) => {
      const abs = Math.abs(x);
      expect(shown(-abs) === -shown(abs)).toBe(true);
      expect(format(-abs)).toBe(abs === 0 ? "£0" : `−${format(abs)}`);
      const positive = signed(abs);
      expect(signed(-abs)).toBe(positive === "£0" ? positive : `−${positive.slice(1)}`);
    }), options);
  });

  it("never decreases the shown amount as the input rises", () => {
    const pairs = fc.oneof(
      fc.tuple(amount, amount),
      fc.tuple(fc.constantFrom(...boundaries), offset, offset).map(([x, a, b]) => [x + a, x + b]),
    );
    fc.assert(fc.property(pairs, ([a, b]) => {
      expect(shown(Math.min(a, b))).toBeLessThanOrEqual(shown(Math.max(a, b)));
    }), { numRuns: 500 });
  });

  it("is idempotent, including when a small negative amount rounds to zero", () => {
    fc.assert(fc.property(amount, (x) => {
      expect(shown(shown(x))).toBe(shown(x));
    }), options);
  });

  it("uses £5m steps under £1bn, with £1m steps when the nearest £5m is zero", () => {
    fc.assert(fc.property(amount, (x) => {
      if (Math.abs(x) >= 1) return;
      const step = Math.abs(x) < 5 / 2000 ? 1 : 5;
      const millions = Math.round(shown(x) * 1000);
      expect(shown(x)).toBe(millions / 1000);
      expect(millions % step === 0).toBe(true);
    }), options);
  });

  it("keeps the labels canonical and uses the Unicode minus", () => {
    fc.assert(fc.property(amount, (x) => {
      expect(format(x) === "£0").toBe(x === 0);
      for (const text of [format(x), signed(x)]) {
        expect(text).not.toMatch(/-|^−£0$|^[+−]?£(?:1000m|0(?:\.0+)?bn)$/);
      }
    }), options);
  });

  it("rejects missing and nonnumeric values", () => {
    const expectMissing = (x) => {
      expect(format(x)).toBe("");
      expect(signed(x)).toBe("—");
    };
    for (const x of [null, undefined, NaN, Infinity, -Infinity, "0", "-0.03", "1.25"]) expectMissing(x);
    fc.assert(fc.property(amount, (x) => expectMissing(String(x))), options);
  });

  it("round-trips the amount and preserves differences in whole millions", () => {
    fc.assert(fc.property(amount, (x) => {
      const text = format(x);
      if (text !== "under £1m" && text !== "−under £1m") {
        expect(parseAmount(text)).toBe(shown(x));
      }
      if (Math.abs(shown(x)) >= 1) expect(parseAmount(signed(shown(x)))).toBe(shown(x));
    }), options);
    // Differences between displayed amounts can be off the £5m grid.
    fc.assert(fc.property(fc.integer({ min: -1000, max: 1000 }), (millions) => {
      expect(parseAmount(signed(millions / 1000))).toBe(millions / 1000);
    }), { examples: [[-3], [3]] });
  });

  it("uses the under-£1m label only for nonzero amounts below half a million", () => {
    fc.assert(fc.property(amount, (x) => {
      if (Math.abs(x) < 0.0005) {
        expect(shown(x)).toBe(0);
        expect(signed(x)).toBe("£0");
        if (x !== 0) expect(format(x)).toBe(x < 0 ? "−under £1m" : "under £1m");
      } else {
        expect(format(x)).not.toMatch(/under/);
        expect(signed(x)).not.toBe("£0");
      }
    }), options);
  });

  it("signs nonzero differences and keeps both labels ordered across £1bn", () => {
    fc.assert(fc.property(amount, (x) => {
      const text = signed(x);
      if (text !== "£0") expect(text.startsWith(x < 0 ? "−" : "+")).toBe(true);
    }), options);
    const distance = fc.integer({ min: 1, max: 5000 }).map((units) => units / 1e6);
    fc.assert(fc.property(distance, distance, (below, above) => {
      for (const formatter of [format, signed]) {
        expect(parseAmount(formatter(1 - below))).toBeLessThanOrEqual(parseAmount(formatter(1 + above)));
        expect(parseAmount(formatter(-1 - above))).toBeLessThanOrEqual(parseAmount(formatter(-1 + below)));
      }
    }), { examples: [[0.0004, 0.0004]] });
  });
});

it("rounds exact £5m halfway amounts away from zero", () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 199 }), (step) => {
    const halfway = (10 * step + 5) / 2000;
    const expected = (step + 1) / 200;
    expect(shownBn(halfway)).toBe(expected);
    expect(shownBn(-halfway)).toBe(-expected);
  }), { examples: [[0], [1], [14], [199]] });
});

it("rounds on the correct side of the midpoint even when scaling loses precision", () => {
  expect(formatBnOrM(0.012499999999999999)).toBe("£10m");
  expect(formatBnOrM(1005 / 1000, 2)).toBe("£1.01bn");
  expect(formatSignedBnOrM(0.058499999999999996)).toBe("+£58m");
  expect(formatSignedBnOrM(1001 / 2000)).toBe("+£501m");
});

it.each([
  [-0.031, "−£30m"],
  [0.0002, "under £1m"],
  [-0.0002, "−under £1m"],
  [0, "£0"],
])("formats the documented example %s as %s", (x, expected) => {
  expect(formatBnOrM(x)).toBe(expected);
});

it("formats every published official costing on the £5m grid", () => {
  for (const [measure, { years }] of Object.entries(officialCostings.measures)) {
    for (const [year, row] of Object.entries(years)) {
      for (const basis of ["post_behavioural", "static_costing"]) {
        const value = row[basis];
        if (value === null) continue;
        for (const decimals of [1, 2]) {
          const text = formatBnOrM(value, decimals);
          const amount = parseAmount(text);
          const label = `${measure}/${year}/${basis}: ${text}`;
          expect(Number.isFinite(amount), label).toBe(true);
          expect(amount, label).toBe(Math.round(amount * 200) / 200);
        }
      }
    }
  }
});
