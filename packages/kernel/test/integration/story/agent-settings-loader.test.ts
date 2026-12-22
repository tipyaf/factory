import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadAgentSettings } from "../../../src/loop/agent-settings.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { priceTable, PROJECT_PATH, projectWith, writeAll } from "../../support/model-tables.ts";

const LATEST = { verifier: "model: opus@latest, effort: high", developer: "model: claude-sonnet-5-5" };
const INVALID_TABLE = "format: 2\nmodels: {}\n";
const DECEMBER = "2026-12-01T00:00:00.000Z";

async function withProject<T>(files: Readonly<Record<string, string>>, fn: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "fx-agent-settings-"));
  try {
    await writeAll(root, files);
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** The code and path of each problem of a load that must fail. */
async function refusals(root: string, at: string): Promise<(string | undefined)[][]> {
  const loaded = await loadAgentSettings(root, at);
  if (loaded.ok) throw new Error(`the settings loaded: ${JSON.stringify(loaded.settings)}`);
  const problems: readonly Problem[] = loaded.problems;
  return problems.map((item) => [item.code, item.path]);
}

describe("REQ-052/S-1 the loader of the agent settings", () => {
  it("REQ-052/S-1/AC-3 takes the table of the date and refuses an invalid table that applies", async () => {
    const files = {
      [PROJECT_PATH]: projectWith(LATEST),
      ".factory/pricing/2026-11.yaml": priceTable("claude-opus-5-5"),
      ".factory/pricing/2026-12.yaml": priceTable("claude-opus-5-5", "claude-opus-5-6"),
      ".factory/pricing/2027-01.yaml": INVALID_TABLE,
    };
    await withProject(files, async (root) => {
      const developer = { model: "claude-sonnet-5-5" };
      expect(await loadAgentSettings(root, "2026-11-30T23:59:59.999Z")).toEqual({
        ok: true,
        settings: { verifier: { model: "claude-opus-5-5", effort: "high" }, developer },
      });
      expect(await loadAgentSettings(root, DECEMBER)).toEqual({
        ok: true,
        settings: { verifier: { model: "claude-opus-5-6", effort: "high" }, developer },
      });
      expect(await refusals(root, "2027-01-02T00:00:00.000Z")).toEqual([["PRICE_TABLE_INVALID", ".factory/pricing/2027-01.yaml"]]);
    });
  });

  it("REQ-052/S-1/AC-3 an invalid table older than the table of the date is refused too", async () => {
    const files = {
      [PROJECT_PATH]: projectWith(LATEST),
      ".factory/pricing/2026-11.yaml": INVALID_TABLE,
      ".factory/pricing/2026-12.yaml": priceTable("claude-opus-5-6"),
    };
    await withProject(files, async (root) => {
      expect(await refusals(root, DECEMBER)).toContainEqual(["PRICE_TABLE_INVALID", ".factory/pricing/2026-11.yaml"]);
    });
  });

  it("REQ-052/S-1/AC-3 exact IDs need no pricing table", async () => {
    const exact = { [PROJECT_PATH]: projectWith({ verifier: "model: claude-opus-5-5, effort: high" }) };
    const expected = { ok: true, settings: { verifier: { model: "claude-opus-5-5", effort: "high" } } };
    await withProject(exact, async (root) => {
      expect(await loadAgentSettings(root, DECEMBER)).toEqual(expected);
      await writeAll(root, { ".factory/pricing/2026-12.yaml": INVALID_TABLE });
      expect(await loadAgentSettings(root, DECEMBER)).toEqual(expected);
    });
  });

  it("REQ-052/S-1/AC-3 an invalid effort is refused, with every other problem", async () => {
    await withProject({ [PROJECT_PATH]: projectWith({ verifier: "model: claude-opus-5-5, effort: extreme" }) }, async (root) => {
      expect((await refusals(root, DECEMBER)).map(([code]) => code)).toEqual(["AGENT_EFFORT_INVALID"]);
      await writeAll(root, { [PROJECT_PATH]: projectWith({ verifier: "model: claude-opus-5-5, effort: extreme", developer: "model: opus@5" }) });
      expect((await refusals(root, DECEMBER)).map(([code]) => code).sort()).toEqual(["AGENT_EFFORT_INVALID", "AGENT_MODEL_INVALID"]);
    });
  });
});
