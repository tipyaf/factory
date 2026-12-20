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
const SUPPORT = "packages/kernel/test/support/temp-root.ts";

function story(kind?: string): string {
  return [
    "---",
    "format: 1",
    "id: S-1",
    "request: REQ-010",
    "title: First",
    "component: kernel",
    ...(kind === undefined ? [] : [`kind: ${kind}`]),
    "rules: [TST-001]",
    "predicted_files:",
    "  - packages/kernel/src/math.ts",
    `  - ${SUPPORT}`,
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

function checklist(stage: string, items: readonly string[]): string {
  const lines = ["format: 1", `stage: ${stage}`, "target: REQ-010/S-1", "items:"];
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
  ].join("\n"),
  [`${ROOT}/${STORY}`]: story(),
  [`${ROOT}/docs/x.md`]: "# Guide\n",
  [`${ROOT}/${SPECS_CHECKLIST}`]: checklist("specs", SPECS_ITEMS),
  [`${ROOT}/${REQ}/checklists/build-S-1.yaml`]: checklist("build", BUILD_ITEMS),
};

async function record(stage: Stage, files: Readonly<Record<string, string>> = FILES, records: readonly GateRecord[] = []): Promise<GateRecord> {
  const outcome = await runGate({ root: ROOT, stage, target: "REQ-010/S-1", fs: memoryFs(files), records, level: "L1", at: AT });
  if (outcome.kind !== "done") throw new Error(`no record: ${outcome.checklist}`);
  return outcome.record;
}

describe("the specs gate's predicted test-folder check", () => {
  it("REQ-049/S-2/AC-3 the specs gate refuses a support file under the test folder, passes a kind tests story, the build gate does not check it", async () => {
    const specs = await record("specs");
    expect(specs.result).toBe("fail");
    expect(specs.problems).toHaveLength(1);
    const [problem] = specs.problems;
    expect(`${problem?.path ?? ""}:${String(problem?.line)} ${problem?.code ?? ""}`).toBe(`${STORY}:1 PREDICTED_FILE_IN_TEST_FOLDER`);
    expect(problem?.message).toContain(SUPPORT);

    const tests = await record("specs", { ...FILES, [`${ROOT}/${STORY}`]: story("tests") });
    expect(tests.problems).toEqual([]);
    expect(tests.result).toBe("pass");

    const passed: GateRecord = { ...specs, result: "pass", problems: [] };
    const build = await record("build", FILES, [passed]);
    expect(build.problems.map((item) => item.code)).not.toContain("PREDICTED_FILE_IN_TEST_FOLDER");
  });
});
