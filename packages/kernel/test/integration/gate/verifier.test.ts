import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { judges, STORY_ITEMS } from "../../support/spec-correct.ts";
import { CUT, fakeClaude, fx, jsonLines, PROJECT_FILES, STORY, TARGET, withStoryRepo, type FakeRun } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs]\n`;
const REASON = "AC-1 has no observable result";

const REFUSE: FakeRun = {
  write: {
    ".fx/verdict.yaml": [
      "format: 1",
      "items:",
      "  - id: behaviour-described",
      "    verdict: pass",
      "  - id: ac-verifiable",
      "    verdict: refuse",
      `    reason: ${REASON}`,
      "",
    ].join("\n"),
  },
};

describe("REQ-012/S-5 the verifier on the specs gate", () => {
  it("REQ-012/S-5/AC-3 the verifier refuses a story with gates.verify, and never runs without it", async () => {
    await withStoryRepo(async (repo) => {
      await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [REFUSE]);
      const result = await fx(["gate", "specs", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain(".fx/verdict.yaml");
      const record = (await jsonLines(repo.root, GATES)).at(-1);
      expect(record).toMatchObject({ stage: "specs", target: TARGET, result: "fail" });
      const problems = (record?.["problems"] ?? []) as { code: string; message: string }[];
      const refused = problems.find((problem) => problem.code === "VERIFIER_REFUSED");
      expect(refused?.message).toContain(REASON);
      const verifier = (record?.["verifier"] ?? {}) as { run_id?: unknown };
      expect(typeof verifier.run_id).toBe("string");
      expect(verifier.run_id).not.toBe("");
      expect(existsSync(join(repo.root, ".fx", "verdict.yaml"))).toBe(false);
    });
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [REFUSE]);
      const result = await fx(["gate", "specs", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const record = (await jsonLines(repo.root, GATES)).at(-1);
      expect(record).toMatchObject({ stage: "specs", target: TARGET, result: "pass" });
      expect(record).not.toHaveProperty("verifier");
      expect(await fake.prompts()).toHaveLength(0);
    });
  });

  it("REQ-012/S-5/AC-3 a missing verdict fails the gate with VERDICT_INVALID", async () => {
    await withStoryRepo(async (repo) => {
      await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [{}]);
      const result = await fx(["gate", "specs", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(await fake.prompts()).toHaveLength(1);
      const record = (await jsonLines(repo.root, GATES)).at(-1);
      expect(record).toMatchObject({ stage: "specs", target: TARGET, result: "fail" });
      const codes = ((record?.["problems"] ?? []) as { code: string }[]).map((problem) => problem.code);
      expect(codes).toContain("VERDICT_INVALID");
    });
    await withStoryRepo(async (repo) => {
      await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
      const invalid: FakeRun = { write: { ".fx/verdict.yaml": "format: 2\nitems:\n  - id: behaviour-described\n    verdict: pass\n  - id: ac-verifiable\n    verdict: pass\n" } };
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [invalid]);
      const result = await fx(["gate", "specs", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const record = (await jsonLines(repo.root, GATES)).at(-1);
      expect(record).toMatchObject({ stage: "specs", target: TARGET, result: "fail" });
      const codes = ((record?.["problems"] ?? []) as { code: string }[]).map((problem) => problem.code);
      expect(codes).toContain("VERDICT_INVALID");
    });
  });

  it("REQ-012/S-5/AC-3 no verifier runs when layers 1-2 already fail", async () => {
    await withStoryRepo(async (repo) => {
      await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
      const story = await readFile(join(repo.root, STORY), "utf8");
      await writeFile(join(repo.root, STORY), story.replaceAll("Level: unit", ""));
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [REFUSE]);
      const result = await fx(["gate", "specs", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const record = (await jsonLines(repo.root, GATES)).at(-1);
      expect(record).toMatchObject({ stage: "specs", target: TARGET, result: "fail" });
      expect(record).not.toHaveProperty("verifier");
      expect(await fake.prompts()).toHaveLength(0);
    });
  });

  it("REQ-012/S-5/AC-3 the verdict of a run that did not end passes nothing and is not kept", async () => {
    await withStoryRepo(async (repo) => {
      await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [{ ...judges(STORY_ITEMS), ...CUT }]);
      const result = await fx(["gate", "specs", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const record = (await jsonLines(repo.root, GATES)).at(-1);
      expect(record).toMatchObject({ stage: "specs", target: TARGET, result: "fail", problems: [{ code: "VERDICT_INVALID" }] });
      expect(record).not.toHaveProperty("verifier");
    });
  });
});
