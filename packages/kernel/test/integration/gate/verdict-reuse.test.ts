import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { recordGate } from "../../../src/cli/commands/gate.ts";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import { VERDICT_KEY_FORMAT, verdictKey } from "../../../src/gate/verdict-key.ts";
import { databaseUrl } from "../../support/fake-secrets.ts";
import { fakeClaude, fx, jsonLines, PROJECT_FILES, REQ, STEPS, withStoryRepo, type FakeClaude, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

/** Runs once `runGate` has fingerprinted the files, before `verify()` reads them again. */
const hook = vi.hoisted((): { afterRunGate: (() => Promise<void>) | undefined } => ({ afterRunGate: undefined }));
vi.mock("../../../src/gate/run.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/gate/run.ts")>();
  return {
    ...actual,
    runGate: async (input: Parameters<typeof actual.runGate>[0]) => {
      const outcome = await actual.runGate(input);
      await hook.afterRunGate?.();
      return outcome;
    },
  };
});

const GATES = ".factory/state/gates.jsonl";
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs]\nagents:\n  verifier: { model: claude-opus-5-5 }\n`;
/** A story with a `depends_on` story: S-2 depends on S-1. */
const TARGET = "REQ-010/S-2";
const STORY = `${REQ}/stories/S-2.md`;
const DEPENDENCY = `${REQ}/stories/S-1.md`;
const REASON = "AC-1 has no observable result";

function verdict(acVerifiable: "pass" | "refuse"): FakeRun {
  const lines = ["format: 1", "items:", "  - id: behaviour-described", "    verdict: pass", "  - id: ac-verifiable", `    verdict: ${acVerifiable}`];
  if (acVerifiable === "refuse") lines.push(`    reason: ${REASON}`);
  return { write: { ".fx/verdict.yaml": [...lines, ""].join("\n") } };
}

const PASS = verdict("pass");
const REFUSE = verdict("refuse");
/** A run that writes no verdict: the verdict is invalid. */
const NO_VERDICT: FakeRun = {};

interface Verifier {
  readonly run_id?: unknown;
  readonly key?: unknown;
  readonly reused_from?: unknown;
  readonly items?: unknown;
}

async function lastGate(root: string): Promise<Record<string, unknown>> {
  return (await jsonLines(root, GATES)).filter((record) => record["target"] === TARGET).at(-1) ?? {};
}

function verifierOf(record: Readonly<Record<string, unknown>>): Verifier {
  return record["verifier"] ?? {};
}

async function verifySteps(root: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["step"] === "verify");
}

async function gateSpecs(repo: StoryRepo, fake: FakeClaude, extra: readonly string[] = []): Promise<number | null> {
  const result = await fx(["gate", "specs", TARGET, ...extra], repo.root, fake.env);
  return result.code;
}

async function pinnedVersion(): Promise<string> {
  const pkg = JSON.parse(await readFile(join(repoRoot, "packages", "kernel", "package.json"), "utf8")) as { fx: { claudeCodeVersion: string } };
  return pkg.fx.claudeCodeVersion;
}

function argAfter(args: readonly string[], flag: string): string {
  const index = args.indexOf(flag);
  expect(index, `${flag} in the verifier's arguments`).toBeGreaterThanOrEqual(0);
  return args[index + 1] ?? "";
}

/** `verdictKey` of the latest verifier run of the fake: its prompt, playbook, model and effort, the pin and S-1's text. */
async function keyOfLastRun(repo: StoryRepo, fake: FakeClaude): Promise<string> {
  const call = (await fake.calls()).filter((entry) => "prompt" in entry).at(-1) ?? {};
  const args = (call["args"] ?? []) as string[];
  return verdictKey({
    format: VERDICT_KEY_FORMAT,
    prompt: String(call["prompt"]),
    playbook: argAfter(args, "--append-system-prompt"),
    model: argAfter(args, "--model"),
    effort: argAfter(args, "--effort"),
    claudeCodeVersion: await pinnedVersion(),
    dependsOn: [await readFile(join(repo.root, DEPENDENCY), "utf8")],
    secrets: { known: [], allowed: new Set() },
  });
}

async function setUp(repo: StoryRepo, runs: readonly FakeRun[]): Promise<FakeClaude> {
  await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
  return fakeClaude(join(repo.root, "..", "fake-verifier"), runs);
}

async function appendToBehaviour(root: string, path: string, sentence: string): Promise<void> {
  const text = await readFile(join(root, path), "utf8");
  await writeFile(join(root, path), text.replace("## Acceptance criteria", `${sentence}\n## Acceptance criteria`));
}

describe("REQ-050/S-3 a gate reuses the previous verdict when the verifier's input is unchanged", () => {
  it("REQ-050/S-3/AC-1 the key does not change with the folder the repository is in", async () => {
    const keys: unknown[] = [];
    for (let clone = 0; clone < 2; clone += 1) {
      await withStoryRepo(async (repo) => {
        const fake = await setUp(repo, [PASS]);
        expect(await gateSpecs(repo, fake)).toBe(0);
        keys.push(verifierOf(await lastGate(repo.root)).key);
      });
    }
    expect(keys[0]).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(keys[1]).toBe(keys[0]);
  });

  it("REQ-050/S-3/AC-3 a stored pass verdict is reused without a verifier run or a verify step", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await setUp(repo, [PASS, REFUSE]);
      expect(await gateSpecs(repo, fake)).toBe(0);
      const first = verifierOf(await lastGate(repo.root));
      expect(typeof first.run_id).toBe("string");
      expect(typeof first.key).toBe("string");
      // A verdict file left in the checkout is not read when the verdict is reused.
      await mkdir(join(repo.root, ".fx"), { recursive: true });
      await writeFile(join(repo.root, ".fx", "verdict.yaml"), REFUSE.write?.[".fx/verdict.yaml"] ?? "");
      const again = await fx(["gate", "specs", TARGET], repo.root, fake.env);
      expect(again.code).toBe(0);
      expect(again.stdout).toContain(`verdict reused from ${String(first.run_id)}; --fresh runs the verifier again\n`);
      expect(await fake.prompts()).toHaveLength(1);
      expect(await verifySteps(repo.root)).toHaveLength(1);
      const record = await lastGate(repo.root);
      expect(record["result"]).toBe("pass");
      const reused = verifierOf(record);
      expect(reused.items).toEqual(first.items);
      expect(reused.reused_from).toBe(first.run_id);
      expect(reused.run_id).toBe(first.run_id);
      expect(reused.key).toBe(first.key);
    });
  });

  it("REQ-050/S-3/AC-3 a stored refuse verdict is reused and refuses again", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await setUp(repo, [REFUSE, PASS]);
      const fresh = await fx(["gate", "specs", TARGET], repo.root, fake.env);
      expect(fresh.code).toBe(1);
      expect(fresh.stdout).not.toContain("verdict reused");
      const first = verifierOf(await lastGate(repo.root));
      expect(typeof first.key).toBe("string");
      expect(await gateSpecs(repo, fake)).toBe(1);
      expect(await fake.prompts()).toHaveLength(1);
      expect(await verifySteps(repo.root)).toHaveLength(1);
      const record = await lastGate(repo.root);
      expect(record["result"]).toBe("fail");
      const refused = ((record["problems"] ?? []) as { code: string; message: string }[]).filter((problem) => problem.code === "VERIFIER_REFUSED");
      expect(refused).toHaveLength(1);
      expect(refused[0]?.message).toContain(REASON);
      const reused = verifierOf(record);
      expect(reused.items).toEqual(first.items);
      expect(reused.reused_from).toBe(first.run_id);
      expect(reused.key).toBe(first.key);
    });
  });

  it("REQ-050/S-3/AC-3 fx spec amend names the reused verdict and the gate command that runs the verifier again", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await setUp(repo, [PASS]);
      await appendToBehaviour(repo.root, STORY, "Squares are never negative.");
      expect(await gateSpecs(repo, fake)).toBe(0);
      const runId = String(verifierOf(await lastGate(repo.root)).run_id);
      const result = await fx(["spec", "amend", TARGET, "--reason", REASON], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(`specs ${TARGET}: verdict reused from ${runId}; fx gate specs ${TARGET} --fresh runs the verifier again\n`);
      expect(await fake.prompts()).toHaveLength(1);
    });
  });

  it("REQ-050/S-3/AC-4 a changed story, a changed depends_on story, a changed model and --fresh each run the verifier", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await setUp(repo, [PASS]);
      expect(await gateSpecs(repo, fake)).toBe(0);
      const changes: { name: string; change: () => Promise<void>; extra?: readonly string[] }[] = [
        { name: "story text", change: () => appendToBehaviour(repo.root, STORY, "Squares are never negative.") },
        { name: "depends_on story", change: () => appendToBehaviour(repo.root, DEPENDENCY, "Halves of odd numbers are fractions.") },
        { name: "verifier model", change: () => writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY.replace("claude-opus-5-5", "claude-sonnet-5-5")) },
        { name: "--fresh", change: () => Promise.resolve(), extra: ["--fresh"] },
      ];
      let runs = 1;
      let previousKey = verifierOf(await lastGate(repo.root)).key;
      for (const { name, change, extra } of changes) {
        await change();
        expect(await gateSpecs(repo, fake, extra), name).toBe(0);
        runs += 1;
        expect(await fake.prompts(), name).toHaveLength(runs);
        expect(await verifySteps(repo.root), name).toHaveLength(runs);
        const verifier = verifierOf(await lastGate(repo.root));
        const key = await keyOfLastRun(repo, fake);
        expect(verifier.key, name).toBe(key);
        expect(verifier, name).not.toHaveProperty("reused_from");
        if (extra === undefined) expect(key, name).not.toBe(previousKey);
        else expect(key, name).toBe(previousKey);
        previousKey = key;
      }
    });
  });

  it("REQ-050/S-3/AC-4 --fresh on status or override is a usage error", async () => {
    await withStoryRepo(async (repo) => {
      for (const args of [
        ["gate", "status", TARGET, "--fresh"],
        ["gate", "override", "specs", TARGET, "--reason", "a flaky refusal", "--cause", "spec", "--fresh"],
      ]) {
        const result = await fx(args, repo.root);
        expect(result.code, args.join(" ")).toBe(2);
        const output = result.stdout + result.stderr;
        expect(output).toContain("usage: fx gate");
        expect(output).toContain("--fresh");
      }
      expect((await jsonLines(repo.root, ".factory/state/overrides.jsonl")).filter((record) => record["target"] === TARGET)).toEqual([]);
    });
  });

  it("REQ-050/S-3/AC-5 a fresh verdict stores its key, and a failed layer or an invalid verdict stores nothing reusable", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await setUp(repo, [PASS, NO_VERDICT, PASS]);
      // (a) layers 1 and 2 pass: the record holds the key of the prompt that the verifier got, its secrets masked.
      await appendToBehaviour(repo.root, STORY, `The numbers come from ${databaseUrl("app", "spring2026")}.`);
      expect(await gateSpecs(repo, fake)).toBe(0);
      const fresh = verifierOf(await lastGate(repo.root));
      expect(fresh.key).toBe(await keyOfLastRun(repo, fake));
      expect(fresh).not.toHaveProperty("reused_from");
      // (b) a cited rule that does not exist fails layer 1 while the earlier record holds a key: no verifier.
      const story = await readFile(join(repo.root, STORY), "utf8");
      await writeFile(join(repo.root, STORY), story.replace("rules: [TST-001]", "rules: [TST-001, TST-999]"));
      expect(await gateSpecs(repo, fake)).toBe(1);
      expect(await fake.prompts()).toHaveLength(1);
      expect(await lastGate(repo.root)).not.toHaveProperty("verifier");
      // (c) an invalid verdict stores no verifier, and the same inputs run the verifier again.
      await writeFile(join(repo.root, STORY), story);
      await appendToBehaviour(repo.root, STORY, "Squares are never negative.");
      expect(await gateSpecs(repo, fake)).toBe(1);
      expect(await fake.prompts()).toHaveLength(2);
      expect(await lastGate(repo.root)).not.toHaveProperty("verifier");
      expect(await gateSpecs(repo, fake)).toBe(0);
      expect(await fake.prompts()).toHaveLength(3);
    });
  });
});

describe("REQ-050/S-3 a reuse needs the fingerprinted story text to be the one rendered into the prompt", () => {
  it("REQ-050/S-3/AC-4 a story text that changes between the fingerprint and the prompt runs the verifier", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await setUp(repo, [PASS, PASS]);
      expect(await gateSpecs(repo, fake)).toBe(0);
      const stored = await readFile(join(repo.root, STORY), "utf8");
      const sentence = "Squares are never negative.";
      const changed = stored.replace("## Acceptance criteria", `${sentence}\n## Acceptance criteria`);
      await writeFile(join(repo.root, STORY), changed);
      // runGate fingerprints the changed text; the file reads as the stored text again when verify() renders the prompt.
      hook.afterRunGate = () => writeFile(join(repo.root, STORY), stored);
      const saved = { ...process.env };
      Object.assign(process.env, fake.env);
      try {
        const outcome = await recordGate(repo.root, "specs", TARGET);
        if (!("record" in outcome)) throw new Error(`missing ${outcome.missing}`);
        expect(outcome.record.fingerprints[STORY]).toBe(fingerprintText(changed));
        expect(outcome.record.verifier).not.toHaveProperty("reused_from");
        expect(await fake.prompts()).toHaveLength(2);
        expect(await verifySteps(repo.root)).toHaveLength(2);
      } finally {
        hook.afterRunGate = undefined;
        for (const name of Object.keys(fake.env)) {
          if (saved[name] === undefined) Reflect.deleteProperty(process.env, name);
          else process.env[name] = saved[name];
        }
      }
    });
  });
});
