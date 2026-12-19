import { describe, expect, it } from "vitest";
import { checkGateRecord } from "../../../src/gate/fingerprint.ts";
import type { Stage } from "../../../src/gate/required-items.ts";
import { gateStatus, runGate } from "../../../src/gate/run.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const ROOT = "/w";
const REQ = ".factory/requests/REQ-010";
const OTHER = ".factory/requests/REQ-011";
const BREAKDOWN = `${REQ}/breakdown.md`;
const PLAN = `${REQ}/architecture.md`;
const RULE = ".factory/rules/CODE-004.md";
const ADR = "docs/decisions/ADR-0007-order.md";
const AT = "2026-12-19T10:00:00.000Z";

const PROJECT = ["format: 1", "components:", "  kernel:", "    path: packages/kernel", ""].join("\n");

function requestText(id: string): string {
  return ["---", "format: 1", `id: ${id}`, "type: feature", "title: Demo", "wave: W0", "components: [kernel]", "---", "## Need", "Why.", "## Scope", "- Double.", "- Halve.", "## Stories", ""].join("\n");
}

const BREAKDOWN_TEXT = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Stories",
  "### S-1 — Double",
  "Component: kernel",
  "Depends on: none",
  "Needs: N-1",
  "",
  "### S-2 — Halve",
  "Component: kernel",
  "Depends on: S-1",
  "Needs: N-2",
  "",
].join("\n");

function planText(request: string): string {
  return [
    "---",
    "format: 1",
    `request: ${request}`,
    "---",
    "## Modules",
    "The kernel gains a math module.",
    "",
    "## Interfaces",
    "- `double` — (n: number) => number",
    "",
    "## Data changes",
    "None.",
    "",
    "## Stories",
    "### S-1 — Double",
    "Component: kernel",
    "Depends on: none",
    "Interfaces: double",
    "Predicted files:",
    "- packages/kernel/src/double.ts",
    "",
    "### S-2 — Halve",
    "Component: kernel",
    "Depends on: S-1",
    "Interfaces: double",
    "Predicted files:",
    "- packages/kernel/src/halve.ts",
    "",
    "## Decisions",
    "- D-1 — Compute with pure functions (cites: CODE-004)",
    "- D-2 — Keep the order of the stories (cites: ADR-0007)",
    "",
    "## Risks",
    "None.",
  ].join("\n");
}

function architectureChecklist(folder: string, target: string): string {
  const lines = ["format: 1", "stage: architecture", `target: ${target}`, "items:"];
  const anchors: readonly [string, string][] = [
    ["stories-mapped", "stories"],
    ["interfaces-defined", "interfaces"],
    ["files-predicted", "stories"],
    ["choices-cited", "decisions"],
  ];
  for (const [id, heading] of anchors) lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${folder}/architecture.md#${heading}`);
  return lines.join("\n");
}

function breakdownChecklist(): string {
  const lines = ["format: 1", "stage: breakdown", "target: REQ-010", "items:"];
  for (const id of ["needs-mapped", "graph-acyclic", "stories-sized", "mapping-faithful"]) lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${BREAKDOWN}#stories`);
  return lines.join("\n");
}

const FILES: Readonly<Record<string, string>> = {
  [`${ROOT}/.factory/project.yaml`]: PROJECT,
  [`${ROOT}/${RULE}`]: "---\nformat: 1\nid: CODE-004\nkind: mandatory\n---\nText.\n",
  [`${ROOT}/${ADR}`]: "# ADR-0007 — Order\n\nStatus: Accepted\n",
  [`${ROOT}/${REQ}/request.md`]: requestText("REQ-010"),
  [`${ROOT}/${BREAKDOWN}`]: BREAKDOWN_TEXT,
  [`${ROOT}/${PLAN}`]: planText("REQ-010"),
  [`${ROOT}/${REQ}/checklists/breakdown.yaml`]: breakdownChecklist(),
  [`${ROOT}/${REQ}/checklists/architecture.yaml`]: architectureChecklist(REQ, "REQ-010"),
  [`${ROOT}/${OTHER}/request.md`]: requestText("REQ-011"),
  [`${ROOT}/${OTHER}/architecture.md`]: planText("REQ-011"),
  [`${ROOT}/${OTHER}/checklists/architecture.yaml`]: architectureChecklist(OTHER, "REQ-011"),
};

/** The files with a line added to `breakdown.md`. */
const STALE: Readonly<Record<string, string>> = { ...FILES, [`${ROOT}/${BREAKDOWN}`]: `${BREAKDOWN_TEXT}\nMore.\n` };

async function record(files: Readonly<Record<string, string>>, stage: Stage, target: string, records: readonly GateRecord[] = []): Promise<GateRecord> {
  const outcome = await runGate({ root: ROOT, stage, target, fs: memoryFs(files), records, level: "L1", at: AT });
  if (outcome.kind !== "done") throw new Error(`no record: ${outcome.checklist}`);
  return outcome.record;
}

function located(result: GateRecord): string[] {
  return result.problems.map((problem) => `${problem.code} ${problem.path}`);
}

describe("REQ-031/S-6 the plan's gate needs the breakdown's gate and fingerprints the breakdown", () => {
  it("REQ-031/S-6/AC-2 no breakdown gate, a passing one and a stale one give BREAKDOWN_NOT_GATED, a pass and UPSTREAM_CHANGED; no breakdown.md needs none", async () => {
    const breakdown = await record(FILES, "breakdown", "REQ-010");
    expect(breakdown.result).toBe("pass");

    const ungated = await record(FILES, "architecture", "REQ-010");
    expect(located(ungated)).toContain(`BREAKDOWN_NOT_GATED ${BREAKDOWN}`);
    expect(ungated.problems.find((problem) => problem.code === "BREAKDOWN_NOT_GATED")?.message).toBe("breakdown.md of REQ-010 has no passing breakdown gate");
    expect(ungated.result).toBe("fail");

    const gated = await record(FILES, "architecture", "REQ-010", [breakdown]);
    expect(gated.problems).toEqual([]);
    expect(gated.result).toBe("pass");
    expect(Object.keys(gated.fingerprints)).toContain(BREAKDOWN);

    const stale = await record(STALE, "architecture", "REQ-010", [breakdown]);
    expect(located(stale)).toContain(`UPSTREAM_CHANGED ${BREAKDOWN}`);
    expect(stale.result).toBe("fail");

    const result = await record(FILES, "architecture", "REQ-011");
    expect(result.problems.map((problem) => problem.code)).not.toContain("BREAKDOWN_NOT_GATED");
    expect(result.problems).toEqual([]);
    expect(result.result).toBe("pass");
    expect(Object.keys(result.fingerprints).filter((path) => path.endsWith("breakdown.md"))).toEqual([]);
  });

  it("REQ-031/S-6/AC-2 a line added to breakdown.md stales the plan's passing gate", async () => {
    const breakdown = await record(FILES, "breakdown", "REQ-010");
    const architecture = await record(FILES, "architecture", "REQ-010", [breakdown]);
    expect(architecture.result).toBe("pass");
    expect((await gateStatus([breakdown, architecture], "REQ-010", ROOT, memoryFs(FILES))).architecture).toEqual(architecture);
    const edited = memoryFs(STALE);
    expect((await gateStatus([breakdown, architecture], "REQ-010", ROOT, edited)).architecture).toBeNull();
    expect((await checkGateRecord(architecture, ROOT, edited)).map((problem) => [problem.code, problem.path])).toEqual([["UPSTREAM_CHANGED", BREAKDOWN]]);
  });
});
