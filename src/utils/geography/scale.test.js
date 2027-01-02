import { describe, expect, it } from "vitest";
import { SCALE_COLOURS, SCALE_EXTENT, SCALE_EXTENT_BY_YEAR, colourExtent, scaleColour, scaleLabels } from "./scale";

describe("the map's colour domain", () => {
  it("is fixed in advance, ±0.05% of income or ±£50, clamping beyond it with 0 neutral", () => {
    expect(colourExtent("relative_change")).toBe(0.0005);
    expect(colourExtent("average_change")).toBe(50);
    expect(scaleLabels("relative_change", colourExtent("relative_change"))).toEqual(["−0.05%", "0%", "+0.05%"]);
    expect(scaleLabels("average_change", colourExtent("average_change"))).toEqual(["−£50", "£0", "+£50"]);
    // Beyond the ends: the end colours
    expect(scaleColour("0.004", 0.0005)).toBe(scaleColour("0.0005", 0.0005));
    expect(scaleColour("-120", 50)).toBe(scaleColour("-50", 50));
    expect(scaleColour("0", 0.0005)).toBe(SCALE_COLOURS.neutral);
    // Within: part way (0.05% is half way to teal)
    expect(scaleColour("0.00025", 0.0005)).not.toBe(scaleColour("0.0005", 0.0005));
  });

  it("has a wider range in 2026-27 only, and it depends on the year and outcome alone", () => {
    expect(scaleLabels("relative_change", colourExtent("relative_change", 2026))).toEqual(["−0.3%", "0%", "+0.3%"]);
    expect(scaleLabels("average_change", colourExtent("average_change", 2026))).toEqual(["−£150", "£0", "+£150"]);
    for (const year of [2027, 2028, 2029, 2030, 2031, undefined]) {
      expect(colourExtent("relative_change", year)).toBe(SCALE_EXTENT.relative_change);
      expect(colourExtent("average_change", year)).toBe(SCALE_EXTENT.average_change);
    }
    expect(Object.isFrozen(SCALE_EXTENT_BY_YEAR[2026])).toBe(true);
    // Changes that all took the end colour on the later years' range differ
    const steps = ["0.001", "0.0015", "0.002", "0.0025"].map((value) => scaleColour(value, colourExtent("relative_change", 2026)));
    expect(new Set(steps).size).toBe(4);
    expect(new Set(["0.001", "0.0025"].map((value) => scaleColour(value, SCALE_EXTENT.relative_change))).size).toBe(1);
  });
});
