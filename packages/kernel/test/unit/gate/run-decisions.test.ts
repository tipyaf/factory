import { describe, expect, it } from "vitest";
import type { Stage } from "../../../src/gate/required-items.ts";
import { runGate } from "../../../src/gate/run.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const ROOT = "/w";
const REQ = ".factory/requests/REQ-010";
const STORY = `${REQ}/stories/S-1.md`;
const SPECS_CHECKLIST = `${REQ}/checklists/specs-S-1.yaml`;
const AT = "2026-12-07T10:00:00.000Z";
const DECISION = "packages/kernel/src/math.ts";

const FRONT_MATTER = [
  "---",
  "format: 1",
  "id: S-1",
  "request: REQ-010",
  "title: First",
  "component: kernel",
  "depends_on: [S-2]",
  "rules: [TST-001]",
  "predicted_files:",
  `  - ${DECISION}`,
  "---",
];

const BODY = ["## Behaviour", "Does it.", "## Acceptance criteria", "### AC-1 — Works", "Given a", "When b", "Then c", "Level: integration"];

const DECISION_STORY = [...FRONT_MATTER, ...BODY].join("\n");

const S2_STORY = [
  "---",
  "format: 1",
  "id: S-2",
  "request: REQ-010",
  "title: Second",
  "component: kernel",
  "rules: [TST-001]",
  "---",
  ...BODY.map((line) => (line.startsWith("Level:") ? "Level: unit" : line)),
].join("\n");

function checklist(stage: string, items: readonly string[], target = "REQ-010/S-1"): string {
  const lines = ["format: 1", `stage: ${stage}`, `target: ${target}`, "items:"];
  items.forEach((id, index) => {
    lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${index === 0 ? "docs/x.md#guide" : `${STORY}#AC-1`}`);
  });
  return lines.join("\n");
}

const SPECS_ITEMS = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];
const BUILD_ITEMS = ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "profile-rules-pass", "no-forbidden-pattern", "sources-classified", "review-closed"];

const PROJECT = ["format: 1", "components:", "  kernel:", "    path: packages/kernel", '    business_logic: ["src/**"]', ""].join("\n");

const FILES: Readonly<Record<string, string>> = {
  [`${ROOT}/.factory/project.yaml`]: PROJECT,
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
  [`${ROOT}/${STORY}`]: DECISION_STORY,
  [`${ROOT}/${REQ}/stories/S-2.md`]: S2_STORY,
  [`${ROOT}/docs/x.md`]: "# Guide\n",
  [`${ROOT}/${SPECS_CHECKLIST}`]: checklist("specs", SPECS_ITEMS),
  [`${ROOT}/${REQ}/checklists/build-S-1.yaml`]: checklist("build", BUILD_ITEMS),
};

const COVERED = [`${REQ}/request.md`, STORY, ".factory/rules/TST-001.md"];

async function record(stage: Stage, files: Readonly<Record<string, string>> = FILES, records: readonly GateRecord[] = []): Promise<GateRecord> {
  const outcome = await runGate({ root: ROOT, stage, target: "REQ-010/S-1", fs: memoryFs(files), records, level: "L1", at: AT });
  if (outcome.kind !== "done") throw new Error(`no record: ${outcome.checklist}`);
  return outcome.record;
}

function codes(result: GateRecord): string[] {
  return result.problems.map((problem) => problem.code);
}

function withStory(text: string): Readonly<Record<string, string>> {
  return { ...FILES, [`${ROOT}/${STORY}`]: text };
}

describe("REQ-018/S-2 the gate run's decision check and checklist handling", () => {
  it("REQ-018/S-2/AC-1 the specs gate refuses a decision file without a unit AC, the build gate does not check it", async () => {
    const specs = await record("specs");
    expect(specs.result).toBe("fail");
    expect(specs.problems).toHaveLength(1);
    const [problem] = specs.problems;
    expect(`${problem?.path ?? ""}:${String(problem?.line)} ${problem?.code ?? ""}`).toBe(`${STORY}:1 SPEC_DECISION_NO_UNIT`);
    expect(problem?.message).toContain(DECISION);
    for (const path of COVERED) expect(Object.keys(specs.fingerprints)).toContain(path);

    const passed: GateRecord = { ...specs, result: "pass", problems: [] };
    const build = await record("build", FILES, [passed]);
    expect(build.problems).toEqual([]);
  });

  it("REQ-018/S-2/AC-2 the decision check passes over a missing project or a component without path", async () => {
    const noProject = Object.fromEntries(Object.entries(FILES).filter(([path]) => !path.endsWith("project.yaml")));
    const otherOnly = {
      ...FILES,
      [`${ROOT}/.factory/project.yaml`]: ["format: 1", "components:", "  other:", "    path: packages/other", '    business_logic: ["src/**"]', ""].join("\n"),
    };
    for (const files of [noProject, otherOnly]) {
      expect(codes(await record("specs", files))).not.toContain("SPEC_DECISION_NO_UNIT");
    }
  });

  it("REQ-018/S-2/AC-2 the decision check passes over a story it cannot read or that has a unit AC", async () => {
    const stories = [
      DECISION_STORY.replace(`predicted_files:\n  - ${DECISION}\n`, ""),
      DECISION_STORY.replace("Level: integration", "Level: unit"),
      DECISION_STORY.replace("component: kernel\n", ""),
      BODY.join("\n"),
    ];
    for (const text of stories) {
      expect(codes(await record("specs", withStory(text))), text).not.toContain("SPEC_DECISION_NO_UNIT");
    }
  });

  it("REQ-018/S-2/AC-3 the checklist's stage and target are each checked", async () => {
    const unitStory = DECISION_STORY.replace("Level: integration", "Level: unit");
    const cases: readonly [string, string][] = [
      [checklist("build", SPECS_ITEMS), "the checklist is for build REQ-010/S-1, not specs REQ-010/S-1"],
      [checklist("specs", SPECS_ITEMS, "REQ-010/S-2"), "the checklist is for specs REQ-010/S-2, not specs REQ-010/S-1"],
    ];
    for (const [text, message] of cases) {
      const result = await record("specs", { ...withStory(unitStory), [`${ROOT}/${SPECS_CHECKLIST}`]: text });
      const mismatches = result.problems.filter((problem) => problem.code === "CHECKLIST_MISMATCH");
      expect(mismatches.map((problem) => `${problem.path}:${String(problem.line)} ${problem.message}`)).toEqual([`${SPECS_CHECKLIST}:1 ${message}`]);
    }
  });

  it("REQ-018/S-2/AC-4 a checklist that is not valid YAML still gives a failing record", async () => {
    const result = await record("specs", { ...FILES, [`${ROOT}/${SPECS_CHECKLIST}`]: "format: [" });
    expect(result.result).toBe("fail");
    const yaml = result.problems.filter((problem) => problem.code === "YAML_INVALID");
    expect(yaml.map((problem) => `${problem.path}:${String(problem.line)}`)).toEqual([`${SPECS_CHECKLIST}:1`]);
  });

  it("REQ-018/S-2/AC-4 items without anchor are checked for their state only", async () => {
    const lines = ["format: 1", "stage: specs", "target: REQ-010/S-1", "items:"];
    for (const id of SPECS_ITEMS) lines.push(`  - id: ${id}`, "    state: missing", "    reason: not written yet");
    const files = {
      ...withStory(DECISION_STORY.replace("Level: integration", "Level: unit")),
      [`${ROOT}/${SPECS_CHECKLIST}`]: lines.join("\n"),
    };
    const result = await record("specs", files);
    expect(result.result).toBe("fail");
    expect(result.problems.map((problem) => `${problem.path}:${String(problem.line)} ${problem.code}`)).toEqual(
      [5, 8, 11, 14].map((line) => `${SPECS_CHECKLIST}:${String(line)} ITEM_NOT_COVERED`),
    );
    for (const path of COVERED) expect(Object.keys(result.fingerprints)).toContain(path);
  });
});
