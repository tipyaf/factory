/** REQ-052/S-2: the official pricing page, made by a test. */

export const PAGE_HEADER = "| Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens |";
export const PAGE_SEPARATOR = "| --- | --- | --- | --- | --- | --- |";
/** The price cells of `$4`, `$5`, `$8`, `$0.20` and `$20`, the prices `priceTable` of `model-tables.ts` gives a model. */
export const PAGE_PRICES = priceCells("$4", "$5", "$8", "$0.20", "$20");

export function priceCells(...prices: readonly string[]): string {
  return prices.map((price) => `${price} / MTok`).join(" | ");
}

/** A row of the page; `prices` holds the five price cells. */
export function pageRow(model: string, prices: string = PAGE_PRICES): string {
  return `| ${model} | ${prices} |`;
}

/** The section `## Model pricing` with one table of `rows`. */
export function pricingSection(rows: readonly string[], header: string = PAGE_HEADER): string {
  return ["## Model pricing", "", "The prices of each model.", "", header, PAGE_SEPARATOR, ...rows, ""].join("\n");
}

/** A page with text before the section and another table in a section after it. */
export function pageOf(...sections: readonly string[]): string {
  const batch = ["## Batch processing", "", "| Model | Batch input |", "| --- | --- |", "| Claude Opus 5.6 | $2 / MTok |", ""].join("\n");
  return ["# Pricing", "", "Prices in USD.", "", ...sections, batch].join("\n");
}

export function pricingPage(...rows: readonly string[]): string {
  return pageOf(pricingSection(rows));
}
