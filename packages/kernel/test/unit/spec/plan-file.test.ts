import { readdir, readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { parsePlan } from "../../../src/spec/plan.ts";

interface PlannedLot {
  readonly id: string;
  readonly requests: readonly string[];
}

const ROOT = new URL("../../../../../", import.meta.url);
const PLAN = new URL(".factory/plan.yaml", ROOT);
const REQUESTS = new URL(".factory/requests/", ROOT);
const SPEC_FORMAT = new URL("docs/bootstrap/02-spec-format.md", ROOT);
const ADR = new URL("docs/decisions/ADR-0056-waves-and-lots.md", ROOT);

async function plannedRequests(): Promise<string[]> {
  const ids: string[] = [];
  for (const name of (await readdir(REQUESTS)).sort()) {
    if (!/^REQ-\d{3,}$/.test(name)) continue;
    const text = await readFile(new URL(`${name}/request.md`, REQUESTS), "utf8");
    if (/^wave: W[012]\s*$/m.test(text)) ids.push(name);
  }
  return ids;
}

/** The section from `heading` to the next `## ` heading. */
function section(text: string, heading: string): string {
  const lines = text.split("\n");
  const start = lines.indexOf(heading);
  if (start < 0) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

describe("REQ-044/S-1 the repository's plan file", () => {
  it("REQ-044/S-1/AC-4 is valid and holds every W0 to W2 request in exactly one lot", async () => {
    const result = parsePlan(await readFile(PLAN, "utf8"));
    expect(result.problems).toEqual([]);
    const lots = result.plan?.lots ?? [];
    for (const id of await plannedRequests()) {
      const holders = lots.filter((lot: PlannedLot) => lot.requests.includes(id)).map((lot: PlannedLot) => lot.id);
      expect(holders, id).toHaveLength(1);
    }
  });

  it("REQ-044/S-1/AC-4 gives lot 2.19 REQ-044 and its duration limit", async () => {
    const result = parsePlan(await readFile(PLAN, "utf8"));
    const lot = result.plan?.lots.find((item: PlannedLot) => item.id === "2.19");
    expect(lot?.requests).toEqual(["REQ-044"]);
    expect(lot?.limit?.by).toBe("2026-12-22");
    expect(lot?.limit?.buildUsd).toBe(30);
  });
});

describe("REQ-044/S-1 the plan rule in the documents", () => {
  it("REQ-044/S-1/AC-5 states the plan rule in the format document and names the plan file in ADR-0056", async () => {
    const plan = section(await readFile(SPEC_FORMAT, "utf8"), "## Plan file");
    expect(plan).toContain("A specs pull request adds its request to `.factory/plan.yaml` and runs `fx plan render`.");
    expect(plan).toContain("Adding or removing a story file needs `fx plan render`.");
    const lines = (await readFile(ADR, "utf8")).split("\n");
    expect(lines.some((line) => line.startsWith("- Plan: `.factory/plan.yaml` "))).toBe(true);
    expect(lines).not.toContain("- Plan: `docs/bootstrap/03-waves.md`.");
  });
});
