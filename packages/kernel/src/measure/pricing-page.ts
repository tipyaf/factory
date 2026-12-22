import { isMap, parseDocument, visit, type Document } from "yaml";
import { compareModelVersions, parseModelId } from "./models.ts";
import type { PriceTable, Prices } from "./pricing.ts";

/** The decisions of `scripts/pricing-check.ts` on the official pricing page (REQ-052 S-2). Pure. */

export interface PageRow {
  readonly model: string;
  readonly prices: Prices;
  readonly retired: boolean;
}

export type PageResult = { readonly rows: PageRow[]; readonly refusal?: never } | { readonly refusal: string; readonly rows?: never };

export const PAGE_LIMIT_BYTES = 1_000_000;

const HEADING = "## Model pricing";
const HEADER = "| Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens |";
const COLUMNS = ["input", "cache_write_5m", "cache_write_1h", "cache_read", "output"] as const;
const DELIMITER = /^\s*(?=.*\|)(?=.*-)[\s|:-]+$/;
const SEPARATOR = /^\|(?:\s*:?-+:?\s*\|){6}$/;
const NAME = /^Claude (Fable|Mythos|Opus|Sonnet|Haiku) (\d{1,2})(?:\.(\d{1,2}))?(?= \(|$)/;
const PRICE = /^\$(\d+(?:\.\d+)?) \/ MTok(?:<sup>\d+<\/sup>)?$/;
const LIMITED = /^ \(\[limited availability\]\([^()\s]+\)\)/;
const RETIRED = /^ \(\[retired[^[\]]*\]\([^()\s]+\)\)/;
const UP_TO = /^ \(for prompts up to 100,000 tokens\)/;
const OVER = /^ \(for prompts over 100,000 tokens\)/;

interface Name {
  readonly model: string;
  readonly retired: boolean;
  /** A row of the higher prices of long prompts, which the table does not hold. */
  readonly skipped: boolean;
}

function readName(cell: string): Name | undefined {
  const match = NAME.exec(cell);
  const [whole, family, major, minor] = match ?? [];
  if (whole === undefined || family === undefined || major === undefined) return undefined;
  let rest = cell.slice(whole.length);
  const found = new Set<RegExp>();
  while (rest !== "") {
    const annotation = [LIMITED, RETIRED, UP_TO, OVER].find((pattern) => pattern.test(rest));
    if (annotation === undefined) return undefined;
    found.add(annotation);
    rest = rest.replace(annotation, "");
  }
  if (found.has(UP_TO) && found.has(OVER)) return undefined;
  const version = minor === undefined ? major : `${major}-${minor}`;
  return { model: `claude-${family.toLowerCase()}-${version}`, retired: found.has(RETIRED), skipped: found.has(OVER) };
}

function readPrices(cells: readonly string[]): Prices | string {
  const values: number[] = [];
  for (const cell of cells) {
    const digits = PRICE.exec(cell)?.[1];
    if (digits === undefined) return "a price cell is not `$<number> / MTok`";
    const value = Number(digits);
    if (!(value > 0 && value <= 1000)) return "a price is not above 0 and at most 1000";
    values.push(value);
  }
  const [input = 0, write5m = 0, write1h = 0, read = 0, output = 0] = values;
  if (!(read < input && input <= write5m && write5m <= write1h)) return "the cache prices are not cache_read < input <= cache_write_5m <= cache_write_1h";
  if (!(input < output)) return "the input price is not below the output price";
  return { input, cache_write_5m: write5m, cache_write_1h: write1h, cache_read: read, output };
}

/** The rows of the page's table of model prices; any doubt refuses the whole page, without repeating its text. */
export function readPage(text: string): PageResult {
  const lines = text.split(/\r?\n/).map((line) => line.trimEnd());
  const refuse = (rule: string, index: number): PageResult => ({ refusal: `${rule} (line ${String(index + 1)})` });
  const headings = lines.flatMap((line, index) => (line === HEADING ? [index] : []));
  const [heading, again] = headings;
  if (heading === undefined) return refuse(`no heading \`${HEADING}\``, 0);
  if (again !== undefined) return refuse(`a second heading \`${HEADING}\``, again);
  const next = lines.findIndex((line, index) => index > heading && /^#{1,2} /.test(line));
  const end = next < 0 ? lines.length : next;
  const isTableLine = (line: string): boolean => {
    const unquoted = line.replace(/^(?:\s*>)+/, "");
    return unquoted.trimStart().startsWith("|") || DELIMITER.test(unquoted);
  };
  const header = lines.findIndex((line, index) => index > heading && index < end && isTableLine(line));
  if (header < 0) return refuse("no table in the section", heading);
  if (lines[header] !== HEADER) return refuse("the table header is not the expected one", header);
  if (!SEPARATOR.test(lines[header + 1] ?? "")) return refuse("no separator row of six cells", header + 1);

  const rows: PageRow[] = [];
  const seen = new Set<string>();
  let index = header + 2;
  for (; index < end && lines[index] !== ""; index += 1) {
    const line = lines[index] ?? "";
    const cells = line.slice(1, -1).split("|").map((cell) => cell.trim());
    if (!line.startsWith("|") || !line.endsWith("|") || cells.length !== 6) return refuse("a row is not six cells", index);
    const [first = "", ...priceCells] = cells;
    const name = readName(first);
    if (name === undefined) return refuse("a model cell is not a known model name", index);
    const prices = readPrices(priceCells);
    if (typeof prices === "string") return refuse(prices, index);
    if (name.skipped) continue;
    if (seen.has(name.model)) return refuse("a model is listed twice", index);
    seen.add(name.model);
    rows.push({ model: name.model, prices, retired: name.retired });
  }
  const second = lines.findIndex((line, at) => at >= index && at < end && isTableLine(line));
  if (second >= 0) return refuse("a second table in the section", second);
  if (rows.length === 0) return refuse("the table has no model row", header);
  return { rows };
}

/** Why the answer to the request for the page is not read; undefined when it is. */
export function answerRefusal(status: number, contentType: string | null): string | undefined {
  if (status !== 200) return `the page answered with status ${String(status)}, not 200`;
  const type = (contentType ?? "").split(";")[0]?.trim().toLowerCase();
  return type === "text/markdown" ? undefined : "the page's media type is not text/markdown";
}

export interface PriceChange {
  readonly model: string;
  readonly category: (typeof COLUMNS)[number];
  readonly from: number;
  readonly to: number;
}

export interface PageChanges {
  readonly added: readonly PageRow[];
  readonly changed: readonly PriceChange[];
  readonly absent: readonly string[];
  readonly retired: readonly string[];
}

/** True when `model` is above every model of its family in `ids`, or the family has none. */
function isNewer(model: string, ids: readonly string[]): boolean {
  const family = parseModelId(model)?.family;
  return ids.filter((id) => parseModelId(id)?.family === family).every((id) => compareModelVersions(model, id) > 0);
}

/** True when no model of the family of `model` in `ids` is above it. */
function isHighest(model: string, ids: readonly string[]): boolean {
  const family = parseModelId(model)?.family;
  return family !== undefined && ids.every((id) => parseModelId(id)?.family !== family || compareModelVersions(id, model) <= 0);
}

export function pageChanges(rows: readonly PageRow[], table: PriceTable): PageChanges {
  const ids = Object.keys(table.models);
  const sorted = [...rows].sort((a, b) => (a.model < b.model ? -1 : 1));
  const added = sorted.filter((row) => !row.retired && !(row.model in table.models) && isNewer(row.model, ids));
  const changed = sorted.flatMap((row) => {
    const prices = table.models[row.model];
    if (prices === undefined) return [];
    return COLUMNS.filter((category) => prices[category] !== row.prices[category]).map((category) => ({
      model: row.model,
      category,
      from: prices[category],
      to: row.prices[category],
    }));
  });
  const listed = new Set(rows.map((row) => row.model));
  const absent = ids.filter((id) => !listed.has(id)).sort();
  const retired = sorted.filter((row) => row.retired && row.model in table.models && isHighest(row.model, ids)).map((row) => row.model);
  return { added, changed, absent, retired };
}

export function differenceLines(changes: PageChanges): string[] {
  return [
    ...changes.added.map((row) => `NEW ${row.model}`),
    ...changes.changed.map((item) => `PRICE ${item.model}: ${item.category} ${String(item.from)} -> ${String(item.to)}`),
    ...changes.absent.map((model) => `ABSENT ${model}`),
    ...changes.retired.map((model) => `RETIRED ${model}`),
  ];
}

export function comparePage(rows: readonly PageRow[], table: PriceTable): string[] {
  return differenceLines(pageChanges(rows, table));
}

/** Gives each alias its own copy of the node, so that a change to one row never reaches another. */
function expandAliases(document: Document): void {
  visit(document, {
    Alias: (_, alias) => {
      const copy = alias.resolve(document)?.clone() as typeof alias | undefined;
      if (copy === undefined) return undefined;
      delete copy.anchor;
      const { comment, commentBefore, spaceBefore } = alias;
      return Object.assign(copy, { comment, commentBefore, spaceBefore });
    },
  });
}

/** The text of a table with the changed prices, the new rows and one more header comment; every other row and comment stays. */
export function updatedTable(text: string, changes: PageChanges, comment: string): string {
  const document = parseDocument(text.replace(/\r\n/g, "\n"));
  expandAliases(document);
  for (const item of changes.changed) document.setIn(["models", item.model, item.category], item.to);
  const models = document.get("models");
  if (isMap(models)) {
    for (const row of changes.added) models.add(document.createPair(row.model, document.createNode(row.prices, { flow: true })));
  }
  const lines = document.toString({ lineWidth: 0 }).split("\n");
  const first = lines.findIndex((line) => line !== "" && !line.startsWith("#"));
  // A control character in a file name must not end the comment.
  lines.splice(first, 0, `# ${comment.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ")}`);
  return lines.join("\n");
}
