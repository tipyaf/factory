import { describe, expect, it } from "vitest";
import { checkGateRecord } from "../../../src/gate/fingerprint.ts";
import type { Stage } from "../../../src/gate/required-items.ts";
import { gateStatus, runGate, type GateOutcome } from "../../../src/gate/run.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const ROOT = "/w";
const REQ = ".factory/requests/REQ-010";
const REQUEST = `${REQ}/request.md`;
const PLAN = `${REQ}/architecture.md`;
const PROPOSAL = `${REQ}/adr/P-1.md`;
const CHECKLIST = `${REQ}/checklists/architecture.yaml`;
const RULE = ".factory/rules/CODE-004.md";
const ADR = "docs/decisions/ADR-0007-order.md";
const AT = "2026-12-15T10:00:00.000Z";

const PROJECT = ["format: 1", "components:", "  kernel:", "    path: packages/kernel", ""].join("\n");

function requestText(id: string, stories: readonly string[] | undefined): string {
  const lines = ["---", "format: 1", `id: ${id}`, "type: feature", "title: Demo", "wave: W0", "components: [kernel]", "---", "## Need", "Why.", "## Scope", "- What."];
  if (stories !== undefined) lines.push("## Stories", ...stories);
  return lines.join("\n");
}

const PLAN_LINES: readonly string[] = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Modules",
  "The kernel gains a parser.",
  "",
  "## Interfaces",
  "- `parsePlan` — (text: string) => Plan",
  "",
  "## Data changes",
  "None.",
  "",
  "## Stories",
  "### S-1 — Parse the plan",
  "Component: kernel",
  "Depends on: none",
  "Interfaces: parsePlan",
  "Predicted files:",
  "- packages/kernel/src/a.ts",
  "",
  "## Decisions",
  "- D-1 — Parse with one pure function (cites: CODE-004, P-1)",
  "- D-2 — Keep the order of the stories (cites: ADR-0007)",
  "",
  "## Risks",
  "None.",
];

const PROPOSAL_TEXT = [
  "---",
  "format: 1",
  "id: P-1",
  "title: One parser",
  "---",
  "## Context",
  "The plan needs a reader.",
  "",
  "## Decision",
  "One pure function reads it.",
  "",
  "## Consequences",
  "The checker and the reader share one parse.",
].join("\n");

const ANCHORS: Readonly<Record<string, string>> = {
  "stories-mapped": "stories",
  "interfaces-defined": "interfaces",
  "files-predicted": "stories",
  "choices-cited": "decisions",
};

function architectureChecklist(): string {
  const lines = ["format: 1", "stage: architecture", "target: REQ-010", "items:"];
  for (const [id, heading] of Object.entries(ANCHORS)) lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${PLAN}#${heading}`);
  return lines.join("\n");
}

const STORY_REQ = ".factory/requests/REQ-011";
const STORY = `${STORY_REQ}/stories/S-1.md`;
const SPECS_ITEMS = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];
const BUILD_ITEMS = ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "profile-rules-pass", "no-forbidden-pattern", "sources-classified", "review-closed"];

function storyText(request: string): string {
  return [
    "---",
    "format: 1",
    "id: S-1",
    `request: ${request}`,
    "title: First",
    "component: kernel",
    "rules: [CODE-004]",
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

function storyChecklist(stage: string, items: readonly string[]): string {
  const lines = ["format: 1", `stage: ${stage}`, "target: REQ-011/S-1", "items:"];
  for (const id of items) lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${STORY}#AC-1`);
  return lines.join("\n");
}

const FILES: Readonly<Record<string, string>> = {
  [`${ROOT}/.factory/project.yaml`]: PROJECT,
  [`${ROOT}/${RULE}`]: "---\nformat: 1\nid: CODE-004\nkind: mandatory\n---\nText.\n",
  [`${ROOT}/${ADR}`]: "# ADR-0007 — Order\n\nStatus: Accepted\n",
  [`${ROOT}/docs/decisions/ADR-0008-other.md`]: "# ADR-0008 — Other\n\nStatus: Accepted\n",
  [`${ROOT}/${REQUEST}`]: requestText("REQ-010", []),
  [`${ROOT}/${PLAN}`]: PLAN_LINES.join("\n"),
  [`${ROOT}/${PROPOSAL}`]: PROPOSAL_TEXT,
  [`${ROOT}/${CHECKLIST}`]: architectureChecklist(),
  [`${ROOT}/${STORY_REQ}/request.md`]: requestText("REQ-011", ["- S-1 — First"]),
  [`${ROOT}/${STORY}`]: storyText("REQ-011"),
  [`${ROOT}/${STORY_REQ}/checklists/specs-S-1.yaml`]: storyChecklist("specs", SPECS_ITEMS),
  [`${ROOT}/${STORY_REQ}/checklists/build-S-1.yaml`]: storyChecklist("build", BUILD_ITEMS),
};

function without(files: Readonly<Record<string, string>>, path: string): Record<string, string> {
  return Object.fromEntries(Object.entries(files).filter(([key]) => key !== `${ROOT}/${path}`));
}

async function gate(files: Readonly<Record<string, string>>, stage: Stage = "architecture", target = "REQ-010", records: readonly GateRecord[] = []): Promise<GateOutcome> {
  return runGate({ root: ROOT, stage, target, fs: memoryFs(files), records, level: "L1", at: AT });
}

async function record(files: Readonly<Record<string, string>>, stage: Stage = "architecture", target = "REQ-010", records: readonly GateRecord[] = []): Promise<GateRecord> {
  const outcome = await gate(files, stage, target, records);
  if (outcome.kind !== "done") throw new Error(`no record: ${outcome.checklist}`);
  return outcome.record;
}

function located(result: GateRecord): string[] {
  return result.problems.map((problem) => `${problem.code} ${problem.path}`);
}

describe("REQ-030/S-2 the architecture gate on a request target", () => {
  it("REQ-030/S-2/AC-3 the gate of a plan passes and fingerprints what it read, and needs its checklist", async () => {
    const result = await record(FILES);
    expect([result.stage, result.target, result.result]).toEqual(["architecture", "REQ-010", "pass"]);
    expect(result.problems).toEqual([]);
    expect(Object.keys(result.fingerprints).sort()).toEqual([REQUEST, PLAN, PROPOSAL, RULE, ADR].sort());
    expect(await gate(without(FILES, CHECKLIST))).toEqual({ kind: "missing-checklist", checklist: CHECKLIST });
  });

  it("REQ-030/S-2/AC-4 an uncited decision or a missing plan fails the gate with the file and the code", async () => {
    const uncited = PLAN_LINES.map((line) => (line.startsWith("- D-2") ? "- D-2 — Keep the order of the stories" : line)).join("\n");
    const failing = await record({ ...FILES, [`${ROOT}/${PLAN}`]: uncited });
    expect(failing.result).toBe("fail");
    expect(located(failing)).toContain(`DECISION_UNCITED ${PLAN}`);
    const missing = await record(without(FILES, PLAN));
    expect(missing.result).toBe("fail");
    const problem = missing.problems.find((entry) => entry.code === "ARCHITECTURE_MISSING");
    expect(problem?.path).toBe(PLAN);
    expect(problem?.message).toBe("architecture.md not found");
  });

  it("REQ-030/S-2/AC-4 a request with no Stories section passes until it has a story file", async () => {
    const noStories = { ...FILES, [`${ROOT}/${REQUEST}`]: requestText("REQ-010", undefined) };
    const waiting = await record(noStories);
    expect(waiting.result).toBe("pass");
    expect(waiting.problems).toEqual([]);
    const withStory = await record({ ...noStories, [`${ROOT}/${REQ}/stories/S-1.md`]: storyText("REQ-010") });
    expect(withStory.result).toBe("fail");
    expect(located(withStory)).toContain(`SECTION_MISSING ${REQUEST}`);
  });

  it("REQ-030/S-2/AC-5 a changed plan stales the gate, and architecture is no earlier stage of a story's gate", async () => {
    const architecture = await record(FILES);
    expect(await gateStatus([architecture], "REQ-010", ROOT, memoryFs(FILES))).toEqual({ design: null, breakdown: null, architecture, specs: null, acceptance: null });
    for (const path of [PLAN, PROPOSAL, ADR, RULE]) {
      const edited = memoryFs({ ...FILES, [`${ROOT}/${path}`]: `${FILES[`${ROOT}/${path}`] ?? ""}\nMore.\n` });
      expect((await gateStatus([architecture], "REQ-010", ROOT, edited)).architecture, path).toBeNull();
      expect((await checkGateRecord(architecture, ROOT, edited)).map((problem) => [problem.code, problem.path]), path).toEqual([["UPSTREAM_CHANGED", path]]);
    }
    const specs = await record(FILES, "specs", "REQ-011/S-1");
    expect(specs.problems).toEqual([]);
    expect(specs.result).toBe("pass");
    expect(Object.keys(await gateStatus([specs], "REQ-011/S-1", ROOT, memoryFs(FILES)))).toEqual(["specs", "build"]);
    const build = await record(FILES, "build", "REQ-011/S-1", [specs]);
    expect(build.problems.filter((problem) => problem.message.includes("architecture"))).toEqual([]);
    expect(build.problems).toEqual([]);
    expect(build.result).toBe("pass");
  });

  it("REQ-030/S-2/AC-5 an architecture gate on a story target asks for no earlier stage", async () => {
    const storyArchitecture = ["format: 1", "stage: architecture", "target: REQ-010/S-1", "items: []"].join("\n");
    const result = await record({ ...FILES, [`${ROOT}/${REQ}/checklists/architecture-S-1.yaml`]: storyArchitecture }, "architecture", "REQ-010/S-1");
    expect(result.problems.filter((problem) => problem.code === "STAGE_NOT_PASSED")).toEqual([]);
  });
});
