/**
 * Smoke test of the five tabs, and Population impact's other sub-tabs,
 * on the real data.
 *
 * Each tab is opened by its address (?tab=, ?sub=), as a shared link opens it, and
 * rendered with every data file served from public/ as the deployed page
 * serves it, and the household API answered with its fixture
 * (src/test/fixtures/householdImpact.json, shaped as the route's
 * contract). A tab fails if rendering throws, if anything logs a
 * console error, if a data file it fetches is missing, or if it shows an
 * error message instead of its content.
 *
 * Why jsdom and not a browser: it needs no new dependency or browser
 * download on runners that already queue, runs in the Frontend tests job
 * and on any laptop with bun, and reads the same files the build ships.
 * What jsdom cannot show (that the built site serves the page and these
 * files with HTTP 200) the "Built site" CI job checks against `next start`.
 */
import { expectCompletePills } from "./test/optionsPills";
import { downloadMenus, STANDARD_FORMATS } from "./test/downloadMenus";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App, { VIEWS, preloadAllViews } from "./App";
import { clearHouseholdImpactCache } from "./hooks/useHouseholdImpact";
import { clearBasisIncomeCache } from "./hooks/useBasisIncome";
import { clearOutlookCache } from "./utils/livingStandards/outlook";
import { resetSavedWizard } from "./components/HouseholdCalculator";
import { householdAnswerFor } from "./test/householdFixture";
import { dashboardFixtureFetch } from "./test/dashboardFixture";
import { fixtureJson } from "./test/publicationFixture";
import { receiptEngine } from "./utils/publication/load";
import { CANDIDATE_PROVISIONAL_LABEL } from "./utils/publication/manifest";
import { receiptDefinitionFor, reportedDefinitions, requestedDefinitions, route } from "./test/definitionsFixture";
import { SAVINGS_INCOME_RATES_ID, withoutCalculatorOnly } from "./utils/calculatorOnlyMeasures";
import { OBR_CARD_TITLE, OBR_PENDING } from "./components/OBRComparisonTable";
import { POVERTY_FIGURES_SHOWN } from "./utils/povertyFigures";

// Every view's code is in before a test renders it (App.jsx lazyView)
beforeAll(preloadAllViews, 60_000);

// The receipt fixture's supported year follows the engine's projection
// end (currently beyond the dashboard's Budget-year window). Exercise the
// live calculator in that verified fixture year without rewriting receipts.
vi.mock("./utils/displayYears", async (original) => {
  const actual = await original();
  const { IN_DATA } = await import("./test/publicationFixture");
  // App shows the years yearsForSelection returns and moves a year it does
  // not offer back to DEFAULT_DISPLAY_YEAR, so the fixture year is added
  // there too (the real function closes over the real DISPLAY_YEARS)
  const withFixtureYear = (years) => [...new Set([...years, IN_DATA])];
  return {
    ...actual,
    DEFAULT_DISPLAY_YEAR: IN_DATA,
    DISPLAY_YEARS: withFixtureYear(actual.DISPLAY_YEARS),
    yearsForSelection: (rows, selected) => withFixtureYear(actual.yearsForSelection(rows, selected)),
  };
});

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const API = "https://household-api.test";
const HOUSEHOLD_API = `${API}/api/household-impact`;

// Results by area come only from the disclosure layer, which has not
// published them yet: the page shows "not yet published" on a 404.
// The official costings follow the Budget; until then Public finances shows
// the comparison's card empty, saying when it fills in.
const NOT_YET_PUBLISHED = new Set([
  "/data/regional.csv",
  "/data/constituency.csv",
  "/data/release-index.json",
  "/data/official_costings.json",
]);

// Text that means a tab failed instead of showing its content.
const FAILURE_TEXT = [
  /This build has no NEXT_PUBLIC_HOUSEHOLD_API_URL/,
  /Results are not available here/,
  /API error/,
  /Application error/,
  /Something went wrong/i,
  /could not be (loaded|fetched|read)/i,
  /HTTP \d{3}/,
];

// What each tab shows only once its data has loaded. (jsdom lays nothing
// out, so charts draw no values; these are the data-driven text around them.)
const LOADED = {
  // App.jsx renders All households' sections only once the CSVs are read.
  dashboard: (panel) => within(panel).findAllByRole("heading", { name: "By area" }),
  // Population impact's other sub-tabs, by ?sub=
  living: (panel) => within(panel).findAllByRole("heading", { name: /Change in income inequality/ }),
  // Population impact's Poverty while its figures are shown; while they are
  // withheld (povertyFigures.js), ?sub=poverty opens Public finances
  ...(POVERTY_FIGURES_SHOWN
    ? { poverty: (panel) => within(panel).findAllByRole("heading", { name: /Change in the poverty rate/ }) }
    : { povertyFallback: (panel) => within(panel).findAllByRole("heading", { name: /Revenue impact/ }) }),
  finances: (panel) => within(panel).findAllByRole("heading", { name: /Revenue impact/ }),
  // The cards, "Your household" first; the form and results are checked
  // below.
  household: (panel) => within(panel).findAllByRole("heading", { name: "Choose a household" }),
  // Population impact's Young people sub-tab (?sub=young): the cards
  // render once age_impact.csv is read.
  // Young people and Pensioners read the age table from verified artifacts;
  // the fixture's carry none, so both say so (#104)
  age: (panel) => within(panel).findAllByText(/Results by age are not available/),
  // The Pre-measures forecast's sub-tabs (?tab=outlook&sub=): each heading
  // shows once the outlook is read. Living standards is the default.
  outlook: (panel) => within(panel).findAllByRole("heading", { name: "Living standards under current law" }),
  outlookPoverty: (panel) => within(panel).findAllByRole("heading", { name: "Poverty under current law" }),
  outlookForecast: (panel) => within(panel).findAllByRole("heading", { name: /economic forecasts?$/ }),
  // Its Forecast vintages sub-tab (?sub=vintages): the chart card shows
  // once the forecasts file is read.
  vintages: (panel) => within(panel).findAllByRole("heading", { name: "Real household disposable income per head" }),
  // Every published measure's card, whatever the band's selection
  policies: (panel) => within(panel).findAllByRole("listitem"),
  methodology: (panel) => within(panel).findAllByRole("heading"),
};

// React's act() warning is a jsdom test artefact (state set after an
// awaited fetch); a browser never logs it. Any other console error fails.
const TEST_ONLY = /^An update to .* inside a test was not wrapped in act/;

let requests;
let consoleErrors;

const publicationFetch = dashboardFixtureFetch();

// The household API must run the model versions the approved receipts
// record, or Household calculator shows nothing: answer with alpha's.
const PUBLISHED_ENGINE = receiptEngine(
  fixtureJson(`${fixtureJson("manifest.json").measures.alpha.artifact}/receipt.json`),
);
// And compute each measure from the definition its receipt approved: answer
// with each requested measure's.
const publishedDefinition = receiptDefinitionFor(fixtureJson);
function publishedAnswerFor(body, url) {
  const answer = householdAnswerFor(body);
  return {
    ...answer,
    engine: { ...answer.engine, ...PUBLISHED_ENGINE },
    definitions: reportedDefinitions(url, publishedDefinition),
  };
}

function serve(input, init = {}) {
  const url = typeof input === "string" ? input : input.url;
  const method = (init.method ?? input.method ?? "GET").toUpperCase();
  if (url.startsWith(HOUSEHOLD_API)) {
    const ok = route(url) === HOUSEHOLD_API && method === "POST";
    requests.push({ url, status: ok ? 200 : 404, body: init.body });
    return ok
      ? new Response(JSON.stringify(publishedAnswerFor(init.body, url)), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      : new Response("{}", { status: 404 });
  }
  if (url.startsWith(API)) {
    // Any other route on the API
    requests.push({ url, status: 404 });
    return new Response("{}", { status: 404 });
  }
  const { pathname } = new URL(url, "http://localhost");
  if (pathname === "/data/manifest.json" || pathname.startsWith("/data/artifacts/")) return publicationFetch(url, init);
  const path = normalize(join(PUBLIC, decodeURIComponent(pathname)));
  const found = path.startsWith(PUBLIC) && existsSync(path) && statSync(path).isFile();
  requests.push({ url: pathname, status: found ? 200 : 404 });
  return found ? new Response(readFileSync(path), { status: 200 }) : new Response("", { status: 404 });
}

beforeEach(() => {
  requests = [];
  consoleErrors = [];
  vi.stubEnv("NEXT_PUBLIC_HOUSEHOLD_API_URL", HOUSEHOLD_API);
  clearHouseholdImpactCache();
  clearBasisIncomeCache();
  // Each test reads the outlook afresh, so its requests can be counted
  clearOutlookCache();
  // Each tab opens as a new visit would: the form at its first step
  resetSavedWizard();
  vi.stubGlobal("fetch", vi.fn(async (input, init) => serve(input, init)));
  vi.spyOn(console, "error").mockImplementation((...args) => {
    const message = args.map((a) => (a instanceof Error ? a.message : String(a))).join(" ");
    if (!TEST_ONLY.test(message)) consoleErrors.push(message);
  });
  try {
    window.localStorage.clear();
  } catch {
    // no storage: nothing saved to clear
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// What a withheld poverty or people-affected figure would say (povertyFigures.js),
// and the views that must say none of it
const WITHHELD_TEXT = /poverty|people affected|of people move|winners and losers|better off|worse off/i;
const WITHHELD_IN = new Set(["dashboard", "age", "living", "finances", "povertyFallback", "household"]);

// Each tab by its address, and Population impact's other sub-tabs:
// [name, LOADED key, address, the panel's label]
const CASES = [
  // Population impact opens on Public finances; All households is ?sub=all
  ...VIEWS.map((v) => [v.label, v.value, v.value === "dashboard" ? "/?sub=all" : `/?tab=${v.value}`, v.label]),
  ["Population impact: By age", "age", "/?sub=age", "By age"],
  ["Population impact: Living standards", "living", "/?sub=living", "Living standards"],
  POVERTY_FIGURES_SHOWN
    ? ["Population impact: Poverty", "poverty", "/?sub=poverty", "Poverty"]
    : ["Population impact: ?sub=poverty, withheld", "povertyFallback", "/?sub=poverty", "Public finances"],
  // The bare address is the landing page, over this view (landing.test.jsx)
  ["Population impact: Public finances", "finances", "/?tab=dashboard", "Public finances"],
  ["Pre-measures forecast: Poverty", "outlookPoverty", "/?tab=outlook&sub=poverty", "Poverty"],
  ["Pre-measures forecast: Forecast changes", "outlookForecast", "/?tab=outlook&sub=forecast", "Forecast changes"],
  ["Pre-measures forecast: Forecast vintages", "vintages", "/?tab=outlook&sub=vintages", "Forecast vintages"],
];

describe("each of the five tabs and their sub-tabs, on a verified publication and real baseline data", () => {
  it("covers every tab", () => {
    expect(CASES.map((c) => c[1]).sort()).toEqual(Object.keys(LOADED).sort());
  });

  it.each(CASES)(
    "%s renders its content with no error",
    async (_name, value, address, label) => {
      window.history.replaceState({}, "", address);
      render(<App />);
      await waitFor(() => expect(document.querySelector('.app[data-publication="verified"]')).not.toBeNull());
      const panel = await screen.findByRole("tabpanel", { name: label });
      expect(await LOADED[value](panel, { timeout: 5000 })).not.toHaveLength(0);
      // Let every request the tab started settle.
      await new Promise((resolve) => setTimeout(resolve, 50));
      // Every Options pill on the tab names every choice its dialog holds
      expectCompletePills(panel);
      // Every card's Download offers the same formats (CSV, PNG, SVG)
      const menus = downloadMenus(panel);
      for (const menu of menus) expect(menu.formats, menu.name).toEqual(STANDARD_FORMATS);
      // While the poverty and people-affected figures are withheld
      // (povertyFigures.js), no Population impact sub-tab or the Household
      // calculator shows or offers one
      if (!POVERTY_FIGURES_SHOWN && WITHHELD_IN.has(value)) {
        expect(panel.textContent).not.toMatch(WITHHELD_TEXT);
        for (const menu of menus) expect(menu.name ?? "").not.toMatch(WITHHELD_TEXT);
        expect(within(panel.closest("#panel-dashboard") ?? panel).queryByRole("tab", { name: "Poverty" })).toBeNull();
      }
      if (value === "povertyFallback") expect(new URLSearchParams(window.location.search).get("sub")).toBeNull();

      for (const pattern of FAILURE_TEXT) {
        expect(document.body.textContent, String(pattern)).not.toMatch(pattern);
      }
      expect(consoleErrors).toEqual([]);
      const missing = requests.filter(
        (r) => r.status !== 200 && !NOT_YET_PUBLISHED.has(r.url),
      );
      expect(missing).toEqual([]);
      if (value === "household") {
        // "Your household" opens the form; its first box is the head's
        // age, with its default
        fireEvent.click(within(panel).getByRole("button", { name: /^Your household/ }));
        expect(within(panel).getByRole("spinbutton", { name: "Age" })).toHaveValue(30);
        // Before Calculate the only requests are the example cards' own
        // figures (the fixture's measures are not the presets file's, so
        // they are asked in the background): headlines, never your household
        const yours = (r) => JSON.parse(r.body).household.age === 30;
        const beforeCalculate = requests.filter((r) => route(r.url) === HOUSEHOLD_API);
        expect(beforeCalculate.filter(yours)).toEqual([]);
        expect(beforeCalculate.every((r) => JSON.parse(r.body).include.length === 0)).toBe(true);
        // Every answer has a default: one press asks the household API in
        // two stages and shows the answer
        fireEvent.click(within(panel).getByRole("button", { name: /^Calculate/ }));
        expect(
          await within(panel).findByText(/^Your change$/, {}, { timeout: 5000 }),
        ).toBeInTheDocument();
        await waitFor(() => expect(panel.querySelector('.net-income-waterfall[data-split="ready"]')).not.toBeNull(), {
          timeout: 5000,
        });
        for (const menu of downloadMenus(panel)) expect(menu.formats, menu.name).toEqual(STANDARD_FORMATS);
        const asked = requests.filter((r) => route(r.url) === HOUSEHOLD_API);
        expect(asked.filter(yours).map((r) => JSON.parse(r.body).include)).toEqual([[], ["sweep"], ["by_policy"]]);
        // Every request, the example cards' too, names each measure it
        // asks about with that measure's approved commit. The saver's card
        // also asks with the calculator-only savings rise, which has no
        // published figures and so no approved definition to name
        expect(asked.some((r) => JSON.parse(r.body).policies.includes(SAVINGS_INCOME_RATES_ID))).toBe(true);
        for (const r of asked) {
          const named = requestedDefinitions(r.url);
          expect(named.map(([id]) => id)).toEqual(withoutCalculatorOnly(JSON.parse(r.body).policies).sort());
          for (const [id, commit] of named) expect(commit).toBe(publishedDefinition(id).git_sha);
        }
        expect(requests.filter((r) => r.url.startsWith(API)).every((r) => route(r.url) === HOUSEHOLD_API)).toBe(
          true,
        );
        for (const pattern of FAILURE_TEXT) {
          expect(document.body.textContent, String(pattern)).not.toMatch(pattern);
        }
        expect(consoleErrors).toEqual([]);
      }
    },
    15000,
  );

  // Living standards and Poverty are in both views, under the same names:
  // with the selected measures on Population impact (?sub=living,
  // ?sub=poverty), without them on the Pre-measures forecast
  // (?tab=outlook&sub=…), each linking to its twin
  it.each([
    ["living", "Living standards", /^Change in income inequality/, "Living standards under current law", ["Incomes over time", "Growth across the distribution", "Inequality over time \\(current law\\)"]],
    // Only while the policies' poverty figures are shown (povertyFigures.js)
    ...(POVERTY_FIGURES_SHOWN
      ? [["poverty", "Poverty", /^Change in the poverty rate/, "Poverty under current law", ["Poverty over time", "Change in poverty by group"]]]
      : []),
  ])("?sub=%s shows the measures, its twin on the Pre-measures forecast current law", async (sub, label, measures, currentLaw, cards) => {
    window.history.replaceState({}, "", `/?sub=${sub}`);
    render(<App />);
    await waitFor(() => expect(document.querySelector('.app[data-publication="verified"]')).not.toBeNull());
    const panel = await screen.findByRole("tabpanel", { name: label });
    expect(await within(panel).findAllByRole("heading", { name: measures }, { timeout: 5000 })).not.toHaveLength(0);
    expect(panel.textContent).toMatch(/With the selected policies[.:,]/);
    // (the growth card with the measures links to its twin as "Without the measures")
    expect(panel.textContent).not.toMatch(/Without the policies \(current law\)|Without the policies:/);
    expect(within(panel).queryByRole("heading", { name: currentLaw })).toBeNull();
    // The one link to its twin
    fireEvent.click(within(panel).getByRole("link", { name: "See without them →" }));
    const twin = screen.getByRole("tabpanel", { name: label });
    expect(twin.closest("#panel-outlook")).not.toBeNull();
    await within(twin).findByRole("heading", { name: currentLaw }, { timeout: 5000 });
    for (const name of cards) {
      expect(await within(twin).findByRole("heading", { level: 3, name: new RegExp(`^${name}$`) })).toBeInTheDocument();
    }
    expect(twin.textContent).toMatch(/Current law, before any Budget policy\./);
    expect(twin.textContent).not.toMatch(/With the selected policies/);
    expect(within(twin).getByRole("link", { name: "See with the policies →" })).toBeInTheDocument();
    expect(requests.filter((r) => r.url.endsWith("living_standards_outlook.json"))).toHaveLength(1);
    expect(consoleErrors).toEqual([]);
  }, 15000);

  it("reads the outlook once for all of the Pre-measures forecast's sub-tabs", async () => {
    window.history.replaceState({}, "", "/?tab=outlook");
    render(<App />);
    await waitFor(() => expect(document.querySelector('.app[data-publication="verified"]')).not.toBeNull());
    const living = await screen.findByRole("tabpanel", { name: "Living standards" });
    await within(living).findByRole("heading", { level: 3, name: /^Incomes over time$/ }, { timeout: 5000 });
    fireEvent.click(screen.getByRole("tab", { name: "Poverty" }));
    const poverty = screen.getByRole("tabpanel", { name: "Poverty" });
    await within(poverty).findByRole("heading", { level: 3, name: /^Poverty over time$/ }, { timeout: 5000 });
    fireEvent.click(screen.getByRole("tab", { name: "Forecast changes" }));
    const forecast = screen.getByRole("tabpanel", { name: "Forecast changes" });
    expect(await within(forecast).findByRole("heading", { name: /economic forecasts?$/ })).toBeInTheDocument();
    expect(requests.filter((r) => r.url.endsWith("living_standards_outlook.json"))).toHaveLength(1);
    expect(document.querySelectorAll("#current-law-incomes")).toHaveLength(1);
    expect(document.querySelectorAll("#current-law-poverty")).toHaveLength(1);
  }, 15000);

  it("fails the Household calculator tab when the API URL is not set", async () => {
    // The tab's call never leaves the page, and it says so where the
    // results would be: the check above would catch it.
    vi.stubEnv("NEXT_PUBLIC_HOUSEHOLD_API_URL", "");
    window.history.replaceState({}, "", "/?tab=personal");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Your household/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Calculate/ }));
    await waitFor(() =>
      expect(document.body.textContent).toMatch(/This build has no NEXT_PUBLIC_HOUSEHOLD_API_URL/),
    );
    expect(requests.some((r) => r.url.startsWith(API))).toBe(false);
  });

  it("keeps a household calculation running across a tab switch, and shows its answer on return", async () => {
    // Hold the household API's answers until released
    const held = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input, init = {}) => {
        const url = typeof input === "string" ? input : input.url;
        if (route(url) === HOUSEHOLD_API) {
          return new Promise((resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
            held.push(() => resolve(serve(input, init)));
          });
        }
        return serve(input, init);
      }),
    );
    window.history.replaceState({}, "", "/?tab=personal");
    render(<App />);
    // The views are rebuilt once the publication verifies
    await waitFor(() => expect(document.querySelector('.app[data-publication="verified"]')).not.toBeNull());
    const personal = await screen.findByRole("tabpanel", { name: "Household calculator" });
    fireEvent.click(await within(personal).findByRole("button", { name: /^Your household/ }));
    fireEvent.click(await within(personal).findByRole("button", { name: /^Calculate/ }));
    await waitFor(() => expect(held).toHaveLength(1));

    // Away to Methodology while the first stage is in flight
    fireEvent.click(screen.getByRole("tab", { name: "Methodology" }));
    expect(personal).not.toBeVisible();
    held.shift()();
    // The second stage (the sweep and the split by policy, asked for at
    // once) follows while the view is hidden
    await waitFor(() => expect(held).toHaveLength(2));
    held.shift()();
    held.shift()();
    await waitFor(() => expect(requests.filter((r) => route(r.url) === HOUSEHOLD_API)).toHaveLength(3));

    // Back: the same view, with the finished answer, and nothing asked again
    fireEvent.click(screen.getByRole("tab", { name: "Household calculator" }));
    expect(screen.getByRole("tabpanel", { name: "Household calculator" })).toBe(personal);
    expect(await within(personal).findByText(/^Your change$/)).toBeInTheDocument();
    await waitFor(() => expect(personal.querySelector('.net-income-waterfall[data-split="ready"]')).not.toBeNull());
    expect(requests.filter((r) => route(r.url) === HOUSEHOLD_API)).toHaveLength(3);
    expect(held).toHaveLength(0);
  });

  it("shows the OBR comparison's card empty, with no figures, until the OBR's costings are in", async () => {
    window.history.replaceState({}, "", "/?sub=finances");
    render(<App />);
    await screen.findByRole("heading", { name: /Revenue impact/ }, { timeout: 5000 });
    await screen.findByText(OBR_PENDING, {}, { timeout: 5000 });
    const cards = document.querySelectorAll("#obr-comparison");
    expect(cards).toHaveLength(1);
    expect(within(cards[0]).getByRole("heading", { name: OBR_CARD_TITLE })).toBeInTheDocument();
    expect(within(cards[0]).queryByRole("button")).toBeNull();
    expect(cards[0].textContent).not.toMatch(/£/);
    // Below Revenue impact
    expect(document.querySelector("#revenue").compareDocumentPosition(cards[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Compare with the official costings" })).toBeNull();
  });

  it("says nothing that stops being true on Budget day, on any view but Methodology", async () => {
    window.history.replaceState({}, "", "/?sub=finances");
    render(<App />);
    await screen.findByRole("heading", { name: /Revenue impact/ }, { timeout: 5000 });
    // Poverty only while its figures are shown (povertyFigures.js)
    for (const tab of ["All households", "Living standards", ...(POVERTY_FIGURES_SHOWN ? ["Poverty"] : []), "Household calculator", "Pre-measures forecast", "Forecast vintages", "Population impact"]) {
      fireEvent.click(screen.getByRole("tab", { name: tab }));
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    // Every view opened so far stays mounted; Methodology is never opened
    // The one exception: the provisional label names candidate measures
    // while the manifest predates the Budget (Vahid, 26 October)
    // and the official costings card's empty line, which names their date
    // until the file is published (Vahid, 27 October)
    const text = document.body.textContent.replaceAll(CANDIDATE_PROVISIONAL_LABEL, "").replaceAll(OBR_PENDING, "");
    expect(text).not.toMatch(/pre-Budget/i);
    expect(text).not.toMatch(/28 October/);
    expect(text).not.toMatch(/candidate/i);
  });

  it("keeps a hidden view's progress inside it: nothing of it shows on another view", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input, init = {}) => {
        const url = typeof input === "string" ? input : input.url;
        // The household API never answers here (every request names the
        // definitions it expects, so it is told by its route)
        if (route(url) === HOUSEHOLD_API) return new Promise(() => {});
        return serve(input, init);
      }),
    );
    window.history.replaceState({}, "", "/?tab=household");
    render(<App />);
    await waitFor(() => expect(document.querySelector('.app[data-publication="verified"]')).not.toBeNull());
    const household = await screen.findByRole("tabpanel", { name: "Household calculator" });
    fireEvent.click(await within(household).findByRole("button", { name: /^Your household/ }));
    fireEvent.click(await within(household).findByRole("button", { name: /^Calculate/ }));
    await waitFor(() => expect(household.querySelector(".processing-panel")).not.toBeNull());
    fireEvent.click(screen.getByRole("tab", { name: "Methodology" }));
    expect(household).not.toBeVisible();
    for (const node of document.querySelectorAll(".processing-panel, .processing-bar, .skeleton-chip")) {
      expect(node.closest('[role="tabpanel"]')).toBe(household);
      expect(node).not.toBeVisible();
    }
    const methodology = screen.getByRole("tabpanel", { name: "Methodology" });
    expect(methodology).toBeVisible();
    expect(methodology.textContent).not.toMatch(/Calculating your household/);
  });
});

describe("the income decile card", () => {
  it("is on All households after the map: one card, £ or % in its Options, beside the household scatter, and not on Living standards", async () => {
    window.history.replaceState({}, "", "/?sub=all");
    render(<App />);
    await waitFor(() => expect(document.querySelector('.app[data-publication="verified"]')).not.toBeNull());
    const panel = await screen.findByRole("tabpanel", { name: "All households" });
    const title = await within(panel).findByRole("heading", { level: 3, name: /^Impact by income decile, \d{4}-\d{2}$/ }, { timeout: 5000 });
    expect(within(panel).queryByRole("heading", { level: 3, name: /^(Absolute|Relative) impact by income decile/ })).toBeNull();
    const section = title.closest("#deciles");
    expect(section).not.toBeNull();
    // The scatter shares the decile card's row
    const scatter = await within(section).findByRole("heading", { level: 3, name: /^Household income impacts/ }, { timeout: 5000 });
    expect(scatter.closest(".charts-grid")).toBe(title.closest(".charts-grid"));
    // No section-level Policies key above the map: each chart draws its own
    const map = panel.querySelector("#constituencies");
    for (const key of panel.querySelectorAll(".measure-key")) expect(key.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeFalsy();
    expect(within(panel).getByRole("heading", { level: 2, name: "By income" })).toBeInTheDocument();
    expect(panel.querySelector("#constituencies").compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // £ by default; % of net income in the Options, kept in the address
    const card = title.closest(".waterfall-chart");
    expect(card).not.toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: /^Options:/ }));
    fireEvent.click(within(within(card).getByRole("radiogroup", { name: "Show the change as" })).getByRole("radio", { name: "% of net income (relative)" }));
    await waitFor(() => expect(section.querySelector(".distributional-chart")).not.toBeNull());
    expect(section.querySelector(".waterfall-chart")).toBeNull();
    expect(within(section).getByRole("heading", { level: 3, name: /^Impact by income decile, / })).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("decile")).toBe("relative");
    window.history.replaceState({}, "", "/");
    fireEvent.click(screen.getByRole("tab", { name: "Living standards" }));
    const living = screen.getByRole("tabpanel", { name: "Living standards" });
    await within(living).findAllByRole("heading", { name: /^Change in income inequality/ }, { timeout: 5000 });
    expect(within(living).queryByRole("heading", { name: /impact by income decile/i })).toBeNull();
  }, 15000);

  it("opens All households from an old #deciles link", async () => {
    window.history.replaceState({}, "", "/?sub=living#deciles");
    render(<App />);
    await waitFor(() => expect(document.querySelector('.app[data-publication="verified"]')).not.toBeNull());
    const panel = await screen.findByRole("tabpanel", { name: "All households" });
    expect(new URLSearchParams(window.location.search).get("sub")).toBe("all");
    expect(await within(panel).findByRole("heading", { level: 3, name: /^Impact by income decile/ }, { timeout: 5000 })).toBeInTheDocument();
  }, 15000);
});
