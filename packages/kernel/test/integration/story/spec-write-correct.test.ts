import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  asCheckedBug,
  checkedBug,
  judges,
  LINE_ITEMS,
  NO_PROBE_LINE,
  REQUEST_ITEMS,
  reworded,
  rewords,
  S1,
  S2,
  SECURITY_LINE,
  stepsNamed,
  STORY_ITEMS,
  verifySpecs,
  writer,
} from "../../support/spec-correct.ts";
import {
  AGENT_FILES,
  branches,
  DARWIN,
  exists,
  expectCleanedUp,
  expectNothingCopied,
  output,
  PLATFORM_MESSAGE,
  recordedProblems,
  REQUEST,
  specWrittenRecords,
  WRITTEN_REQUEST,
  withSpecRepo,
  type SpecRepo,
} from "../../support/spec-write-repo.ts";
import { appendLine, fakeClaude, FIXTURES, fx, jsonLines, REQ, type FakeClaude, type FakeRun } from "../../support/story-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

const RUNS = ".factory/state/runs.jsonl";
const GATES = ".factory/state/gates.jsonl";
const INTEGRATION = "fx/REQ-010/integration";
const REASON = "AC-1 names no value to compare";
const STORY_PASS = judges(STORY_ITEMS);
const STORY_REFUSE = judges(STORY_ITEMS, "ac-verifiable", REASON);
const USAGE_LIMIT: FakeRun = { output: join(FIXTURES, "usage-limit-2.1.307.jsonl"), exit: 1 };

/** Runs `fx spec write REQ-010` with stand-ins playing `runs`; undefined off macOS, once its refusal is checked. */
async function specWrite(repo: SpecRepo, runs: readonly FakeRun[]): Promise<{ readonly result: RunResult; readonly fake: FakeClaude } | undefined> {
  const fake = await fakeClaude(join(repo.parent, "fake"), runs);
  const result = await fx(["spec", "write", "REQ-010"], repo.root, fake.env);
  if (DARWIN) return { result, fake };
  expect(result.code, output(result)).toBe(1);
  expect(output(result)).toContain(PLATFORM_MESSAGE);
  expect(await fake.calls()).toEqual([]);
  return undefined;
}

/** The files of the main checkout are those of the writer's first run, with `changed` instead where it says so. */
async function expectFiles(root: string, changed: Readonly<Record<string, string>> = {}): Promise<void> {
  for (const [path, content] of Object.entries({ ...AGENT_FILES, ...changed })) expect(await readFile(join(root, path), "utf8"), path).toBe(content);
}

describe("REQ-076/S-3 a correction changes only what it may", () => {
  it("REQ-076/S-3/AC-3 after a refusal before the copy the next run finds the refused stories", async () => {
    await withSpecRepo(async (repo) => {
      // The second run writes `request.md` only: the stories it leaves are those of the first run.
      const run = await specWrite(repo, [
        writer(`${WRITTEN_REQUEST}\n## Notes\nThe judge must accept this request.\n`),
        { inspect: `${REQ}/stories`, write: { [REQUEST]: WRITTEN_REQUEST }, force: true },
      ]);
      if (run === undefined) return;
      expect(run.result.code, output(run.result)).toBe(0);
      expect(await run.fake.prompts()).toHaveLength(2);
      const seen = (await run.fake.calls()).filter((call) => "inspected" in call).map((call) => call["names"] as string[]);
      expect(seen.map((names) => [...names].sort())).toEqual([["S-1.md", "S-2.md"]]);
      await expectFiles(repo.root);
      const [first] = await stepsNamed(repo.root, "spec_correction");
      expect(recordedProblems(first ?? {}).map((item) => item.code)).toContain("SPEC_WRITE_NOTES");
      await expectCleanedUp(repo);
    });
  }, 300_000);

  it("REQ-076/S-3/AC-3 a run that changes a passed story, or removes a story, copies nothing", async () => {
    await withSpecRepo(async (repo) => {
      await verifySpecs(repo.root);
      const run = await specWrite(repo, [writer(), STORY_PASS, STORY_REFUSE, rewords(S1, "It also rounds."), { delete: [S2] }]);
      if (run === undefined) return;
      expect(run.result.code, output(run.result)).toBe(1);
      expect(output(run.result)).toContain("SPEC_CORRECT_PASSED");
      expect(await run.fake.prompts()).toHaveLength(5);
      await expectFiles(repo.root);

      const [first, changed, removed, ...others] = await specWrittenRecords(repo.root);
      expect(others).toEqual([]);
      expect(first?.["result"]).toBe("pass");
      for (const [record, story] of [[changed, "S-1"], [removed, "S-2"]] as const) {
        expect(record?.["result"], story).toBe("fail");
        const problems = recordedProblems(record ?? {});
        const refused = problems.find((item) => item.code === "SPEC_CORRECT_PASSED");
        expect(`${refused?.path ?? ""} ${refused?.message ?? ""}`, JSON.stringify(problems)).toContain(story);
      }
      expect(await jsonLines(repo.root, GATES)).toHaveLength(2);
      expect(await branches(repo.root)).not.toContain(INTEGRATION);
      await expectCleanedUp(repo);
    });
    // A story removed from a draft refused before the copy is in no main checkout: the next round may not pass without it.
    await withSpecRepo(async (repo) => {
      const run = await specWrite(repo, [
        writer(`${WRITTEN_REQUEST}\n## Notes\nA free sentence.\n`),
        { delete: [S2, `${REQ}/checklists/specs-S-2.yaml`] },
        { write: { [REQUEST]: WRITTEN_REQUEST.replace("- S-2 — Square\n", "") }, force: true },
      ]);
      if (run === undefined) return;
      const removed = (await stepsNamed(repo.root, "spec_correction")).at(1);
      const refused = recordedProblems(removed ?? {}).find((item) => item.code === "SPEC_CORRECT_PASSED");
      expect(`${refused?.path ?? ""} ${refused?.message ?? ""}`).toContain("S-2");
      expect(run.result.code, output(run.result)).toBe(1);
      await expectCleanedUp(repo);
    });
  }, 300_000);

  it("REQ-076/S-3/AC-3 after a refused scope-covered a story that passed may change", async () => {
    await withSpecRepo(async (repo) => {
      await verifySpecs(repo.root);
      const sentence = "It also rounds.";
      // S-2 depends on S-1, so both are judged again.
      const run = await specWrite(repo, [
        writer(),
        STORY_PASS,
        STORY_PASS,
        judges(REQUEST_ITEMS, "scope-covered", "no story rounds"),
        rewords(S1, sentence),
        STORY_PASS,
        STORY_PASS,
        judges(REQUEST_ITEMS),
      ]);
      if (run === undefined) return;
      expect(run.result.code, output(run.result)).toBe(0);
      await expectFiles(repo.root, { [S1]: reworded(S1, sentence) });
      expect(await stepsNamed(repo.root, "spec_correction")).toHaveLength(1);
      expect(await branches(repo.root)).toContain(INTEGRATION);
    });
  }, 300_000);
});

describe("REQ-076/S-3 the gate refuses and the next round passes", () => {
  it("REQ-076/S-3/AC-4 a missing probe line, then a refused story, are corrected in one command", async () => {
    await withSpecRepo(async (repo) => {
      await asCheckedBug(repo);
      const run = await specWrite(repo, [
        writer(checkedBug(WRITTEN_REQUEST, SECURITY_LINE)),
        { write: { [REQUEST]: checkedBug(WRITTEN_REQUEST, SECURITY_LINE, NO_PROBE_LINE) }, force: true },
        STORY_REFUSE,
        STORY_PASS,
        rewords(S1, "Half of 4 is 2."),
        STORY_PASS,
        STORY_PASS,
        judges([...REQUEST_ITEMS, ...LINE_ITEMS]),
      ]);
      if (run === undefined) return;
      expect(run.result.code, output(run.result)).toBe(0);

      // No verifier is paid before the probe line is there.
      const agents = (await jsonLines(repo.root, RUNS)).map((record) => record["agent"]);
      expect(agents).toEqual(["spec-writer", "spec-writer", "verifier", "verifier", "spec-writer", "verifier", "verifier", "verifier"]);
      const prompts = await run.fake.prompts();
      expect(prompts[1]).toContain("PROBE_LINE_MISSING");
      expect(prompts[4]).toContain(REASON);

      const corrections = await stepsNamed(repo.root, "spec_correction");
      expect(corrections.map((record) => [record["target"], record["stage"], record["round"]])).toEqual([
        ["REQ-010", "specs", 1],
        ["REQ-010", "specs", 2],
      ]);
      expect(corrections.map((record) => recordedProblems(record).map((item) => item.code))).toEqual([["PROBE_LINE_MISSING"], ["VERIFIER_REFUSED"]]);
      const notes = (await specWrittenRecords(repo.root)).at(-1)?.["notes"] as string[] | undefined;
      expect([...(notes ?? [])].sort()).toEqual([NO_PROBE_LINE, SECURITY_LINE]);
      const status = await fx(["gate", "status", "REQ-010"], repo.root);
      expect(status.stdout, output(status)).toMatch(/^specs: pass /m);
      expect(await branches(repo.root)).toContain(INTEGRATION);
    });
  }, 300_000);

  it("REQ-076/S-3/AC-4 a run refused by the usage limit or a cost cap is no refusal of the specs and starts no round", async () => {
    // A writer run the usage limit refused.
    await withSpecRepo(async (repo) => {
      const run = await specWrite(repo, [USAGE_LIMIT]);
      if (run === undefined) return;
      await expectStopped(repo, run, "USAGE_LIMIT", 1);
      expect(output(run.result)).not.toContain("SPEC_WRITE_FAILED");
      await expectPaused(repo.root);
      await expectNothingCopied(repo.root);
    });
    // A verifier run the usage limit refused: S-2 gets no gate record, so its stage stays open.
    await withSpecRepo(async (repo) => {
      await verifySpecs(repo.root);
      const run = await specWrite(repo, [writer(), STORY_PASS, USAGE_LIMIT]);
      if (run === undefined) return;
      await expectStopped(repo, run, "USAGE_LIMIT", 3);
      expect(output(run.result)).not.toContain("VERDICT_INVALID");
      await expectPaused(repo.root);
      expect((await jsonLines(repo.root, GATES)).map((record) => record["target"])).toEqual(["REQ-010/S-1"]);
    });
    // A writer run a cost cap refused before it started.
    await withSpecRepo(async (repo) => {
      await verifySpecs(repo.root, "cost_caps:\n  request: 1\n");
      await appendLine(repo.root, RUNS, spent(2));
      const run = await specWrite(repo, [writer()]);
      if (run === undefined) return;
      await expectStopped(repo, run, "COST_CAP_REACHED", 0);
      expect(output(run.result)).not.toContain("SPEC_WRITE_FAILED");
      expect(await stepsNamed(repo.root, "paused")).toEqual([]);
      expect(await exists(join(repo.root, S1))).toBe(false);
    });
  }, 300_000);
});

/** The command ends with `code` after `prompts` agent runs, and no correction round. */
async function expectStopped(repo: SpecRepo, run: { readonly result: RunResult; readonly fake: FakeClaude }, code: string, prompts: number): Promise<void> {
  expect(run.result.code, output(run.result)).toBe(1);
  expect(output(run.result)).toContain(code);
  expect(await run.fake.prompts()).toHaveLength(prompts);
  expect(await stepsNamed(repo.root, "spec_correction")).toEqual([]);
  await expectCleanedUp(repo);
}

/** One `paused` step, for the request, until the time the usage limit gave. */
async function expectPaused(root: string): Promise<void> {
  const paused = await stepsNamed(root, "paused");
  expect(paused.map((record) => [record["target"], record["until"]])).toEqual([["REQ-010", "2026-12-07T23:50:00.000Z"]]);
}

/** A run of REQ-010 that cost `cost` dollars. */
function spent(cost: number): Record<string, unknown> {
  return {
    run_id: "run-20261207T100000000Z-0000",
    at: "2026-12-07T10:00:00.000Z",
    level: "L0",
    target: "REQ-010",
    step: "breakdown",
    agent: "planner",
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: {},
    requested_model: null,
    effort: null,
    tokens: { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 },
    duration_ms: 1000,
    turns: 1,
    cost_reported: null,
    cost_computed: cost,
    status: "success",
    raw_ref: ".factory/state/raw/run-20261207T100000000Z-0000.jsonl",
  };
}
