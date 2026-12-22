import { describe, expect, it } from "vitest";
import * as script from "../../../../../scripts/pricing-check.ts";
import { PAGE_HEADER, PAGE_PRICES, PAGE_SEPARATOR, pageOf, pageRow, priceCells, pricingPage, pricingSection } from "../../support/pricing-page.ts";

interface Prices {
  readonly input: number;
  readonly cache_write_5m: number;
  readonly cache_write_1h: number;
  readonly cache_read: number;
  readonly output: number;
}

interface PageRow {
  readonly model: string;
  readonly prices: Prices;
  readonly retired: boolean;
}

interface PageResult {
  readonly rows?: readonly PageRow[];
  readonly refusal?: string;
}

interface Table {
  readonly month: string;
  readonly models: Readonly<Record<string, Prices>>;
}

type ReadPage = (text: string) => PageResult;
/** Each difference is its line, without a line end. */
type ComparePage = (rows: readonly PageRow[], table: Table) => readonly string[];

const { readPage, comparePage } = script as unknown as { readonly readPage: ReadPage; readonly comparePage: ComparePage };

const PRICES: Prices = { input: 4, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2, output: 20 };
const OPUS = pageRow("Claude Opus 5.6");
const SONNET = pageRow("Claude Sonnet 5.6");

/** The refusal of a page, which must hold no row. */
function refusalOf(name: string, page: string): string {
  const result = readPage(page);
  expect(result.rows, name).toBeUndefined();
  expect(result.refusal ?? "", name).not.toBe("");
  return result.refusal ?? "";
}

/** The refusal of a page of one good row and `row`; it names the line of `row`. */
function rowRefusal(row: string): string {
  const page = pricingPage(SONNET, row);
  const refusal = refusalOf(row, page);
  const line = page.split("\n").indexOf(row) + 1;
  expect(refusal, row).toMatch(new RegExp(`\\b${String(line)}\\b`));
  return refusal;
}

describe("readPage", () => {
  it("REQ-052/S-2/AC-1 reads the rows, their annotations and their footnote marks", () => {
    const retired = "([retired, except on Claude Models on Google Cloud (Google managed)](https://platform.claude.com/docs/en/deprecations))";
    const result = readPage(
      pricingPage(
        pageRow("Claude Opus 5.6", `${priceCells("$4", "$5", "$8", "$0.20")}<sup>2</sup> | $20 / MTok`),
        pageRow("Claude Mythos 5 ([limited availability](https://example.com/mythos))", priceCells("$10", "$12.50", "$20", "$1", "$50")),
        pageRow(`Claude Opus 4.1 ${retired}`, priceCells("$15", "$18.75", "$30", "$1.50", "$75")),
        pageRow("Claude Haiku 5.5 (for prompts up to 100,000 tokens)", priceCells("$0.10", "$0.125", "$0.20", "$0.01", "$0.50")),
        pageRow("Claude Haiku 5.5 (for prompts over 100,000 tokens)", priceCells("$0.20", "$0.25", "$0.40", "$0.02", "$1")),
        pageRow("Claude Fable 5", priceCells("$10", "$12.50", "$20", "$1", "$50")),
      ),
    );
    const large = { input: 10, cache_write_5m: 12.5, cache_write_1h: 20, cache_read: 1, output: 50 };
    expect(result.refusal).toBeUndefined();
    expect(result.rows).toEqual([
      { model: "claude-opus-5-6", prices: PRICES, retired: false },
      { model: "claude-mythos-5", prices: large, retired: false },
      { model: "claude-opus-4-1", prices: { input: 15, cache_write_5m: 18.75, cache_write_1h: 30, cache_read: 1.5, output: 75 }, retired: true },
      { model: "claude-haiku-5-5", prices: { input: 0.1, cache_write_5m: 0.125, cache_write_1h: 0.2, cache_read: 0.01, output: 0.5 }, retired: false },
      { model: "claude-fable-5", prices: large, retired: false },
    ]);
  });

  it("REQ-052/S-2/AC-2 refuses a page of another structure", () => {
    expect(readPage(pricingPage(OPUS, SONNET)).rows).toHaveLength(2);
    const section = pricingSection([OPUS]);
    const swapped = PAGE_HEADER.replace("5m cache writes | 1h cache writes", "1h cache writes | 5m cache writes");
    const pages: Readonly<Record<string, string>> = {
      "no heading": pageOf(section.replace("## Model pricing", "## Prices")),
      "two headings": pageOf(section, pricingSection([SONNET])),
      "a second table": pageOf(section, [PAGE_HEADER, PAGE_SEPARATOR, SONNET, ""].join("\n")),
      "two columns swapped": pageOf(pricingSection([OPUS], swapped)),
      "a row of five cells": pricingPage(OPUS, pageRow("Claude Sonnet 5.6", priceCells("$4", "$5", "$8", "$0.20"))),
      "no row": pricingPage(),
    };
    for (const [name, page] of Object.entries(pages)) refusalOf(name, page);
  });

  it("REQ-052/S-2/AC-2 refuses a cell it does not know, names its line and never repeats the page's text", () => {
    const cells = [
      pageRow("Claude Opus 5.6", PAGE_PRICES.replace("$4", "4")),
      pageRow("Claude Opus 5.6", `${PAGE_PRICES} (new!)`),
      pageRow("Claude Opus 5.6 (new!)"),
      pageRow("Claude Nova 1"),
      pageRow("Claude Opus 100"),
    ];
    for (const row of cells) expect(rowRefusal(row), row).not.toContain("(new!)");
    refusalOf("the same model twice", pricingPage(OPUS, SONNET, OPUS));
  });

  it("REQ-052/S-2/AC-2 refuses absurd or inconsistent prices", () => {
    const prices = [
      priceCells("$4", "$5", "$8", "$0.20", "$5000"),
      priceCells("$4", "$5", "$8", "$0", "$20"),
      priceCells("$4", "$5", "$8", "$4", "$20"),
      priceCells("$4", "$3", "$8", "$0.20", "$20"),
      priceCells("$4", "$5", "$4.50", "$0.20", "$20"),
      priceCells("$4", "$5", "$8", "$0.20", "$4"),
    ];
    for (const cells of prices) rowRefusal(pageRow("Claude Opus 5.6", cells));
  });

  it("REQ-052/S-2/AC-2 refuses a second table that stands in a block quote", () => {
    const tables: Readonly<Record<string, readonly string[]>> = {
      "in a block quote": ["> | Model | Base input tokens |", "> | --- | --- |", "> | Claude Opus 5.6 | $9 / MTok |"],
      "in a block quote, without outer pipes": ["> Model | Base input tokens", "> --- | ---", "> Claude Opus 5.6 | $9 / MTok"],
    };
    for (const [name, lines] of Object.entries(tables)) refusalOf(name, pageOf(pricingSection([OPUS]), [...lines, ""].join("\n")));
  });
});

describe("comparePage", () => {
  function row(model: string, change: Partial<PageRow> = {}): PageRow {
    return { model, prices: PRICES, retired: false, ...change };
  }

  function tableOf(...models: readonly string[]): Table {
    return { month: "2026-12", models: Object.fromEntries(models.map((model) => [model, PRICES])) };
  }

  it("REQ-052/S-2/AC-3 gives the differences by kind, then by ID, and none for an older model", () => {
    const rows = [
      row("claude-opus-5-7"),
      row("claude-opus-5-6", { prices: { ...PRICES, input: 3 } }),
      row("claude-opus-5-5"),
      row("claude-opus-4-5"),
      row("claude-sonnet-5-6", { retired: true }),
      row("claude-fable-5"),
    ];
    expect(comparePage(rows, tableOf("claude-opus-5-6", "claude-opus-5-5", "claude-sonnet-5-6", "claude-haiku-4-5"))).toEqual([
      "NEW claude-fable-5",
      "NEW claude-opus-5-7",
      "PRICE claude-opus-5-6: input 4 -> 3",
      "ABSENT claude-haiku-4-5",
      "RETIRED claude-sonnet-5-6",
    ]);
  });

  it("REQ-052/S-2/AC-3 compares versions as numbers, and ignores a retired new model and a retired older one", () => {
    const rows = [row("claude-opus-5-10"), row("claude-opus-5-9"), row("claude-opus-5-8", { retired: true }), row("claude-fable-5", { retired: true })];
    expect(comparePage(rows, tableOf("claude-opus-5-9", "claude-opus-5-8"))).toEqual(["NEW claude-opus-5-10"]);
  });
});
