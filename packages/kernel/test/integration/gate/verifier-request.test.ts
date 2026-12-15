import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, jsonLines, PROJECT_FILES, REQ, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const RUNS = ".factory/state/runs.jsonl";
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs]\n`;
const REQUEST_ITEMS = ["need-described", "scope-covered", "stories-gated", "rules-listed"];
const REASON = "no story builds the second Scope item";

const CHECKLIST = [
  "format: 1",
  "stage: specs",
  "target: REQ-010",
  "items:",
  ...REQUEST_ITEMS.flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${REQ}/request.md#stories`]),
  "",
].join("\n");

function verdict(entries: readonly (readonly [string, string, string?])[]): FakeRun {
  const lines = ["format: 1", "items:"];
  for (const [id, value, reason] of entries) {
    lines.push(`  - id: ${id}`, `    verdict: ${value}`);
    if (reason !== undefined) lines.push(`    reason: ${reason}`);
  }
  return { write: { ".fx/verdict.yaml": [...lines, ""].join("\n") } };
}

const PASS = verdict([["need-described", "pass"], ["scope-covered", "pass"]]);
const REFUSE = verdict([["need-described", "pass"], ["scope-covered", "refuse", REASON]]);
const STORY_ITEMS = verdict([["behaviour-described", "pass"], ["ac-verifiable", "pass"]]);

/** The repository of AC-2: both stories gated, the request's checklist covered and `gates.verify` listing `specs`. */
async function prepare(repo: StoryRepo): Promise<number> {
  await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
  await writeFile(join(repo.root, REQ, "checklists", "specs.yaml"), CHECKLIST);
  return (await jsonLines(repo.root, GATES)).length;
}

describe("REQ-028/S-2 fx gate specs on a request", () => {
  it("REQ-028/S-2/AC-2 fx gate specs judges a request through the verifier", async () => {
    await withStoryRepo(async (repo) => {
      const before = await prepare(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);
      const result = await fx(["gate", "specs", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain("gate specs REQ-010: pass");
      const gates = await jsonLines(repo.root, GATES);
      expect(gates).toHaveLength(before + 1);
      const record = gates.at(-1);
      expect(record).toMatchObject({ target: "REQ-010", stage: "specs", result: "pass" });
      const verifier = (record?.["verifier"] ?? {}) as { run_id?: unknown; items?: unknown };
      expect(verifier.items).toEqual([
        { id: "need-described", verdict: "pass" },
        { id: "scope-covered", verdict: "pass" },
      ]);
      expect(typeof verifier.run_id).toBe("string");
      expect(verifier.run_id).not.toBe("");
      const runs = (await jsonLines(repo.root, RUNS)).filter((run) => run["step"] === "verify");
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ step: "verify", agent: "verifier", target: "REQ-010" });
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain(`${REQ}/request.md`);
      expect(prompts[0]).toContain(`${REQ}/stories/S-1.md`);
      expect(prompts[0]).toContain(`${REQ}/stories/S-2.md`);
      expect(existsSync(join(repo.root, ".fx", "verdict.yaml"))).toBe(false);
    });
  });

  it("REQ-028/S-2/AC-3 a refused item fails the gate on request.md", async () => {
    await withStoryRepo(async (repo) => {
      await prepare(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [REFUSE]);
      const result = await fx(["gate", "specs", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const line = result.stdout.split("\n").find((text) => text.includes(`${REQ}/request.md:1 VERIFIER_REFUSED`));
      expect(line, result.stdout).toBeDefined();
      expect(line).toContain(REASON);
      const record = (await jsonLines(repo.root, GATES)).at(-1);
      expect(record).toMatchObject({ target: "REQ-010", stage: "specs", result: "fail" });
      const items = (((record?.["verifier"] ?? {}) as { items?: unknown }).items ?? []) as { id: string; verdict: string }[];
      expect(items.find((item) => item.id === "need-described")?.verdict).toBe("pass");
    });
  });

  it("REQ-028/S-2/AC-4 a verdict on the story's items and a missing verdict both fail with VERDICT_INVALID", async () => {
    const cases: readonly [FakeRun, RegExp][] = [
      [STORY_ITEMS, /\.fx\/verdict\.yaml.*VERDICT_INVALID/],
      [{}, /VERDICT_INVALID.*no verdict/i],
    ];
    for (const [run, expected] of cases) {
      await withStoryRepo(async (repo) => {
        await prepare(repo);
        const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [run]);
        const result = await fx(["gate", "specs", "REQ-010"], repo.root, fake.env);
        expect(result.code, result.stdout + result.stderr).toBe(1);
        expect(await fake.prompts()).toHaveLength(1);
        expect(result.stdout).toMatch(expected);
        const record = (await jsonLines(repo.root, GATES)).at(-1);
        expect(record).toMatchObject({ target: "REQ-010", stage: "specs", result: "fail" });
        expect(record).not.toHaveProperty("verifier");
      });
    }
  });
});
