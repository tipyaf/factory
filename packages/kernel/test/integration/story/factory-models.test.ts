import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nodeFs } from "../../../src/cli/node-fs.ts";
import { loadAgentSettings } from "../../../src/loop/agent-settings.ts";
import { compareModelVersions, parseModelId } from "../../../src/measure/models.ts";
import { loadPriceTables, pickTable } from "../../../src/measure/pricing.ts";
import { readAgentSettings } from "../../../src/story/config.ts";
import { PROJECT_PATH } from "../../support/model-tables.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

/** The factory's own settings, as written in its `project.yaml`. */
const WRITTEN = {
  "test-author": { model: "opus@latest", effort: "medium", cacheTtl: "5m" },
  developer: { model: "sonnet@latest", effort: "medium", cacheTtl: "5m" },
  reviewer: { model: "opus@latest", effort: "high" },
  verifier: { model: "opus@latest", effort: "high", cacheTtl: "5m" },
  "spec-writer": { model: "sonnet@latest", effort: "medium" },
  architect: { model: "opus@latest", effort: "high" },
  planner: { model: "sonnet@latest", effort: "high" },
  designer: { model: "opus@latest", effort: "medium" },
};

/** The text of a file of this repository, with each run of white space as one space. */
async function flatText(...path: readonly string[]): Promise<string> {
  return (await readFile(join(repoRoot, ...path), "utf8")).replace(/\s+/g, " ");
}

describe("REQ-052/S-3 the factory's own models", () => {
  it("REQ-052/S-3/AC-1 the eight agents ask for the latest model of a family, with their effort and cache setting", async () => {
    const read = readAgentSettings(await readFile(join(repoRoot, PROJECT_PATH), "utf8"));
    expect(read.problems).toEqual([]);
    expect(read.settings).toEqual(WRITTEN);
  });

  it("REQ-052/S-3/AC-1 each setting resolves to a priced model of its family, 5.6 or above", async () => {
    const now = new Date().toISOString();
    const written = readAgentSettings(await readFile(join(repoRoot, PROJECT_PATH), "utf8")).settings;
    const loaded = await loadAgentSettings(repoRoot, now);
    if (!loaded.ok) throw new Error(`the settings did not load: ${JSON.stringify(loaded.problems)}`);
    const { tables } = await loadPriceTables(repoRoot, nodeFs);
    const priced = Object.keys(pickTable(tables, now)?.models ?? {});

    for (const [agent, { model: asked }] of Object.entries(WRITTEN)) {
      expect(written[agent]?.model, agent).toBe(asked);
      const family = asked.slice(0, asked.indexOf("@"));
      const resolved = loaded.settings[agent]?.model ?? "";
      expect(priced, agent).toContain(resolved);
      expect(parseModelId(resolved)?.family, agent).toBe(family);
      expect(compareModelVersions(resolved, `claude-${family}-5-6`), `${agent}: ${resolved}`).toBeGreaterThanOrEqual(0);
    }
  });

  it("REQ-052/S-3/AC-2 the reference gives the latest Opus and Sonnet as the factory's values", async () => {
    const text = await readFile(join(repoRoot, "docs", "kernel", "configuration.md"), "utf8");
    const row = text.split("\n").find((line) => line.startsWith("| `agents.<name>.model` |"));
    const value = row?.split("|")[2] ?? "";
    expect(value).toContain("`opus@latest`");
    expect(value).toContain("`sonnet@latest`");
    expect(value).not.toContain("claude-");
  });

  it("REQ-052/S-3/AC-2 the design section names families and no model version", async () => {
    const text = await flatText("docs", "design", "12-configuration.md");
    for (const family of ["opus", "sonnet", "haiku"]) expect(text).toContain(`anthropic/${family}@latest`);
    expect(text).not.toContain("anthropic/claude-");
  });

  it("REQ-052/S-3/AC-2 a dated amendment of ADR-0063 says the pricing table gives the version", async () => {
    const text = await readFile(join(repoRoot, "docs", "decisions", "ADR-0063-model-and-effort-per-agent.md"), "utf8");
    const amendment = text.split(/^## /m).find((part) => /^Amendment \d{4}-\d{2}-\d{2}/.test(part) && part.includes("@latest"));
    expect(amendment, "a dated amendment that names @latest").toBeDefined();
    expect(amendment?.replace(/\s+/g, " ")).toMatch(/pricing table/i);
    expect(amendment).toContain("requested_model");
  });

  it("REQ-052/S-3/AC-2 the pricing README says @latest chooses from the pricing table", async () => {
    const text = await flatText(".factory", "pricing", "README.md");
    expect(text).toContain("@latest");
    expect(text).toMatch(/pricing table/i);
  });
});
