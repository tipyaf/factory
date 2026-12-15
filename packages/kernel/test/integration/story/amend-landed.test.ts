import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fakeClaude, fx, git, jsonLines, PROJECT_FILES, REQ, STEPS, STORY, TARGET, withStoryRepo, type FakeRun } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const RUNS = ".factory/state/runs.jsonl";
const AMENDMENTS = ".factory/state/amendments.jsonl";
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs]\n`;
const STORY_2 = `${REQ}/stories/S-2.md`;
const STORY_3 = `${REQ}/stories/S-3.md`;
const NOTE = "The math lives in math.ts.";

const S1_WITH_NOTES = `${PROJECT_FILES[STORY] ?? ""}## Notes\n${NOTE}\n`;
const S2 = PROJECT_FILES[STORY_2] ?? "";
const S3 = S2.replace("id: S-2", "id: S-3").replace("title: Square", "title: Cube").replace("Square.", "Cube.").replace("square.ts", "cube.ts");
const CHECKLIST_3 = (PROJECT_FILES[`${REQ}/checklists/specs-S-2.yaml`] ?? "").replaceAll("S-2", "S-3");
const REQUEST = (PROJECT_FILES[`${REQ}/request.md`] ?? "").replace("- S-2 — Square", "- S-2 — Square\n- S-3 — Cube");

const PASS: FakeRun = {
  write: {
    ".fx/verdict.yaml": ["format: 1", "items:", "  - id: behaviour-described", "    verdict: pass", "  - id: ac-verifiable", "    verdict: pass", ""].join("\n"),
  },
};

async function edit(root: string, path: string, change: (text: string) => string): Promise<void> {
  await writeFile(join(root, path), change(await readFile(join(root, path), "utf8")));
}

async function land(root: string, targets: readonly string[]): Promise<void> {
  await writeFile(join(root, ".factory", "project.yaml"), VERIFY);
  for (const target of targets) await appendLine(root, STEPS, { at: "2026-12-14T10:00:00.000Z", level: "L0", target, step: "landed" });
  await git(["add", "-A"], root);
  await git(["commit", "-q", "-m", "land"], root);
}

function fingerprints(record: Record<string, unknown> | undefined): Record<string, string> {
  return (record?.["fingerprints"] ?? {}) as Record<string, string>;
}

describe("REQ-028/S-3 a landed story's Notes amendment", () => {
  it("REQ-028/S-3/AC-3 re-gates a landed story's Notes change without the verifier and says so", async () => {
    const files = { [STORY]: S1_WITH_NOTES, [STORY_2]: S2.replace("depends_on: [S-1]\n", "") };
    await withStoryRepo(async (repo) => {
      await land(repo.root, [TARGET]);
      const gatesBefore = await jsonLines(repo.root, GATES);
      const previous = gatesBefore.filter((record) => record["target"] === TARGET).at(-1);
      await edit(repo.root, STORY, (text) => text.replace(NOTE, `${NOTE} It holds double and half.`));
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);

      const result = await fx(["spec", "amend", TARGET, "--reason", "Notes: name the test file S-1 changed"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain("verifier skipped: REQ-010/S-1");

      const added = (await jsonLines(repo.root, GATES)).slice(gatesBefore.length);
      const record = added.filter((item) => item["target"] === TARGET).at(-1);
      expect(record).toMatchObject({ stage: "specs", target: TARGET, result: "pass" });
      expect(record).not.toHaveProperty("verifier");
      expect(fingerprints(record)[STORY]).toBeDefined();
      expect(fingerprints(record)[STORY]).not.toBe(fingerprints(previous)[STORY]);

      expect(await fake.calls()).toEqual([]);
      const amendment = (await jsonLines(repo.root, AMENDMENTS)).at(-1) ?? {};
      expect(amendment["verifier_skipped"]).toEqual(["REQ-010/S-1"]);
    }, files);
  });

  it("REQ-028/S-3/AC-4 gives the verifier only to the unlanded targets and the landed story's real change", async () => {
    const files = { [STORY]: S1_WITH_NOTES, [STORY_3]: S3, [`${REQ}/checklists/specs-S-3.yaml`]: CHECKLIST_3, [`${REQ}/request.md`]: REQUEST };
    await withStoryRepo(async (repo) => {
      const gate = await fx(["gate", "specs", "REQ-010/S-3"], repo.root);
      expect(gate.code, gate.stdout + gate.stderr).toBe(0);
      await land(repo.root, [TARGET, "REQ-010/S-3"]);
      const gatesBefore = (await jsonLines(repo.root, GATES)).length;
      const runsBefore = (await jsonLines(repo.root, RUNS)).filter((run) => run["step"] === "verify").length;
      await edit(repo.root, STORY, (text) => text.replace("### AC-1 — Doubles", "### AC-1 — Doubles a number"));
      await edit(repo.root, STORY_2, (text) => `${text}## Notes\nThe square lives in square.ts.\n`);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);

      const result = await fx(["spec", "amend", TARGET, "--reason", "reword AC-1, intent unchanged"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);

      const added = (await jsonLines(repo.root, GATES)).slice(gatesBefore);
      const last = (target: string): Record<string, unknown> | undefined => added.filter((item) => item["target"] === target).at(-1);
      expect(last("REQ-010/S-1")).toHaveProperty("verifier");
      expect(last("REQ-010/S-2")).toHaveProperty("verifier");
      expect(last("REQ-010/S-3")).toBeDefined();
      expect(last("REQ-010/S-3")).not.toHaveProperty("verifier");

      const runs = (await jsonLines(repo.root, RUNS)).filter((run) => run["step"] === "verify");
      expect(runs).toHaveLength(runsBefore + 2);
      const amendment = (await jsonLines(repo.root, AMENDMENTS)).at(-1) ?? {};
      expect(amendment["verifier_skipped"]).toEqual(["REQ-010/S-3"]);
    }, files);
  });
});
