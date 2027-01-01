import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GITHUB_SECRET } from "../../support/fake-secrets.ts";
import { withPlannerRepo } from "../../support/planner-repo.ts";
import { withoutCodes } from "../../support/prompt-quotes.ts";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { sessionLog } from "../../support/review-file.ts";
import { put } from "../../support/schedule-state.ts";
import { judges, stepsNamed, STORY_ITEMS as STORY_ITEM_IDS } from "../../support/spec-correct.ts";
import { CUT, fakeClaude, fx, jsonLines, PROJECT_FILES, REQ, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";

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

/** The output of a run that asks to read and to write `path` in one message, whose write is refused, and that succeeds. */
function refusedWrite(path: string, reason = "File has not been read yet"): Pick<FakeRun, "stream"> {
  return stream([{ command: "cat request.md", output: "text" }, { command: { name: "Write", input: { file_path: path, content: "format: 1" } }, output: reason, answer: "refused" }]);
}

/** The output of a run that makes `calls` in one message and succeeds. */
function stream(calls: Parameters<typeof sessionLog>[0][number]): Pick<FakeRun, "stream"> {
  return { stream: sessionLog([calls]).trimEnd().split("\n").map((line) => ({ line })) };
}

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
      // The write is refused, then the run goes on and ends on a success.
      [refusedWrite(".fx/verdict.yaml"), /VERDICT_INVALID.*no verdict; its last failed call: Write \(File has not been read yet\)/],
      // The record is committed: nothing that a command printed is in it, and no part of a secret.
      [stream([{ command: "env", output: `Exit code 1\n${GITHUB_SECRET}`, answer: "refused" }]), /VERDICT_INVALID.*no verdict; its last failed call: Bash$/m],
      [refusedWrite(".fx/verdict.yaml", `${"x ".repeat(145)}${GITHUB_SECRET}`), /VERDICT_INVALID.*no verdict; its last failed call: Write \(\[not shown: it holds a secret\]\)/],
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
        expect(JSON.stringify(record) + result.stdout + result.stderr).not.toContain(GITHUB_SECRET.slice(0, 8));
      });
    }
  });
});

const SECURITY_CHECKLIST = "docs/security-checklist.md";
const SECURITY_ROW = "| SEC-001 | No secret: unique-security-text |";
const LINE_REASON = "it adds an input";

/** A W3 request whose `Notes` give a reason in place of a security item and of a probe. */
const NOTED: Readonly<Record<string, string>> = {
  ".factory/plan.yaml": 'format: 1\nlots:\n  - id: "3.0"\n    wave: W3\n    requests: [REQ-010]\n    summary: "Numbers"\n',
  [SECURITY_CHECKLIST]: `| Id | Requirement |\n|---|---|\n${SECURITY_ROW}\n`,
  [`${REQ}/request.md`]: `${(PROJECT_FILES[`${REQ}/request.md`] ?? "").replace("wave: W0", "wave: W3")}\n\n## Notes\nNo security item: it changes one message only.\nNo probe: it changes one message only.\n`,
};

describe("REQ-076/S-1 fx gate specs judges the lines of Notes", () => {
  it("REQ-076/S-1/AC-3 a refused security line fails the gate, and the same run with every item passed does not", async () => {
    const semantic = [["need-described", "pass"], ["scope-covered", "pass"]] as const;
    const refuse = verdict([...semantic, ["security-line-true", "refuse", LINE_REASON], ["probe-line-true", "pass"]]);
    const pass = verdict([...semantic, ["security-line-true", "pass"], ["probe-line-true", "pass"]]);
    for (const [run, code] of [[refuse, 1], [pass, 0]] as const) {
      await withStoryRepo(async (repo) => {
        await prepare(repo);
        await writeFile(join(repo.root, ".factory", "project.yaml"), `${VERIFY}paths:\n  security_checklist: ${SECURITY_CHECKLIST}\n`);
        const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [run]);
        const result = await fx(["gate", "specs", "REQ-010"], repo.root, fake.env);
        expect(result.code, result.stdout + result.stderr).toBe(code);
        const record = (await jsonLines(repo.root, GATES)).at(-1);
        expect(record).toMatchObject({ target: "REQ-010", stage: "specs", result: code === 0 ? "pass" : "fail" });
        const problems = (record?.["problems"] ?? []) as { code: string; message: string }[];
        const refused = problems.map((item) => [item.code, item.message]);
        expect(refused).toEqual(code === 0 ? [] : [["VERIFIER_REFUSED", `security-line-true: ${LINE_REASON}`]]);
        const prompts = await fake.prompts();
        expect(prompts).toHaveLength(1);
        expect(withoutCodes(prompts[0] ?? "")).toContain(`--- BEGIN ${SECURITY_CHECKLIST} ---`);
        expect(prompts[0]).toContain(SECURITY_ROW);
      }, NOTED);
    }
  });
});

describe("REQ-076/S-5 fx gate specs on a Need judged before the planner", () => {
  it("REQ-076/S-5/AC-4 an unchanged Need that passed is not judged again, and a changed one is", async () => {
    const needRule = (repoTemplates()["rule-need-described"] ?? "").trim();
    expect(needRule).not.toBe("");
    await withPlannerRepo(async ({ parent, root }) => {
      await put(root, ".factory/project.yaml", `${PROJECT}gates:\n  verify: [specs, breakdown]\n`);
      // The Need passes, then the planner writes nothing: the request keeps its verdict and has no breakdown.
      const planning = await fakeClaude(join(parent, "fake-planning"), [judges(["need-described"]), {}]);
      await fx(["spec", "breakdown", "REQ-010"], root, planning.env);
      const judged = await stepsNamed(root, "need_judged");
      expect.soft(judged.map((record) => [record["target"], record["result"]])).toEqual([["REQ-010", "pass"]]);

      // The specs of the request, with the same Need.
      for (const [path, content] of Object.entries(PROJECT_FILES)) if (path.startsWith(`${REQ}/`)) await put(root, path, `${content}\n`);
      await put(root, `${REQ}/checklists/specs.yaml`, CHECKLIST);
      const gateStories = async (name: string): Promise<void> => {
        const stories = await fakeClaude(join(parent, name), [judges(STORY_ITEM_IDS)]);
        for (const target of ["REQ-010/S-1", "REQ-010/S-2"]) {
          const gate = await fx(["gate", "specs", target], root, stories.env);
          expect(gate.code, gate.stdout + gate.stderr).toBe(0);
        }
      };
      await gateStories("fake-stories");
      const reason = "it does not say who counts";
      const fake = await fakeClaude(join(parent, "fake-request"), [judges(["scope-covered"]), judges(["need-described", "scope-covered"], "need-described", reason)]);

      const kept = await fx(["gate", "specs", "REQ-010"], root, fake.env);

      expect(kept.code, kept.stdout + kept.stderr).toBe(0);
      const passed = (await jsonLines(root, GATES)).at(-1);
      expect(passed).toMatchObject({ target: "REQ-010", stage: "specs", result: "pass" });
      expect((passed?.["verifier"] as { items?: unknown } | undefined)?.items).toEqual([{ id: "scope-covered", verdict: "pass" }]);

      const request = `${PROJECT_FILES[`${REQ}/request.md`] ?? ""}\n`;
      await put(root, `${REQ}/request.md`, request.replace("\nNumbers.\n", "\nNumbers, again.\n"));
      await gateStories("fake-stories-again");
      const changed = await fx(["gate", "specs", "REQ-010"], root, fake.env);

      expect(changed.code, changed.stdout + changed.stderr).toBe(1);
      const failed = (await jsonLines(root, GATES)).at(-1);
      expect(failed).toMatchObject({ target: "REQ-010", stage: "specs", result: "fail" });
      const problems = (failed?.["problems"] ?? []) as { code: string; message: string }[];
      expect(problems.map((item) => [item.code, item.message])).toEqual([["VERIFIER_REFUSED", `need-described: ${reason}`]]);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[0]).not.toContain(needRule);
      expect(prompts[1]).toContain(needRule);
    });
  });

  it("REQ-076/S-5/AC-4 the verdict of a run that did not end does not pass the Need", async () => {
    await withPlannerRepo(async ({ parent, root }) => {
      await put(root, ".factory/project.yaml", `${PROJECT}gates:\n  verify: [specs, breakdown]\n`);
      const fake = await fakeClaude(join(parent, "fake-planning"), [{ ...judges(["need-described"]), ...CUT }]);
      const result = await fx(["spec", "breakdown", "REQ-010"], root, fake.env);
      expect(result.code).toBe(1);
      expect(result.stdout + result.stderr).toContain("VERDICT_INVALID");
      expect(await stepsNamed(root, "need_judged")).toEqual([]);
    });
  });

  it("REQ-076/S-5/AC-4 a Need without a verdict names the write that was refused", async () => {
    await withPlannerRepo(async ({ parent, root }) => {
      await put(root, ".factory/project.yaml", `${PROJECT}gates:\n  verify: [specs, breakdown]\n`);
      const fake = await fakeClaude(join(parent, "fake-planning"), [refusedWrite(".fx/verdict.yaml")]);
      const result = await fx(["spec", "breakdown", "REQ-010"], root, fake.env);
      expect(result.code).toBe(1);
      expect(result.stdout + result.stderr).toMatch(/no verdict; its last failed call: Write \(File has not been read yet\)/);
    });
  });
});
