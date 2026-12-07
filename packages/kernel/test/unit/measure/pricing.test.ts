import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRunOutput, type Tokens } from "../../../src/measure/claude-code-output.ts";
import { loadPriceTables, parsePriceTable, pickTable, priceRun, type PriceTable } from "../../../src/measure/pricing.ts";
import { memoryFs } from "../../support/memory-fs.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const M_PRICES = { input: 3, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3, output: 15 };

function table(month: string, models: PriceTable["models"] = { m: M_PRICES }): PriceTable {
  return { month, models };
}

function tokens(partial: Partial<Tokens>): Tokens {
  return { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0, ...partial };
}

function yamlTable(models: string): string {
  return `format: 1\nmodels:\n${models}\n`;
}

const M_LINE = "  m: { input: 3, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3, output: 15 }";

describe("REQ-005/S-2 cost from the pricing table", () => {
  it("REQ-005/S-2/AC-1 computes the cost per category", () => {
    const run = { m: tokens({ input: 1_000_000, cache_read: 2_000_000, output: 100_000 }) };
    expect(priceRun(run, "2026-12-07T10:00:00.000Z", [table("2026-12")])).toEqual({ cost: 5.1, month: "2026-12", warnings: [] });
    const writes = { m: tokens({ cache_write_5m: 1_000_000, cache_write_1h: 1 }), n: tokens({ output: 3 }) };
    const both = table("2026-12", { m: M_PRICES, n: { ...M_PRICES, output: 1 } });
    expect(priceRun(writes, "2026-12-07", [both]).cost).toBe(3.750009);
    expect(priceRun({}, "2026-12-07", [both]).cost).toBe(0);
  });

  it("REQ-005/S-2/AC-1 reads a pricing table", () => {
    expect(parsePriceTable("2026-12", yamlTable(M_LINE))).toEqual({ table: table("2026-12"), problems: [] });
    const free = parsePriceTable("2026-12", yamlTable(M_LINE.replace("input: 3", "input: 0")).replace(/\n/g, "\r\n"));
    expect(free).toEqual({ table: table("2026-12", { m: { ...M_PRICES, input: 0 } }), problems: [] });
  });

  it("REQ-005/S-2/AC-2 picks the latest table not after the run's month", async () => {
    const tables = [table("2026-12"), table("2026-10"), table("2026-09")];
    expect(pickTable(tables, "2026-11-15T09:00:00.000Z")?.month).toBe("2026-10");
    expect(pickTable(tables, "2026-12-01T00:00:00.000Z")?.month).toBe("2026-12");
    expect(pickTable(tables, "2026-08-31T23:59:59.000Z")).toBeUndefined();
    const missing = priceRun({ m: tokens({ input: 1 }) }, "2026-08-31", tables);
    expect(missing).toEqual({
      cost: null,
      month: null,
      warnings: [{ code: "PRICE_TABLE_MISSING", message: "no pricing table for 2026-08 or earlier", line: 1 }],
    });
    const fs = memoryFs({
      "/w/.factory/pricing/README.md": "Prices.",
      "/w/.factory/pricing/2026-10.yaml": yamlTable(M_LINE),
      "/w/.factory/pricing/2026-12.yaml": yamlTable(M_LINE),
      "/w/.factory/pricing/2026-13.yaml": yamlTable(M_LINE),
      "/w/.factory/pricing/2026-11.yaml": "format: 1\nmodels: []\n",
    });
    const loaded = await loadPriceTables("/w", fs);
    expect(loaded.tables.map((item) => item.month).sort()).toEqual(["2026-10", "2026-12"]);
    expect(loaded.warnings).toEqual([
      { code: "PRICE_TABLE_INVALID", message: "`models` must be a mapping of model IDs to prices", line: 2, path: ".factory/pricing/2026-11.yaml" },
    ]);
    expect(pickTable(loaded.tables, "2026-11-15")?.month).toBe("2026-10");
    expect(pickTable([table("2026-09"), table("2026-10"), table("2026-11")], "2026-12-01")?.month).toBe("2026-11");
    const names = ["x2026-10.yaml", "2026-10.yaml.bak", "2026-00.yaml", "2026-1.yaml"];
    const ignored = await loadPriceTables("/w", memoryFs(Object.fromEntries(names.map((name) => [`/w/.factory/pricing/${name}`, yamlTable(M_LINE)]))));
    expect(ignored).toEqual({ tables: [], warnings: [] });
    const broken = await loadPriceTables("/w", memoryFs({ "/w/.factory/pricing/2026-12.yaml": "format: 1\nmodels:\n  m: [\n" }));
    expect(broken.warnings.map((item) => [item.code, item.line, item.path])).toEqual([["PRICE_TABLE_INVALID", 3, ".factory/pricing/2026-12.yaml"]]);
    expect(broken.warnings[0]?.message).toMatch(/^Flow sequence .*line 3, column 7:$/);
  });

  it("REQ-005/S-2/AC-2 an invalid table is a warning", () => {
    const cases: [string, string][] = [
      ["format: [\n", "1 YAML_INVALID"],
      ["- a\n", "1 PRICE_TABLE_INVALID a pricing table must be a mapping of keys to values"],
      ["format: 2\nmodels: {}\n", "1 PRICE_TABLE_INVALID `format` must be 1"],
      ["models: {}\n", "1 PRICE_TABLE_INVALID `format` must be 1"],
      [yamlTable("  m: { input: 3 }"), "3 PRICE_TABLE_INVALID model `m` needs input, cache_write_5m, cache_write_1h, cache_read and output, as numbers of 0 or more"],
      [yamlTable(M_LINE.replace("output: 15", "output: -1")), "3 PRICE_TABLE_INVALID model `m` needs input, cache_write_5m, cache_write_1h, cache_read and output, as numbers of 0 or more"],
      [yamlTable(M_LINE.replace("output: 15", "output: '15'")), "3 PRICE_TABLE_INVALID model `m` needs input, cache_write_5m, cache_write_1h, cache_read and output, as numbers of 0 or more"],
      [yamlTable(M_LINE.replace(" }", ", batch: 1 }")), "3 PRICE_TABLE_INVALID model `m` has unknown price `batch`"],
      [yamlTable("  m: [1]"), "3 PRICE_TABLE_INVALID model `m` needs input, cache_write_5m, cache_write_1h, cache_read and output, as numbers of 0 or more"],
      [yamlTable("  m: ~"), "3 PRICE_TABLE_INVALID model `m` needs input, cache_write_5m, cache_write_1h, cache_read and output, as numbers of 0 or more"],
      [yamlTable(M_LINE.replace("output: 15", "output: .inf")), "3 PRICE_TABLE_INVALID model `m` needs input, cache_write_5m, cache_write_1h, cache_read and output, as numbers of 0 or more"],
      ["# prices\nmodels: {}\nformat: 2\n", "3 PRICE_TABLE_INVALID `format` must be 1"],
      ["format: 1\n", "1 PRICE_TABLE_INVALID `models` must be a mapping of model IDs to prices"],
      [yamlTable("  m: 3"), "3 PRICE_TABLE_INVALID model `m` needs input, cache_write_5m, cache_write_1h, cache_read and output, as numbers of 0 or more"],
    ];
    for (const [text, expected] of cases) {
      const result = parsePriceTable("2026-12", text);
      expect(result.table, text).toBeUndefined();
      expect(result.problems.map((item) => `${String(item.line)} ${item.code}${item.code === "YAML_INVALID" ? "" : ` ${item.message}`}`), text).toEqual([expected]);
    }
  });

  it("REQ-005/S-2/AC-3 a model absent from the table gives no cost and one warning", () => {
    const run = { m: tokens({ input: 10 }), x: tokens({ output: 5 }) };
    expect(priceRun(run, "2026-12-07", [table("2026-12")])).toEqual({
      cost: null,
      month: "2026-12",
      warnings: [{ code: "PRICE_UNKNOWN", message: "model `x` is not in pricing table 2026-12", line: 1 }],
    });
  });

  it("REQ-005/S-2/AC-4 agrees with Claude Code on the captured runs", () => {
    const published = readFileSync(join(repoRoot, ".factory", "pricing", "2026-12.yaml"), "utf8");
    const parsed = parsePriceTable("2026-12", published);
    expect(parsed.problems).toEqual([]);
    const tables = parsed.table === undefined ? [] : [parsed.table];
    for (const name of ["success-2.1.307.jsonl", "two-models-2.1.307.jsonl"]) {
      const run = parseRunOutput(readFileSync(join(repoRoot, "packages", "kernel", "test", "fixtures", "claude-code", name), "utf8"));
      // Claude Code does not round; the computed cost is rounded to 6 decimals.
      const reported = Math.round((run.costReported ?? Number.NaN) * 1_000_000) / 1_000_000;
      expect(priceRun(run.models, "2026-12-07T08:51:38.355Z", tables).cost, name).toBe(reported);
    }
  });
});
