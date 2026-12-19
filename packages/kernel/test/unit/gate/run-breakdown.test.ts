import { describe, expect, it } from "vitest";
import { checkGateRecord } from "../../../src/gate/fingerprint.ts";
import type { Stage } from "../../../src/gate/required-items.ts";
import { gateStatus, runGate, type GateOutcome } from "../../../src/gate/run.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const ROOT = "/w";
const REQ = ".factory/requests/REQ-010";
const REQUEST = `${REQ}/request.md`;
const BREAKDOWN = `${REQ}/breakdown.md`;
const PLAN = `${REQ}/architecture.md`;
const STORY_ONE = `${REQ}/stories/S-1.md`;
const CHECKLIST = `${REQ}/checklists/breakdown.yaml`;
const RULE = ".factory/rules/CODE-004.md";
const AT = "2026-12-18T10:00:00.000Z";

const PROJECT = ["format: 1", "components:", "  kernel:", "    path: packages/kernel", ""].join("\n");
const SCOPE: readonly string[] = ["- Double.", "- Halve.", "- Square."];

function requestText(id: string, scope: readonly string[], stories: readonly string[] | undefined): string {
  const lines = ["---", "format: 1", `id: ${id}`, "type: feature", "title: Demo", "wave: W0", "components: [kernel]", "---", "## Need", "Why.", "## Scope", ...scope];
  if (stories !== undefined) lines.push("## Stories", ...stories);
  return lines.join("\n");
}

const BREAKDOWN_LINES: readonly string[] = [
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
  "### S-3 — Square",
  "Component: kernel",
  "Depends on: none",
  "Needs: N-3",
  "",
];

function breakdownChecklist(): string {
  const lines = ["format: 1", "stage: breakdown", "target: REQ-010", "items:"];
  for (const id of ["needs-mapped", "graph-acyclic", "stories-sized", "mapping-faithful"]) lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${BREAKDOWN}#stories`);
  return lines.join("\n");
}

const PLAN_TEXT = [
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
  "### S-1 — Story one",
  "Component: kernel",
  "Depends on: none",
  "Interfaces: parsePlan",
  "Predicted files:",
  "- packages/kernel/src/a.ts",
  "",
  "## Decisions",
  "- D-1 — Parse with one pure function",
  "",
  "## Risks",
  "None.",
].join("\n");

const STORY_REQ = ".factory/requests/REQ-011";
const STORY = `${STORY_REQ}/stories/S-1.md`;
const SPECS_ITEMS = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];
const BUILD_ITEMS = ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "profile-rules-pass", "no-forbidden-pattern", "sources-classified", "review-closed"];

function storyText(request: string, extra: readonly string[] = []): string {
  return [
    "---",
    "format: 1",
    "id: S-1",
    `request: ${request}`,
    "title: Story one",
    "component: kernel",
    "rules: [CODE-004]",
    ...extra,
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
  [`${ROOT}/${REQUEST}`]: requestText("REQ-010", SCOPE, []),
  [`${ROOT}/${BREAKDOWN}`]: BREAKDOWN_LINES.join("\n"),
  [`${ROOT}/${CHECKLIST}`]: breakdownChecklist(),
  [`${ROOT}/${STORY_REQ}/request.md`]: requestText("REQ-011", SCOPE, ["- S-1 — Story one"]),
  [`${ROOT}/${STORY}`]: storyText("REQ-011"),
  [`${ROOT}/${STORY_REQ}/checklists/specs-S-1.yaml`]: storyChecklist("specs", SPECS_ITEMS),
  [`${ROOT}/${STORY_REQ}/checklists/build-S-1.yaml`]: storyChecklist("build", BUILD_ITEMS),
};

function without(files: Readonly<Record<string, string>>, path: string): Record<string, string> {
  return Object.fromEntries(Object.entries(files).filter(([key]) => key !== `${ROOT}/${path}`));
}

async function gate(files: Readonly<Record<string, string>>, stage: Stage = "breakdown", target = "REQ-010", records: readonly GateRecord[] = []): Promise<GateOutcome> {
  return runGate({ root: ROOT, stage, target, fs: memoryFs(files), records, level: "L1", at: AT });
}

async function record(files: Readonly<Record<string, string>>, stage: Stage = "breakdown", target = "REQ-010", records: readonly GateRecord[] = []): Promise<GateRecord> {
  const outcome = await gate(files, stage, target, records);
  if (outcome.kind !== "done") throw new Error(`no record: ${outcome.checklist}`);
  return outcome.record;
}

function located(result: GateRecord): string[] {
  return result.problems.map((problem) => `${problem.code} ${problem.path}`);
}

describe("REQ-031/S-2 the breakdown gate on a request target", () => {
  it("REQ-031/S-2/AC-3 the gate of a breakdown passes and fingerprints what it read, and needs its checklist", async () => {
    const result = await record(FILES);
    expect([result.stage, result.target, result.result]).toEqual(["breakdown", "REQ-010", "pass"]);
    expect(result.problems).toEqual([]);
    expect(Object.keys(result.fingerprints).sort()).toEqual([REQUEST, BREAKDOWN].sort());
    expect(await gate(without(FILES, CHECKLIST))).toEqual({ kind: "missing-checklist", checklist: CHECKLIST });
  });

  it("REQ-031/S-2/AC-4 a defective or missing breakdown, or an uncovered need, fails the gate with the file and the code", async () => {
    const noNeeds = BREAKDOWN_LINES.filter((line) => line !== "Needs: N-2").join("\n");
    const failing = await record({ ...FILES, [`${ROOT}/${BREAKDOWN}`]: noNeeds });
    expect(failing.result).toBe("fail");
    expect(located(failing)).toContain(`BREAKDOWN_STORY_FIELD ${BREAKDOWN}`);
    const missing = await record(without(FILES, BREAKDOWN));
    expect(missing.result).toBe("fail");
    const problem = missing.problems.find((entry) => entry.code === "BREAKDOWN_MISSING");
    expect(problem?.path).toBe(BREAKDOWN);
    expect(problem?.message).toBe("breakdown.md not found");
    const uncovered = await record({ ...FILES, [`${ROOT}/${REQUEST}`]: requestText("REQ-010", [...SCOPE, "- Cube."], []) });
    expect(uncovered.result).toBe("fail");
    expect(located(uncovered)).toContain(`BREAKDOWN_NEED_UNCOVERED ${BREAKDOWN}`);
    const unmapped = await record({
      ...FILES,
      [`${ROOT}/${REQUEST}`]: requestText("REQ-010", SCOPE, undefined),
      [`${ROOT}/${BREAKDOWN}`]: "---\nformat: 1\nrequest: REQ-010\n---\nNo story is mapped yet.\n",
    });
    expect(unmapped.result).toBe("fail");
    expect(located(unmapped)).toContain(`SECTION_MISSING ${BREAKDOWN}`);
    expect(located(unmapped)).not.toContain(`SECTION_MISSING ${REQUEST}`);
  });

  it("REQ-031/S-2/AC-4 a request with no Stories section passes until it has a story file", async () => {
    const noStories = { ...FILES, [`${ROOT}/${REQUEST}`]: requestText("REQ-010", SCOPE, undefined) };
    const waiting = await record(noStories);
    expect(waiting.result).toBe("pass");
    expect(waiting.problems).toEqual([]);
    const withStory = await record({ ...noStories, [`${ROOT}/${STORY_ONE}`]: storyText("REQ-010") });
    expect(withStory.result).toBe("fail");
    expect(located(withStory)).toContain(`SECTION_MISSING ${REQUEST}`);
  });

  it("REQ-031/S-2/AC-4 a defective plan or story file is a later stage's, not the breakdown's", async () => {
    const later = {
      ...FILES,
      [`${ROOT}/${REQUEST}`]: requestText("REQ-010", SCOPE, ["- S-1 — Story one"]),
      [`${ROOT}/${PLAN}`]: PLAN_TEXT,
      [`${ROOT}/${STORY_ONE}`]: storyText("REQ-010", ["owner: me"]),
    };
    const result = await record(later);
    expect(result.problems.filter((problem) => problem.path === PLAN || problem.path === STORY_ONE)).toEqual([]);
    expect(result.problems).toEqual([]);
    expect(result.result).toBe("pass");
  });

  it("REQ-031/S-2/AC-5 a changed breakdown or request stales the gate, and breakdown is no earlier stage of a story's gate", async () => {
    const breakdown = await record(FILES);
    const status = await gateStatus([breakdown], "REQ-010", ROOT, memoryFs(FILES));
    expect(status).toEqual({ design: null, breakdown, architecture: null, specs: null, acceptance: null });
    expect(Object.keys(status)).toEqual(["design", "breakdown", "architecture", "specs", "acceptance"]);
    for (const path of [BREAKDOWN, REQUEST]) {
      const edited = memoryFs({ ...FILES, [`${ROOT}/${path}`]: `${FILES[`${ROOT}/${path}`] ?? ""}\nMore.\n` });
      expect((await gateStatus([breakdown], "REQ-010", ROOT, edited)).breakdown, path).toBeNull();
      expect((await checkGateRecord(breakdown, ROOT, edited)).map((problem) => [problem.code, problem.path]), path).toEqual([["UPSTREAM_CHANGED", path]]);
    }
    const specs = await record(FILES, "specs", "REQ-011/S-1");
    expect(specs.problems).toEqual([]);
    expect(specs.result).toBe("pass");
    expect(Object.keys(await gateStatus([specs], "REQ-011/S-1", ROOT, memoryFs(FILES)))).toEqual(["specs", "build"]);
    const build = await record(FILES, "build", "REQ-011/S-1", [specs]);
    expect(build.problems.filter((problem) => problem.message.includes("breakdown"))).toEqual([]);
    expect(build.problems).toEqual([]);
    expect(build.result).toBe("pass");
  });
});
