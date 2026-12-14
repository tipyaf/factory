import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, jsonLines, PROJECT_FILES, STEPS, TARGET, withStoryRepo, type FakeRun } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const RUNS = ".factory/state/runs.jsonl";
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs]\n`;

function verdict(acVerifiable: string): FakeRun {
  const lines = ["format: 1", "items:", "  - id: behaviour-described", "    verdict: pass", "  - id: ac-verifiable", `    verdict: ${acVerifiable}`];
  if (acVerifiable === "refuse") lines.push("    reason: AC-1 has no observable result");
  return { write: { ".fx/verdict.yaml": [...lines, ""].join("\n") } };
}

async function verifySteps(root: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["step"] === "verify");
}

async function lastRunId(root: string): Promise<unknown> {
  return (await jsonLines(root, RUNS)).at(-1)?.["run_id"];
}

describe("REQ-025/S-3 the specs gate records its verifier run", () => {
  it("REQ-025/S-3/AC-2 a passing verifier run is recorded as a verify step", async () => {
    await withStoryRepo(async (repo) => {
      await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [verdict("pass")]);
      const result = await fx(["gate", "specs", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const steps = await verifySteps(repo.root);
      expect(steps).toHaveLength(1);
      expect(steps[0]).toMatchObject({ target: TARGET, step: "verify", stage: "specs", result: "pass" });
      const runId = await lastRunId(repo.root);
      expect(typeof runId).toBe("string");
      expect(steps[0]?.["run_id"]).toBe(runId);
      const verifier = ((await jsonLines(repo.root, GATES)).at(-1)?.["verifier"] ?? {}) as { run_id?: unknown };
      expect(verifier.run_id).toBe(runId);
    });
  });

  it("REQ-025/S-3/AC-3 a refused verdict and a missing verdict are each recorded as a failed verify step, and no verifier means no record", async () => {
    for (const run of [verdict("refuse"), {}]) {
      await withStoryRepo(async (repo) => {
        await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
        const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [run]);
        const result = await fx(["gate", "specs", TARGET], repo.root, fake.env);
        expect(result.code, result.stdout + result.stderr).toBe(1);
        const steps = await verifySteps(repo.root);
        expect(steps).toHaveLength(1);
        expect(steps[0]).toMatchObject({ target: TARGET, stage: "specs", result: "fail" });
        const runId = await lastRunId(repo.root);
        expect(typeof runId).toBe("string");
        expect(steps[0]?.["run_id"]).toBe(runId);
      });
    }
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [verdict("pass")]);
      const result = await fx(["gate", "specs", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await verifySteps(repo.root)).toEqual([]);
    });
  });
});
