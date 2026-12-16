import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fx, PROJECT_FILES, REQ, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const PLAN = `${REQ}/architecture.md`;
const REQUEST = `${REQ}/request.md`;
const S3 = `${REQ}/stories/S-3.md`;

/** The plan of the two stories of `PROJECT_FILES`: S-1 predicts `math.ts`, S-2 depends on S-1 and predicts `square.ts`. */
const PLAN_TEXT = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Modules",
  "The kernel gains a math module.",
  "",
  "## Interfaces",
  "- `double` — (n: number) => number",
  "- `square` — (n: number) => number",
  "",
  "## Data changes",
  "None.",
  "",
  "## Stories",
  "### S-1 — Double and half",
  "Component: kernel",
  "Depends on: none",
  "Interfaces: double",
  "Predicted files:",
  "- packages/kernel/src/math.ts",
  "",
  "### S-2 — Square",
  "Component: kernel",
  "Depends on: S-1",
  "Interfaces: square",
  "Predicted files:",
  "- packages/kernel/src/square.ts",
  "",
  "## Decisions",
  "- D-1 — One pure function per operation (cites: TST-001)",
  "",
  "## Risks",
  "None.",
  "",
].join("\n");

const CHECKLIST_TEXT = [
  "format: 1",
  "stage: architecture",
  "target: REQ-010",
  "items:",
  ...[
    ["stories-mapped", "stories"],
    ["interfaces-defined", "interfaces"],
    ["files-predicted", "stories"],
    ["choices-cited", "decisions"],
  ].flatMap(([id, anchor]) => [`  - id: ${id ?? ""}`, "    state: covered", `    anchor: ${PLAN}#${anchor ?? ""}`]),
  "",
].join("\n");

/** A story the plan does not list, otherwise valid. */
const S3_TEXT = (PROJECT_FILES[`${REQ}/stories/S-2.md`] ?? "").replace("id: S-2", "id: S-3").replace("title: Square", "title: Cube").replace("square.ts", "cube.ts");

/** Writes the plan and its checklist, and gates the plan. */
async function gatedPlan(repo: StoryRepo): Promise<void> {
  await writeFile(join(repo.root, PLAN), PLAN_TEXT);
  await writeFile(join(repo.root, REQ, "checklists", "architecture.yaml"), CHECKLIST_TEXT);
  const gate = await fx(["gate", "architecture", "REQ-010"], repo.root);
  if (gate.code !== 0) throw new Error(`architecture gate failed: ${gate.stdout}${gate.stderr}`);
}

describe("REQ-030/S-7 fx spec check and fx gate apply the plan to written stories", () => {
  it("REQ-030/S-7/AC-5 matching stories pass, a changed plan stales the specs gate and an unplanned story fails the check", async () => {
    await withStoryRepo(async (repo) => {
      await gatedPlan(repo);
      const check = await fx(["spec", "check"], repo.root);
      expect(check.code, check.stdout + check.stderr).toBe(0);

      const gate = await fx(["gate", "specs", "REQ-010/S-1"], repo.root);
      expect(gate.code, gate.stdout + gate.stderr).toBe(0);
      expect(gate.stdout).toContain("gate specs REQ-010/S-1: pass");

      await appendFile(join(repo.root, PLAN), "A line added after the gate.\n");
      const status = await fx(["gate", "status", "REQ-010/S-1"], repo.root);
      expect(status.stdout).toMatch(/^specs: no valid gate/m);

      await writeFile(join(repo.root, S3), S3_TEXT);
      const request = await readFile(join(repo.root, REQUEST), "utf8");
      await writeFile(join(repo.root, REQUEST), `${request.trimEnd()}\n- S-3 — Cube\n`);
      const again = await fx(["spec", "check"], repo.root);
      expect(again.code, again.stdout + again.stderr).toBe(1);
      expect(again.stdout + again.stderr).toMatch(/^\.factory\/requests\/REQ-010\/stories\/S-3\.md:\d+ PLAN_STORY_UNPLANNED/m);
    });
  }, 120_000);
});
