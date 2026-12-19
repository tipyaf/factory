import { describe, expect, it } from "vitest";
import { checkGateRecord, fingerprintText } from "../../../src/gate/fingerprint.ts";
import { stagesOf, targetKind } from "../../../src/gate/required-items.ts";
import { gateStatus, runGate, type GateOutcome } from "../../../src/gate/run.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const ROOT = "/w";
const REQ = ".factory/requests/REQ-010";
const CHECKLIST = `${REQ}/checklists/acceptance.yaml`;
const AT = "2026-12-07T10:00:00.000Z";
const ACCEPTANCE_ITEMS = ["stories-landed", "tests-green", "profile-checks-pass", "coverage-complete"];

function story(id: string): string {
  return [
    "---",
    "format: 1",
    `id: ${id}`,
    "request: REQ-010",
    "title: A story",
    "component: kernel",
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
  ].join("\n");
}

function checklist(target = "REQ-010", missing?: [string, string]): string {
  const lines = ["format: 1", "stage: acceptance", `target: ${target}`, "items:"];
  for (const id of ACCEPTANCE_ITEMS) {
    if (missing?.[0] === id) lines.push(`  - id: ${id}`, "    state: missing", `    reason: ${missing[1]}`);
    else lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${REQ}/request.md#stories`);
  }
  return lines.join("\n");
}

const PROJECT: Readonly<Record<string, string>> = {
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
  [`${ROOT}/${REQ}/stories/S-1.md`]: story("S-1"),
  [`${ROOT}/${REQ}/stories/S-2.md`]: story("S-2"),
  [`${ROOT}/${REQ}/stories/README.md`]: "Notes.\n",
};

const FILES: Readonly<Record<string, string>> = { ...PROJECT, [`${ROOT}/${CHECKLIST}`]: checklist() };

const UPSTREAM = [`${REQ}/request.md`, `${REQ}/stories/S-1.md`, `${REQ}/stories/S-2.md`];

async function gate(files: Readonly<Record<string, string>>, records: readonly GateRecord[] = []): Promise<GateOutcome> {
  return runGate({ root: ROOT, stage: "acceptance", target: "REQ-010", fs: memoryFs(files), records, level: "L1", at: AT });
}

async function record(files: Readonly<Record<string, string>>): Promise<GateRecord> {
  const outcome = await gate(files);
  if (outcome.kind !== "done") throw new Error(`no record: ${outcome.checklist}`);
  return outcome.record;
}

describe("REQ-027/S-1 the gate run on a request target", () => {
  it("REQ-027/S-1/AC-4 the gate runs on a request target", async () => {
    const outcome = await gate(FILES);
    expect(outcome.kind).toBe("done");
    if (outcome.kind !== "done") return;
    const fingerprints = Object.fromEntries(UPSTREAM.map((path) => [path, fingerprintText(FILES[`${ROOT}/${path}`] ?? "")]));
    expect(outcome.record).toEqual({ at: AT, level: "L1", stage: "acceptance", target: "REQ-010", result: "pass", problems: [], fingerprints, overridden: false });
    expect(Object.keys(outcome.record.fingerprints).sort()).toEqual([...UPSTREAM].sort());
  });

  it("REQ-027/S-1/AC-4 the spec checks run on a request target", async () => {
    const files = Object.fromEntries(Object.entries(FILES).filter(([path]) => path !== `${ROOT}/${REQ}/request.md`));
    const anchored = checklist().replaceAll(`${REQ}/request.md#stories`, `${REQ}/stories/README.md`);
    const broken = await record({ ...files, [`${ROOT}/${CHECKLIST}`]: anchored, [`${ROOT}/${REQ}/stories/S-1.md`]: "not a story" });
    expect(broken.result).toBe("fail");
    expect(broken.problems.map((problem) => problem.code)).toContain("FILE_MISSING");
  });

  it("REQ-027/S-1/AC-5 a missing checklist gives no record", async () => {
    expect(await gate(PROJECT)).toEqual({ kind: "missing-checklist", checklist: CHECKLIST });
  });

  it("REQ-027/S-1/AC-5 a failing item and another request's checklist fail the gate", async () => {
    const failing = await record({ ...PROJECT, [`${ROOT}/${CHECKLIST}`]: checklist("REQ-010", ["tests-green", "unit tests fails"]) });
    expect(failing.result).toBe("fail");
    expect(failing.problems.map((problem) => problem.code)).toEqual(["ITEM_NOT_COVERED"]);
    const other = await record({ ...PROJECT, [`${ROOT}/${CHECKLIST}`]: checklist("REQ-011") });
    expect(other.result).toBe("fail");
    expect(other.problems.map((problem) => problem.code)).toEqual(["CHECKLIST_MISMATCH"]);
  });

  it("REQ-027/S-1/AC-6 a changed spec invalidates the record", async () => {
    const acceptance = await record(FILES);
    expect(await gateStatus([acceptance], "REQ-010", ROOT, memoryFs(FILES))).toEqual({ design: null, breakdown: null, architecture: null, specs: null, acceptance });
    const edited = memoryFs({ ...FILES, [`${ROOT}/${REQ}/stories/S-2.md`]: story("S-2") + "\nMore.\n" });
    expect(await gateStatus([acceptance], "REQ-010", ROOT, edited)).toEqual({ design: null, breakdown: null, architecture: null, specs: null, acceptance: null });
    expect((await checkGateRecord(acceptance, ROOT, edited)).map((problem) => [problem.code, problem.path])).toEqual([
      ["UPSTREAM_CHANGED", `${REQ}/stories/S-2.md`],
    ]);
  });

  it("REQ-027/S-1/AC-6 the status lists the stages of the target", async () => {
    const acceptance = await record(FILES);
    const fs = memoryFs(FILES);
    expect(Object.keys(await gateStatus([acceptance], "REQ-010", ROOT, fs))).toEqual(["design", "breakdown", "architecture", "specs", "acceptance"]);
    expect(await gateStatus([acceptance], "REQ-010/S-1", ROOT, fs)).toEqual({ specs: null, build: null });
    expect(stagesOf("REQ-010")).toEqual(["design", "breakdown", "architecture", "specs", "acceptance"]);
    expect(stagesOf("REQ-010/S-1")).toEqual(["specs", "build"]);
    expect([targetKind("REQ-010"), targetKind("REQ-010/S-1"), targetKind("REQ-10")]).toEqual(["request", "story", undefined]);
  });
});
