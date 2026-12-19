import { describe, expect, it } from "vitest";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import { gateStatus, runGate, type GateOutcome } from "../../../src/gate/run.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const ROOT = "/w";
const REQ = ".factory/requests/REQ-010";
const CHECKLIST = `${REQ}/checklists/specs.yaml`;
const RULE = ".factory/rules/CODE-002.md";
const AT = "2026-12-08T10:00:00.000Z";
const REQUEST_SPECS_ITEMS = ["need-described", "scope-covered", "stories-gated", "rules-listed"];

function story(id: string): string {
  return [
    "---",
    "format: 1",
    `id: ${id}`,
    "request: REQ-010",
    "title: A story",
    "component: kernel",
    "rules: [CODE-002]",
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

function checklist(): string {
  const lines = ["format: 1", "stage: specs", "target: REQ-010", "items:"];
  for (const id of REQUEST_SPECS_ITEMS) lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${REQ}/request.md#stories`);
  return lines.join("\n");
}

const FILES: Readonly<Record<string, string>> = {
  [`${ROOT}/.factory/project.yaml`]: "format: 1\ncomponents:\n  kernel: {}\n",
  [`${ROOT}/${RULE}`]: "---\nformat: 1\nid: CODE-002\nkind: default\n---\nText.\n",
  [`${ROOT}/${REQ}/request.md`]: [
    "---",
    "format: 1",
    "id: REQ-010",
    "type: feature",
    "title: Demo",
    "wave: W0",
    "components: [kernel]",
    "rules: [CODE-002]",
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
  [`${ROOT}/${CHECKLIST}`]: checklist(),
};

function storyRecord(id: string): GateRecord {
  const path = `${REQ}/stories/${id}.md`;
  const fingerprints = { [path]: fingerprintText(FILES[`${ROOT}/${path}`] ?? ""), [RULE]: fingerprintText(FILES[`${ROOT}/${RULE}`] ?? "") };
  return { at: "2026-12-07T10:00:00.000Z", level: "L1", stage: "specs", target: `REQ-010/${id}`, result: "pass", problems: [], fingerprints, overridden: false };
}

const RECORDS: readonly GateRecord[] = [storyRecord("S-1"), storyRecord("S-2")];

async function gate(target: string, records: readonly GateRecord[] = RECORDS, files: Readonly<Record<string, string>> = FILES): Promise<GateOutcome> {
  return runGate({ root: ROOT, stage: "specs", target, fs: memoryFs(files), records, level: "L1", at: AT });
}

describe("REQ-028/S-1 the specs gate run on a request target", () => {
  it("REQ-028/S-1/AC-5 the gate runs on a request target, its record goes stale with a story, a story target is unchanged", async () => {
    const outcome = await gate("REQ-010");
    expect(outcome.kind).toBe("done");
    if (outcome.kind !== "done") return;
    const { record } = outcome;
    expect([record.target, record.stage, record.result]).toEqual(["REQ-010", "specs", "pass"]);
    expect(record.problems).toEqual([]);
    expect(Object.keys(record.fingerprints).sort()).toEqual([`${REQ}/request.md`, `${REQ}/stories/S-1.md`, `${REQ}/stories/S-2.md`, RULE].sort());
    const records = [...RECORDS, record];
    expect(await gateStatus(records, "REQ-010", ROOT, memoryFs(FILES))).toEqual({ design: null, breakdown: null, architecture: null, specs: record, acceptance: null });
    const edited = memoryFs({ ...FILES, [`${ROOT}/${REQ}/stories/S-2.md`]: story("S-2") + "\nMore.\n" });
    const status = await gateStatus(records, "REQ-010", ROOT, edited);
    expect(status.specs).toBeNull();
    expect(Object.keys(status)).toEqual(["design", "breakdown", "architecture", "specs", "acceptance"]);
    expect(await gate("REQ-010/S-1")).toEqual({ kind: "missing-checklist", checklist: `${REQ}/checklists/specs-S-1.yaml` });
    expect(Object.keys(await gateStatus(RECORDS, "REQ-010/S-1", ROOT, memoryFs(FILES)))).toEqual(["specs", "build"]);
  });

  it("REQ-028/S-1/AC-5 a story with no passing specs gate fails the request's gate", async () => {
    const outcome = await gate("REQ-010", [storyRecord("S-1")]);
    expect(outcome.kind).toBe("done");
    if (outcome.kind !== "done") return;
    expect(outcome.record.result).toBe("fail");
    expect(outcome.record.problems.map((problem) => [problem.code, problem.path])).toEqual([["STORY_NOT_GATED", `${REQ}/stories/S-2.md`]]);
  });
});
