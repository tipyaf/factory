import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import { gateStatus, runGate } from "../../../src/gate/run.ts";
import { EQUIVALENT_FILE, readEquivalents } from "../../../src/measure/mutation.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const ROOT = "/w";
const REQ = ".factory/requests/REQ-010";
const OTHER = ".factory/requests/REQ-011";
const REQUEST = `${REQ}/request.md`;
const PLAN = `${REQ}/architecture.md`;
const STORY = `${REQ}/stories/S-1.md`;
const RULE = ".factory/rules/CODE-004.md";
const AT = "2026-12-15T10:00:00.000Z";
const SPECS_ITEMS = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];
const REQUEST_SPECS_ITEMS = ["need-described", "scope-covered", "stories-gated", "rules-listed"];

const PROJECT = ["format: 1", "components:", "  kernel:", "    path: packages/kernel", ""].join("\n");
const RULE_TEXT = "---\nformat: 1\nid: CODE-004\nkind: mandatory\n---\nText.\n";

function requestText(id: string): string {
  return ["---", "format: 1", `id: ${id}`, "type: feature", "title: Demo", "wave: W0", "components: [kernel]", "---", "## Need", "Why.", "## Scope", "- What.", "## Stories", "- S-1 — Parse the plan"].join(
    "\n",
  );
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
  "### S-1 — Parse the plan",
  "Component: kernel",
  "Depends on: none",
  "Interfaces: parsePlan",
  "Predicted files:",
  "- packages/kernel/src/a.ts",
  "",
  "## Decisions",
  "- D-1 — Parse with one pure function (cites: CODE-004)",
  "",
  "## Risks",
  "None.",
].join("\n");

function storyText(request: string): string {
  return [
    "---",
    "format: 1",
    "id: S-1",
    `request: ${request}`,
    "title: Parse the plan",
    "component: kernel",
    "rules: [CODE-004]",
    "predicted_files:",
    "  - packages/kernel/src/a.ts",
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

function storyChecklist(request: string): string {
  const lines = ["format: 1", "stage: specs", `target: ${request}/S-1`, "items:"];
  for (const id of SPECS_ITEMS) lines.push(`  - id: ${id}`, "    state: covered", `    anchor: .factory/requests/${request}/stories/S-1.md#AC-1`);
  return lines.join("\n");
}

function requestChecklist(): string {
  const lines = ["format: 1", "stage: specs", "target: REQ-010", "items:"];
  for (const id of REQUEST_SPECS_ITEMS) lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${REQUEST}#stories`);
  return lines.join("\n");
}

const FILES: Readonly<Record<string, string>> = {
  [`${ROOT}/.factory/project.yaml`]: PROJECT,
  [`${ROOT}/${RULE}`]: RULE_TEXT,
  [`${ROOT}/${REQUEST}`]: requestText("REQ-010"),
  [`${ROOT}/${PLAN}`]: PLAN_TEXT,
  [`${ROOT}/${STORY}`]: storyText("REQ-010"),
  [`${ROOT}/${REQ}/checklists/specs-S-1.yaml`]: storyChecklist("REQ-010"),
  [`${ROOT}/${REQ}/checklists/specs.yaml`]: requestChecklist(),
  [`${ROOT}/${OTHER}/request.md`]: requestText("REQ-011"),
  [`${ROOT}/${OTHER}/stories/S-1.md`]: storyText("REQ-011"),
  [`${ROOT}/${OTHER}/checklists/specs-S-1.yaml`]: storyChecklist("REQ-011"),
};

/** The plan changed after its gate: a line added to `architecture.md`. */
const STALE: Readonly<Record<string, string>> = { ...FILES, [`${ROOT}/${PLAN}`]: `${PLAN_TEXT}\nMore.\n` };

function architectureRecord(result: "pass" | "fail" = "pass"): GateRecord {
  const fingerprints = {
    [REQUEST]: fingerprintText(FILES[`${ROOT}/${REQUEST}`] ?? ""),
    [PLAN]: fingerprintText(PLAN_TEXT),
    [RULE]: fingerprintText(RULE_TEXT),
  };
  return { at: "2026-12-14T10:00:00.000Z", level: "L1", stage: "architecture", target: "REQ-010", result, problems: [], fingerprints, overridden: false };
}

async function record(target: string, records: readonly GateRecord[], files: Readonly<Record<string, string>> = FILES): Promise<GateRecord> {
  const outcome = await runGate({ root: ROOT, stage: "specs", target, fs: memoryFs(files), records, level: "L1", at: AT });
  if (outcome.kind !== "done") throw new Error(`no record: ${outcome.checklist}`);
  return outcome.record;
}

const REPO = fileURLToPath(new URL("../../../../../", import.meta.url));
const RUN_FILE = "packages/kernel/src/gate/run.ts";
const RUN_GUARD = "!read.ok || projectText === undefined || componentId === undefined";
const STRYKER_TEXT = '"Stryker was here!"';
const STRYKER_LIST = '["Stryker was here"]';

/** The equivalent mutants recorded for gate/run.ts before this story, in the order of the file: mutator, replacement, expression the line holds. */
const RUN_EQUIVALENTS: readonly (readonly [string, string, string])[] = [
  ["LogicalOperator", "(!read.ok || projectText === undefined) && componentId === undefined", RUN_GUARD],
  ["LogicalOperator", "!read.ok && projectText === undefined", RUN_GUARD],
  ["ConditionalExpression", "false", RUN_GUARD],
  ["ConditionalExpression", "false", RUN_GUARD],
  ["ConditionalExpression", "false", RUN_GUARD],
  ["OptionalChaining", "summary.criteria", "summary?.criteria"],
  ["ArrayDeclaration", STRYKER_LIST, "?? []"],
  ["StringLiteral", STRYKER_TEXT, 'recorded(item, "")'],
  ["ArrayDeclaration", STRYKER_LIST, "const anchors: string[] = []"],
  ["StringLiteral", STRYKER_TEXT, 'storyPath))) ?? ""'],
  ["StringLiteral", "``", "fileName: `${story}.md`"],
  ["ArrayDeclaration", STRYKER_LIST, "summary?.dependsOn.map((cited) => cited.id) ?? []"],
  ["ArrayDeclaration", STRYKER_LIST, "summary?.rules.map((cited) => cited.id) ?? []"],
];

function located(result: GateRecord): string[] {
  return result.problems.map((problem) => `${problem.code} ${problem.path}`);
}

describe("REQ-030/S-7 a specs gate of a request with a plan needs the plan's gate and fingerprints the plan", () => {
  it("REQ-030/S-7/AC-2 with no passing architecture record the story's and the request's specs gates fail on the plan", async () => {
    const story = await record("REQ-010/S-1", []);
    expect(story.result).toBe("fail");
    expect(located(story)).toContain(`PLAN_NOT_GATED ${PLAN}`);
    const problem = story.problems.find((item) => item.code === "PLAN_NOT_GATED");
    expect(problem?.message).toBe("architecture.md of REQ-010 has no passing architecture gate");
    const storySpecs = await record("REQ-010/S-1", [architectureRecord()]);
    const request = await record("REQ-010", [storySpecs]);
    expect(request.result).toBe("fail");
    expect(located(request)).toContain(`PLAN_NOT_GATED ${PLAN}`);
    const failedLatest = await record("REQ-010/S-1", [architectureRecord("pass"), architectureRecord("fail")]);
    expect(located(failedLatest)).toContain(`PLAN_NOT_GATED ${PLAN}`);
  });

  it("REQ-030/S-7/AC-2 with a passing architecture record both gates pass and fingerprint the plan; a request with no plan is unchanged", async () => {
    const architecture = architectureRecord();
    const story = await record("REQ-010/S-1", [architecture]);
    expect(story.problems).toEqual([]);
    expect(story.result).toBe("pass");
    expect(Object.keys(story.fingerprints)).toContain(PLAN);
    const request = await record("REQ-010", [architecture, story]);
    expect(request.problems).toEqual([]);
    expect(request.result).toBe("pass");
    expect(Object.keys(request.fingerprints)).toContain(PLAN);
    const other = await record("REQ-011/S-1", []);
    expect(other.problems).toEqual([]);
    expect(other.result).toBe("pass");
    expect(Object.keys(other.fingerprints).filter((path) => path.endsWith("architecture.md"))).toEqual([]);
    const { entries } = readEquivalents(readFileSync(join(REPO, EQUIVALENT_FILE), "utf8"));
    const recorded = entries.filter((entry) => entry.file === RUN_FILE);
    expect(recorded.map((entry) => `${entry.mutator} ${entry.replacement}`)).toEqual(RUN_EQUIVALENTS.map(([mutator, replacement]) => `${mutator} ${replacement}`));
    const source = readFileSync(join(REPO, RUN_FILE), "utf8").split("\n").map((line) => line.trim());
    RUN_EQUIVALENTS.forEach(([mutator, replacement, expression], index) => {
      const text = recorded[index]?.text;
      expect(text, `${RUN_FILE} ${mutator} ${replacement}`).toContain(expression);
      expect(source, `${RUN_FILE} ${mutator} ${replacement}`).toContain(text);
    });
  });

  it("REQ-030/S-7/AC-2 a line added to the plan stales its gate, both specs gates and the story's specs status", async () => {
    const architecture = architectureRecord();
    const story = await record("REQ-010/S-1", [architecture]);
    expect(story.result).toBe("pass");
    const staleStory = await record("REQ-010/S-1", [architecture], STALE);
    expect(staleStory.result).toBe("fail");
    expect(located(staleStory)).toContain(`UPSTREAM_CHANGED ${PLAN}`);
    const staleRequest = await record("REQ-010", [architecture, story], STALE);
    expect(staleRequest.result).toBe("fail");
    expect(located(staleRequest)).toContain(`UPSTREAM_CHANGED ${PLAN}`);
    expect((await gateStatus([architecture, story], "REQ-010/S-1", ROOT, memoryFs(FILES))).specs).toEqual(story);
    expect((await gateStatus([architecture, story], "REQ-010/S-1", ROOT, memoryFs(STALE))).specs).toBeNull();
  });
});
