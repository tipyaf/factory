import { join } from "node:path";
import { isMap, isScalar, LineCounter, parseDocument, type Node } from "yaml";
import { problem } from "../spec/common.ts";
import type { SpecFs } from "../spec/fs.ts";
import type { Problem } from "../spec/read.ts";
import type { Tokens } from "./claude-code-output.ts";

/** USD per million tokens, per category. */
export type Prices = Tokens;

export interface PriceTable {
  /** `yyyy-mm`, from the file name. */
  readonly month: string;
  readonly models: Readonly<Record<string, Prices>>;
}

export const PRICING_DIR = ".factory/pricing";

const CATEGORIES = ["input", "cache_write_5m", "cache_write_1h", "cache_read", "output"] as const;
const TABLE_FILE = /^(\d{4}-(?:0[1-9]|1[0-2]))\.yaml$/;
const NEEDS = `needs ${CATEGORIES.slice(0, -1).join(", ")} and output, as numbers of 0 or more`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The model's prices, or why they are not valid. */
function readPrices(model: string, value: unknown): Prices | string {
  if (!isRecord(value)) return `model \`${model}\` ${NEEDS}`;
  const unknown = Object.keys(value).find((key) => !(CATEGORIES as readonly string[]).includes(key));
  if (unknown !== undefined) return `model \`${model}\` has unknown price \`${unknown}\``;
  const valid = CATEGORIES.every((key) => {
    const price = value[key];
    return typeof price === "number" && Number.isFinite(price) && price >= 0;
  });
  return valid ? (value as unknown as Prices) : `model \`${model}\` ${NEEDS}`;
}

/** Reads the text of a pricing table (`.factory/pricing/<yyyy-mm>.yaml`). Pure. */
export function parsePriceTable(month: string, text: string): { table?: PriceTable; problems: Problem[] } {
  const lineCounter = new LineCounter();
  const document = parseDocument(text.replace(/\r\n/g, "\n").trimEnd(), { lineCounter });
  const lineOf = (node: Node | null | undefined): number =>
    node?.range === undefined || node.range === null ? 1 : lineCounter.linePos(node.range[0]).line;
  const error = document.errors[0];
  if (error !== undefined) {
    const message = error.message.split("\n")[0] ?? error.code;
    return { problems: [problem("YAML_INVALID", message, error.linePos?.[0].line ?? 1)] };
  }
  const root = document.contents;
  const invalid = (message: string, line: number): { problems: Problem[] } => ({ problems: [problem("PRICE_TABLE_INVALID", message, line)] });
  if (!isMap(root)) return invalid("a pricing table must be a mapping of keys to values", 1);
  const data = document.toJS() as Record<string, unknown>;
  const formatNode = root.items.find((pair) => isScalar(pair.key) && pair.key.value === "format");
  if (data["format"] !== 1) return invalid("`format` must be 1", lineOf(formatNode?.key));
  const modelsNode = root.items.find((pair) => isScalar(pair.key) && pair.key.value === "models");
  const modelsValue = modelsNode?.value;
  if (!isMap(modelsValue)) return invalid("`models` must be a mapping of model IDs to prices", lineOf(modelsNode?.key));
  const values = data["models"] as Record<string, unknown>;
  const models: Record<string, Prices> = {};
  for (const pair of modelsValue.items) {
    const model = String(isScalar(pair.key) ? pair.key.value : pair.key);
    const read = readPrices(model, values[model]);
    if (typeof read === "string") return invalid(read, lineOf(pair.key));
    models[model] = read;
  }
  return { table: { month, models }, problems: [] };
}

/** The latest table whose month is not after the month of `at` (an ISO date). */
export function pickTable(tables: readonly PriceTable[], at: string): PriceTable | undefined {
  const month = at.slice(0, 7);
  let picked: PriceTable | undefined;
  for (const table of tables) {
    if (table.month <= month && (picked === undefined || table.month > picked.month)) picked = table;
  }
  return picked;
}

export interface RunPrice {
  /** USD rounded to 6 decimals; null when no table applies or a model is not priced. */
  readonly cost: number | null;
  /** Month of the table used. */
  readonly month: string | null;
  readonly warnings: readonly Problem[];
}

/** Prices the tokens of a run, per model, with the table for the run's month. Never fails. */
export function priceRun(models: Readonly<Record<string, Tokens>>, at: string, tables: readonly PriceTable[]): RunPrice {
  const table = pickTable(tables, at);
  if (table === undefined) {
    const warning = problem("PRICE_TABLE_MISSING", `no pricing table for ${at.slice(0, 7)} or earlier`, 1);
    return { cost: null, month: null, warnings: [warning] };
  }
  const warnings: Problem[] = [];
  let micros = 0;
  for (const [model, tokens] of Object.entries(models)) {
    const prices = table.models[model];
    if (prices === undefined) {
      warnings.push(problem("PRICE_UNKNOWN", `model \`${model}\` is not in pricing table ${table.month}`, 1));
      continue;
    }
    for (const category of CATEGORIES) micros += tokens[category] * prices[category];
  }
  const cost = warnings.length > 0 ? null : Math.round(micros) / 1_000_000;
  return { cost, month: table.month, warnings };
}

/** Reads every `<yyyy-mm>.yaml` table under `.factory/pricing/`; invalid ones become warnings. */
export async function loadPriceTables(root: string, fs: SpecFs): Promise<{ tables: PriceTable[]; warnings: Problem[] }> {
  const tables: PriceTable[] = [];
  const warnings: Problem[] = [];
  for (const name of await fs.list(join(root, PRICING_DIR))) {
    const month = TABLE_FILE.exec(name)?.[1];
    if (month === undefined) continue;
    const text = (await fs.readText(join(root, PRICING_DIR, name))) ?? "";
    const parsed = parsePriceTable(month, text);
    if (parsed.table !== undefined) tables.push(parsed.table);
    const path = `${PRICING_DIR}/${name}`;
    warnings.push(...parsed.problems.map((item) => ({ ...item, code: item.code === "YAML_INVALID" ? "PRICE_TABLE_INVALID" : item.code, path })));
  }
  return { tables, warnings };
}
