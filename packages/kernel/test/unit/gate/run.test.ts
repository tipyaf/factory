import { describe, expect, it } from "vitest";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import type { Stage } from "../../../src/gate/required-items.ts";
import { gateStatus, latestRecord, runGate, type GateOutcome } from "../../../src/gate/run.ts";
import { readProjectLevel } from "../../../src/spec/project.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const ROOT = "/w";
const REQ = ".factory/requests/REQ-010";
const STORY = `${REQ}/stories/S-1.md`;
const AT = "2026-12-07T10:00:00.000Z";

const STORY_LINES = [
  "---",
  "format: 1",
  "id: S-1",
  "request: REQ-010",
  "title: First",
  "component: kernel",
  "depends_on: [S-2]",
  "rules: [TST-001]",
  "---",
  "## Behaviour",
  "Does it.",
  "## Acceptance criteria",
  "### AC-1 — Works",
  "Given a",
  "When b",
  "Then c",
  "Level: unit",
];

function story(id: string): string {
  return STORY_LINES.map((line) => line.replace("id: S-1", `id: ${id}`))
    .filter((line) => id === "S-1" || !line.startsWith("depends_on"))
    .join("\n");
}

function checklist(stage: string, items: readonly string[], target = "REQ-010/S-1", anchor = `${STORY}#AC-1`): string {
  const lines = ["format: 1", `stage: ${stage}`, `target: ${target}`, "items:"];
  items.forEach((id, index) => {
    lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${index === 0 ? "docs/x.md#guide" : anchor}`);
  });
  return lines.join("\n");
}

const SPECS_ITEMS = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];
const BUILD_ITEMS = ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "profile-rules-pass", "no-forbidden-pattern", "sources-classified", "review-closed"];

const FILES: Readonly<Record<string, string>> = {
  [`${ROOT}/.factory/project.yaml`]: "format: 1\ncomponents:\n  kernel: {}\n",
  [`${ROOT}/.factory/rules/TST-001.md`]: "---\nformat: 1\nid: TST-001\nkind: mandatory\n---\nText.\n",
  [`${ROOT}/${REQ}/request.md`]: [
    "---",
    "format: 1",
    "id: REQ-010",
    "type: feature",
    "title: Demo",
    "wave: W0",
    "components: [kernel]",
    "---",
    "## Need",
    "Why.",
    "## Scope",
    "- What.",
    "## Stories",
    "- S-1 — First",
    "- S-2 — Second",
  ].join("\n"),
  [`${ROOT}/${STORY}`]: story("S-1"),
  [`${ROOT}/${REQ}/stories/S-2.md`]: story("S-2"),
  [`${ROOT}/docs/x.md`]: "# Guide\n",
  [`${ROOT}/${REQ}/checklists/specs-S-1.yaml`]: checklist("specs", SPECS_ITEMS),
  [`${ROOT}/${REQ}/checklists/build-S-1.yaml`]: checklist("build", BUILD_ITEMS),
};

const UPSTREAM = [`${REQ}/request.md`, STORY, `${REQ}/stories/S-2.md`, ".factory/rules/TST-001.md", "docs/x.md"];

async function gate(stage: Stage, files: Readonly<Record<string, string>> = FILES, records: readonly GateRecord[] = []): Promise<GateOutcome> {
  return runGate({ root: ROOT, stage, target: "REQ-010/S-1", fs: memoryFs(files), records, level: "L1", at: AT });
}

async function record(stage: Stage, files?: Readonly<Record<string, string>>, records?: readonly GateRecord[]): Promise<GateRecord> {
  const outcome = await gate(stage, files, records);
  if (outcome.kind !== "done") throw new Error(`no record: ${outcome.checklist}`);
  return outcome.record;
}

function brief(result: GateRecord): string[] {
  return result.problems.map((problem) => `${problem.path}:${String(problem.line)} ${problem.code} ${problem.message}`);
}

describe("REQ-003/S-4 the gate run, in memory", () => {
  it("REQ-003/S-4/AC-1 a passing gate has the full record", async () => {
    const result = await record("specs");
    const fingerprints = Object.fromEntries(UPSTREAM.map((path) => [path, fingerprintText(FILES[`${ROOT}/${path}`] ?? "")]));
    expect(result).toEqual({ at: AT, level: "L1", stage: "specs", target: "REQ-010/S-1", result: "pass", problems: [], fingerprints, overridden: false });
    expect(Object.keys(result.fingerprints)).toEqual(UPSTREAM);
    expect(readProjectLevel("project:\n  autonomy_level: L2\n")).toBe("L2");
    for (const text of ["project:\n  autonomy_level: L5\n", "project: {}\n", "format: [\n", "project:\n  autonomy_level: 2\n"]) {
      expect(readProjectLevel(text), text).toBeUndefined();
    }
  });

  it("REQ-003/S-4/AC-2 every kind of problem fails the gate, with its path and line", async () => {
    const files = {
      ...FILES,
      [`${ROOT}/${STORY}`]: story("S-1").replace("\nLevel: unit", ""),
      [`${ROOT}/${REQ}/checklists/specs-S-1.yaml`]: checklist("build", SPECS_ITEMS, "REQ-010/S-2", `${STORY}#AC-7`).replace(
        "    anchor: docs/x.md#guide",
        "    anchor: docs/missing.md",
      ),
    };
    const result = await record("specs", files);
    expect(result.result).toBe("fail");
    expect(brief(result)).toEqual([
      `${STORY}:13 AC_STRUCTURE missing \`Level:\` line`,
      `${REQ}/checklists/specs-S-1.yaml:5 CHECKLIST_ITEM_UNKNOWN item \`behaviour-described\` is not required by stage build`,
      `${REQ}/checklists/specs-S-1.yaml:8 CHECKLIST_ITEM_UNKNOWN item \`ac-verifiable\` is not required by stage build`,
      `${REQ}/checklists/specs-S-1.yaml:11 CHECKLIST_ITEM_UNKNOWN item \`rules-listed\` is not required by stage build`,
      `${REQ}/checklists/specs-S-1.yaml:14 CHECKLIST_ITEM_UNKNOWN item \`files-predicted\` is not required by stage build`,
      ...BUILD_ITEMS.map((id) => `${REQ}/checklists/specs-S-1.yaml:4 CHECKLIST_ITEM_MISSING required item \`${id}\` is missing`),
      `${REQ}/checklists/specs-S-1.yaml:1 CHECKLIST_MISMATCH the checklist is for build REQ-010/S-2, not specs REQ-010/S-1`,
      `${REQ}/checklists/specs-S-1.yaml:5 ANCHOR_FILE_MISSING file not found: docs/missing.md`,
      `${REQ}/checklists/specs-S-1.yaml:8 ANCHOR_TARGET_MISSING \`AC-7\` not found in ${STORY}`,
      `${REQ}/checklists/specs-S-1.yaml:11 ANCHOR_TARGET_MISSING \`AC-7\` not found in ${STORY}`,
      `${REQ}/checklists/specs-S-1.yaml:14 ANCHOR_TARGET_MISSING \`AC-7\` not found in ${STORY}`,
    ]);
    expect(Object.keys(result.fingerprints)).toEqual([`${REQ}/request.md`, STORY, `${REQ}/stories/S-2.md`, ".factory/rules/TST-001.md"]);
  });

  it("REQ-003/S-4/AC-4 a missing checklist gives no record", async () => {
    const files = Object.fromEntries(Object.entries(FILES).filter(([path]) => !path.endsWith("specs-S-1.yaml")));
    expect(await gate("specs", files)).toEqual({ kind: "missing-checklist", checklist: `${REQ}/checklists/specs-S-1.yaml` });
  });

  it("REQ-003/S-4/AC-5 status keeps only the latest passing and unchanged record per stage", async () => {
    const specs = await record("specs");
    const fs = memoryFs(FILES);
    const other = { ...specs, target: "REQ-010/S-2" };
    expect(await gateStatus([specs, other], "REQ-010/S-1", ROOT, fs)).toEqual({ specs, build: null });
    expect(await gateStatus([specs, { ...specs, result: "fail" }], "REQ-010/S-1", ROOT, fs)).toEqual({ specs: null, build: null });
    expect(await gateStatus([], "REQ-010/S-1", ROOT, fs)).toEqual({ specs: null, build: null });
  });

  it("REQ-003/S-4/AC-5 status drops a record whose upstream changed", async () => {
    const specs = await record("specs");
    const edited = memoryFs({ ...FILES, [`${ROOT}/docs/x.md`]: "# Guide\n\nMore.\n" });
    expect(await gateStatus([specs], "REQ-010/S-1", ROOT, edited)).toEqual({ specs: null, build: null });
  });

  it("REQ-003/S-4/AC-6 the earlier stage is checked on its latest record", async () => {
    const specs = await record("specs");
    expect((await record("build", FILES, [specs])).result).toBe("pass");
    const notPassed = `${STORY}:1 STAGE_NOT_PASSED stage specs has no passing gate for REQ-010/S-1`;
    expect(brief(await record("build"))).toEqual([notPassed]);
    expect(brief(await record("build", FILES, [specs, { ...specs, result: "fail" }]))).toEqual([notPassed]);
    expect(brief(await record("build", FILES, [{ ...specs, target: "REQ-010/S-2" }]))).toEqual([notPassed]);
    const edited = { ...FILES, [`${ROOT}/docs/x.md`]: "# Guide\n\nMore.\n" };
    expect(brief(await record("build", edited, [specs]))).toEqual(["docs/x.md:1 UPSTREAM_CHANGED docs/x.md changed after the gate"]);
    expect(latestRecord([specs, { ...specs, at: "later" }], "specs", "REQ-010/S-1")?.at).toBe("later");
  });
});
