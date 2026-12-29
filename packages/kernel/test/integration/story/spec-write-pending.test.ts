import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BREAKDOWN, breakdownText, CHECKLIST, checklistText } from "../../support/planner-repo.ts";
import { GATES, put, RUNS, stepLine } from "../../support/schedule-state.ts";
import { QUESTIONS } from "../../support/screen-question.ts";
import {
  asCheckedBug,
  checkedBug,
  judges,
  LINE_ITEMS,
  NO_PROBE_LINE,
  REQUEST_ITEMS,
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
  output,
  PLATFORM_MESSAGE,
  REQUEST,
  REQUEST_TEXT,
  specWrittenRecords,
  withSpecRepo,
  WRITTEN_REQUEST,
  type SpecRepo,
} from "../../support/spec-write-repo.ts";
import { appendLine, fakeClaude, FIXTURES, fx, git, jsonLines, PROJECT_FILES, STEPS, type FakeClaude, type FakeRun } from "../../support/story-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

/** REQ-076/S-4: `fx spec write` on the specs of the writer that no `spec_gated` pass and no amendment followed. */

const AMENDMENTS = ".factory/state/amendments.jsonl";
const INTEGRATION = "fx/REQ-010/integration";
const STORY_PASS = judges(STORY_ITEMS);
const NO_VERDICT: FakeRun = {};
const USAGE_LIMIT: FakeRun = { output: join(FIXTURES, "usage-limit-2.1.307.jsonl"), exit: 1 };
const REFUSED = "AC-2 does not follow AC-1";

interface Played {
  readonly result: RunResult;
  readonly fake: FakeClaude;
}

/** Runs `fx spec write REQ-010` with stand-ins of their own, in the folder `name`, playing `runs`. */
async function specWrite(repo: SpecRepo, name: string, runs: readonly FakeRun[], args: readonly string[] = []): Promise<Played> {
  const fake = await fakeClaude(join(repo.parent, name), runs);
  return { fake, result: await fx(["spec", "write", "REQ-010", ...args], repo.root, fake.env) };
}

/** Off macOS a writer run is refused before it starts: checks it, and says that the test ends there. */
async function refusedOffDarwin({ result, fake }: Played): Promise<boolean> {
  if (DARWIN) return false;
  expect(result.code, output(result)).toBe(1);
  expect(output(result)).toContain(PLATFORM_MESSAGE);
  expect(await fake.calls()).toEqual([]);
  return true;
}

/** Copies the writer's six files with no gate; false off macOS. */
async function copied(repo: SpecRepo): Promise<boolean> {
  const run = await specWrite(repo, "fake-writer", [writer()], ["--no-gate"]);
  if (await refusedOffDarwin(run)) return false;
  expect(run.result.code, output(run.result)).toBe(0);
  return true;
}

/** Gates the two stories and the request one by one, as a person would. */
async function gateOneByOne(root: string): Promise<void> {
  for (const target of ["REQ-010/S-1", "REQ-010/S-2", "REQ-010"]) {
    const gate = await fx(["gate", "specs", target], root);
    expect(gate.code, output(gate)).toBe(0);
  }
}

/** Records the only run of the writer, refused before the copy. */
async function recordRefusedRun(root: string): Promise<void> {
  const problems = [
    { path: "", line: 1, code: "SPEC_WRITE_INVALID", message: "the files of the spec writer are not valid" },
    { path: Object.keys(AGENT_FILES)[1] ?? "", line: 12, code: "AC_NUMBERING", message: REFUSED },
  ];
  await appendLine(root, STEPS, stepLine("REQ-010", "spec_written", { result: "fail", problems }));
}

/** How many times the verifier was paid for `target`. */
async function judged(root: string, target: string): Promise<number> {
  return (await jsonLines(root, RUNS)).filter((run) => run["step"] === "verify" && run["target"] === target).length;
}

describe("REQ-076/S-4 a pending request goes on from what is on disk", () => {
  it("REQ-076/S-4/AC-3 specs gated one by one are committed with no new writer run", async () => {
    await withSpecRepo(async (repo) => {
      if (!(await copied(repo))) return;
      await gateOneByOne(repo.root);

      const { result, fake } = await specWrite(repo, "fake-second", [writer()]);

      expect(result.code, output(result)).toBe(0);
      expect(await fake.prompts()).toEqual([]);
      expect(await specWrittenRecords(repo.root)).toHaveLength(1);
      expect(await branches(repo.root)).toContain(INTEGRATION);
      const committed = (await git(["ls-tree", "-r", "--name-only", INTEGRATION], repo.root)).split("\n");
      for (const path of Object.keys(AGENT_FILES)) expect(committed).toContain(path);
      expect((await stepsNamed(repo.root, "spec_gated")).map((record) => [record["target"], record["result"]])).toEqual([["REQ-010", "pass"]]);

      // No longer pending: the specs are never written again.
      const third = await specWrite(repo, "fake-third", [writer()]);
      expect(third.result.code, output(third.result)).toBe(1);
      expect(output(third.result)).toContain("SPEC_WRITE_EXISTS");
      expect(await third.fake.prompts()).toEqual([]);
    });
  }, 300_000);

  it("REQ-076/S-4/AC-3 with no story file the writer runs again with the recorded problems", async () => {
    await withSpecRepo(async (repo) => {
      await recordRefusedRun(repo.root);

      const run = await specWrite(repo, "fake", [writer()]);

      if (await refusedOffDarwin(run)) return;
      expect(run.result.code, output(run.result)).toBe(0);
      expect(output(run.result)).not.toContain("AMEND_");
      const prompts = await run.fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain(REFUSED);
      expect((await stepsNamed(repo.root, "spec_correction")).map((record) => [record["stage"], record["round"]])).toEqual([["specs", 1]]);
      expect((await specWrittenRecords(repo.root)).map((record) => record["result"])).toEqual(["fail", "pass"]);
    });
  }, 300_000);

  it("REQ-076/S-4/AC-3 specs a person already committed end the pending state with no amendment", async () => {
    await withSpecRepo(async (repo) => {
      if (!(await copied(repo))) return;
      await gateOneByOne(repo.root);
      await git(["add", ".factory"], repo.root);
      await git(["commit", "-q", "-m", "specs"], repo.root);

      const { result, fake } = await specWrite(repo, "fake-second", [writer()]);

      expect(result.code, output(result)).toBe(0);
      expect(await fake.prompts()).toEqual([]);
      expect(await jsonLines(repo.root, AMENDMENTS)).toEqual([]);
      expect((await stepsNamed(repo.root, "spec_gated")).map((record) => record["result"])).toEqual(["pass"]);
    });
  }, 300_000);
});

describe("REQ-076/S-4 no valid verdict is asked, a usage limit is not", () => {
  it("REQ-076/S-4/AC-5 no valid verdict is judged three times, then asked, and judged again after the answer", async () => {
    await withSpecRepo(async (repo) => {
      await verifySpecs(repo.root);
      if (!(await copied(repo))) return;

      const { result } = await specWrite(repo, "fake-verifier", [STORY_PASS, NO_VERDICT], ["--ask"]);

      expect(result.code, output(result)).toBe(0);
      expect(await judged(repo.root, "REQ-010/S-2")).toBe(3);
      expect(await judged(repo.root, "REQ-010/S-1")).toBe(1);
      const [asked, ...others] = await jsonLines(repo.root, QUESTIONS);
      expect(others).toEqual([]);
      expect(asked).toMatchObject({ record: "question", id: "Q-1", target: "REQ-010", agent: "kernel", stage: "specs", topic: "correction" });
      expect(asked?.["question"]).toContain("VERDICT_INVALID");
      expect(await stepsNamed(repo.root, "spec_correction")).toEqual([]);

      const answered = await fx(["question", "answer", "Q-1", "--text", "The verifier is repaired."], repo.root);
      expect(answered.code, output(answered)).toBe(0);
      const again = await specWrite(repo, "fake-repaired", [STORY_PASS, judges(REQUEST_ITEMS)], ["--ask"]);
      expect(again.result.code, output(again.result)).toBe(0);
      expect(await again.fake.prompts()).toHaveLength(2);
      expect(await specWrittenRecords(repo.root)).toHaveLength(1);
      expect((await stepsNamed(repo.root, "spec_gated")).at(-1)?.["result"]).toBe("pass");
    });
  }, 300_000);

  it("REQ-076/S-4/AC-5 a verifier or a writer the usage limit refuses is a pause, not a question", async () => {
    await withSpecRepo(async (repo) => {
      await verifySpecs(repo.root);
      if (!(await copied(repo))) return;
      await expectPausedOnly(repo, await specWrite(repo, "fake-verifier", [USAGE_LIMIT], ["--ask"]));
    });
    await withSpecRepo(async (repo) => {
      await recordRefusedRun(repo.root);
      const run = await specWrite(repo, "fake", [USAGE_LIMIT], ["--ask"]);
      if (await refusedOffDarwin(run)) return;
      await expectPausedOnly(repo, run);
    });
  }, 300_000);
});

/** One agent run, one `paused` step of the request, no question and no gate record. */
async function expectPausedOnly(repo: SpecRepo, { result, fake }: Played): Promise<void> {
  expect(result.code, output(result)).toBe(1);
  expect(output(result)).toContain("USAGE_LIMIT");
  expect(await fake.prompts()).toHaveLength(1);
  expect((await stepsNamed(repo.root, "paused")).map((record) => record["target"])).toEqual(["REQ-010"]);
  expect(await jsonLines(repo.root, QUESTIONS)).toEqual([]);
  expect(await jsonLines(repo.root, GATES)).toEqual([]);
}

/** Answers the only question of the request with `text`. */
async function answer(root: string, text: string): Promise<void> {
  const answered = await fx(["question", "answer", "Q-1", "--text", text], root);
  expect(answered.code, output(answered)).toBe(0);
}

/** The text of every question asked, oldest first. */
async function questionsAsked(root: string): Promise<unknown[]> {
  return (await jsonLines(root, QUESTIONS)).filter((item) => item["record"] === "question").map((item) => item["question"]);
}

describe("REQ-076/S-4 a run that corrected nothing changes nothing for the next one", () => {
  it("REQ-076/S-4/AC-4 after the answer, a failed writer run leaves the stories of a refused scope-covered open to the next round", async () => {
    await withSpecRepo(async (repo) => {
      await verifySpecs(repo.root);
      const refused = judges(REQUEST_ITEMS, "scope-covered", "no story squares a negative number");
      const rounds = [writer(), STORY_PASS, STORY_PASS, refused, rewords(S2, "One."), STORY_PASS, refused, rewords(S2, "Two."), STORY_PASS, refused];
      const first = await specWrite(repo, "fake-refused", rounds, ["--ask"]);
      if (await refusedOffDarwin(first)) return;
      expect(await questionsAsked(repo.root), output(first.result)).toHaveLength(1);
      await answer(repo.root, "Cover it in S-2.");

      const invalid: FakeRun = { write: { [S2]: "not a story\n" }, force: true };
      const corrected = rewords(S2, "The square of -2 is 4.");
      const { result } = await specWrite(repo, "fake-answered", [invalid, corrected, STORY_PASS, judges(REQUEST_ITEMS)], ["--ask"]);

      expect(output(result)).not.toContain("SPEC_CORRECT_PASSED");
      expect(result.code, output(result)).toBe(0);
      expect((await stepsNamed(repo.root, "spec_gated")).at(-1)?.["result"]).toBe("pass");
    });
  }, 300_000);

  it("REQ-076/S-4/AC-4 a writer run that ended in error keeps the answer and the recorded problems for the next one", async () => {
    const crash: FakeRun = { exit: 1 };
    await withSpecRepo(async (repo) => {
      await verifySpecs(repo.root);
      const refused = judges(STORY_ITEMS, "ac-verifiable", "AC-1 names no value");
      const rounds = [writer(), refused, STORY_PASS, rewords(S1, "One."), refused, STORY_PASS, rewords(S1, "Two."), refused, STORY_PASS];
      const first = await specWrite(repo, "fake-refused", rounds, ["--ask"]);
      if (await refusedOffDarwin(first)) return;
      expect(await questionsAsked(repo.root), output(first.result)).toHaveLength(1);
      const text = "Say that half of 8 is 4.";
      await answer(repo.root, text);
      const crashed = await specWrite(repo, "fake-crash", [crash], ["--ask"]);
      expect(output(crashed.result)).toContain("SPEC_WRITE_FAILED");

      const next = await specWrite(repo, "fake-next", [rewords(S1, "Half of 8 is 4."), STORY_PASS, STORY_PASS, judges(REQUEST_ITEMS)], ["--ask"]);

      expect.soft((await next.fake.prompts())[0], "the writer runs first, with the answer").toContain(text);
    });
    await withSpecRepo(async (repo) => {
      await recordRefusedRun(repo.root);
      const crashed = await specWrite(repo, "fake-crash", [crash], ["--ask"]);
      if (await refusedOffDarwin(crashed)) return;
      expect(output(crashed.result)).toContain("SPEC_WRITE_FAILED");

      const next = await specWrite(repo, "fake-next", [writer()], ["--ask"]);

      expect.soft((await next.fake.prompts())[0], "with no story, the writer gets the recorded problems").toContain(REFUSED);
    });
  }, 300_000);
});

describe("REQ-076/S-4 a question is asked only when no verdict and no round is left", () => {
  // One test for four cases: it is the last one the test budget of AC-5 allows. The soft assertions report each case.
  it("REQ-076/S-4/AC-5 a pause uses no round and no verdict, a refused breakdown is not asked, and a verdict judged again keeps the report", async () => {
    // A usage limit after the answer: the refusal is still to be judged again.
    await withSpecRepo(async (repo) => {
      await asCheckedBug(repo);
      const lines = [SECURITY_LINE, NO_PROBE_LINE];
      const items = [...REQUEST_ITEMS, ...LINE_ITEMS];
      await writeFile(join(repo.root, REQUEST), checkedBug(REQUEST_TEXT, ...lines));
      const rounds = [writer(checkedBug(WRITTEN_REQUEST, ...lines)), STORY_PASS, STORY_PASS, judges(items, "probe-line-true")];
      const first = await specWrite(repo, "fake-refused", rounds, ["--ask"]);
      if (await refusedOffDarwin(first)) return;
      expect(await questionsAsked(repo.root), output(first.result)).toHaveLength(1);
      await answer(repo.root, "The line is true: the page is not used yet.");
      const paused = await specWrite(repo, "fake-paused", [USAGE_LIMIT], ["--ask"]);
      expect(output(paused.result)).toContain("USAGE_LIMIT");

      const next = await specWrite(repo, "fake-next", [judges(items)], ["--ask"]);

      expect.soft(await next.fake.prompts(), "verifier runs after the pause").toHaveLength(1);
      expect.soft(await questionsAsked(repo.root), "questions after the pause").toHaveLength(1);
      expect.soft(next.result.code, output(next.result)).toBe(0);
    });

    // Two writer runs the usage limit refused: no correction run ever ran.
    await withSpecRepo(async (repo) => {
      await recordRefusedRun(repo.root);
      for (const name of ["fake-paused-1", "fake-paused-2"]) {
        const paused = await specWrite(repo, name, [USAGE_LIMIT], ["--ask"]);
        if (await refusedOffDarwin(paused)) return;
        expect(output(paused.result)).toContain("USAGE_LIMIT");
      }

      const next = await specWrite(repo, "fake-next", [writer()], ["--ask"]);

      expect.soft(await questionsAsked(repo.root), "questions after two paused writer runs").toEqual([]);
      expect.soft(await next.fake.prompts(), "writer runs after two paused ones").toHaveLength(1);
    });

    // No valid verdict on the breakdown: a refused breakdown blocks with its problems.
    await withSpecRepo(async (repo) => {
      const project = ".factory/project.yaml";
      await put(repo.root, project, `${PROJECT_FILES[project] ?? ""}gates:\n  verify: [breakdown, specs]\n`);
      await git(["commit", "-q", "-a", "-m", "verify breakdown and specs"], repo.root);
      await put(repo.root, BREAKDOWN, breakdownText());
      await put(repo.root, CHECKLIST, checklistText());

      const run = await specWrite(repo, "fake", [writer(), NO_VERDICT], ["--ask"]);

      if (await refusedOffDarwin(run)) return;
      expect(output(run.result)).toContain("VERDICT_INVALID");
      expect((await jsonLines(repo.root, GATES)).at(-1)?.["stage"]).toBe("breakdown");
      expect.soft(await questionsAsked(repo.root), "questions on the breakdown").toEqual([]);
      expect.soft(run.result.code, output(run.result)).toBe(1);
    });

    // A verdict judged again in the same command: the stories the writer wrote are still reported.
    await withSpecRepo(async (repo) => {
      await verifySpecs(repo.root);

      const run = await specWrite(repo, "fake", [writer(), NO_VERDICT, STORY_PASS, STORY_PASS, judges(REQUEST_ITEMS)]);

      if (await refusedOffDarwin(run)) return;
      expect(run.result.code, output(run.result)).toBe(0);
      expect.soft(output(run.result)).toContain("2 stories written");
    });
  }, 300_000);
});
