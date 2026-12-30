import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { runAgentOnce } from "../../../src/engine/claude-code-run.ts";
import { handleQuestion } from "../../../src/loop/question.ts";
import { withQuestionsLock } from "../../../src/state/questions-lock.ts";
import { QUESTIONS_HOLDER, startHolder } from "../../support/holder-process.ts";
import { put, withLinkRepo } from "../../support/link-repo.ts";
import { appendLine, fakeClaude, jsonLines, SUCCESS_OUTPUT, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const RUNS = ".factory/state/runs.jsonl";
const RAW = ".factory/state/raw";
const QUESTIONS = ".factory/state/questions.jsonl";
const LOCK = ".factory/state/questions.lock";

const saved = { ...process.env };

afterEach(() => {
  for (const key of ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE"]) {
    if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = saved[key];
  }
});

/** A run ID stamped in the future: the next one has the same stamp and the counter after it. */
const runId = (count: number): string => `run-20990101T000000000Z-000${String(count)}`;

/** Runs an agent while the raw files of the next `taken` IDs are there, and expects the ID after them. */
async function expectNextFree(taken: number): Promise<void> {
  await withStoryRepo(async ({ root }) => {
    await appendLine(root, RUNS, { at: "2026-01-01T00:00:00.000Z", run_id: runId(0), target: "REQ-011/S-1", agent: "developer", step: "green", attempt: 1, status: "success", cost_usd: 0 });
    await mkdir(join(root, RAW), { recursive: true });
    const others = Array.from({ length: taken }, (_, index) => join(root, RAW, `${runId(index + 1)}.jsonl`));
    for (const path of others) await writeFile(path, "other");
    const fake = await fakeClaude(join(root, "..", "fake"), [{}]);
    Object.assign(process.env, fake.env);

    const result = await runAgentOnce({
      agent: "test-author",
      playbook: "You write tests.",
      prompt: "Write the tests.",
      writablePaths: ["packages/kernel/test/**"],
      readOnlyPaths: [],
      target: TARGET,
      step: "red",
      attempt: 1,
      root,
      workdir: root,
    });

    const id = runId(taken + 1);
    for (const path of others) expect(await readFile(path, "utf8"), path).toBe("other");
    expect(result).toMatchObject({ ok: true, runId: id });
    expect(await readFile(join(root, RAW, `${id}.jsonl`), "utf8")).toBe(await readFile(SUCCESS_OUTPUT, "utf8"));
    const records = (await jsonLines(root, RUNS)).slice(1);
    expect(records.map((record) => [record["run_id"], record["raw_ref"]])).toEqual([[id, `${RAW}/${id}.jsonl`]]);
  });
}

describe("REQ-083/S-1 the raw output of a run", () => {
  it("REQ-083/S-1/AC-2 a run that finds its raw file taken takes the next ID and leaves the file", async () => {
    await expectNextFree(1);
  });

  it("REQ-083/S-1/AC-2 a run goes on past several raw files that are taken", async () => {
    await expectNextFree(3);
  });
});

describe("REQ-083/S-1 the lock of the questions", () => {
  it("REQ-083/S-1/AC-3 a developer's question waits for the writer of another and takes the ID after it", async () => {
    await withLinkRepo(async ({ root, worktree, context }) => {
      const question = "Should half round down?";
      await put(worktree, ".fx/question.yaml", `format: 1\nquestion: ${question}\nblocks: The rounding is not known.\nrecommended: Round down.\nwhy: The story does not say it.\n`);
      const holder = await startHolder(QUESTIONS_HOLDER, [root, "append"]);
      try {
        const handled = await handleQuestion(context, () => "2026-01-01T00:00:00.000Z", "developer");
        expect(handled.invalid).toBeUndefined();
        expect(handled.stop).toHaveLength(1);
        await holder.ended;
      } finally {
        await holder.kill();
      }
      const asked = (await jsonLines(root, QUESTIONS)).map((record) => [record["id"], record["question"]]);
      expect(asked).toEqual([["Q-1", "The other one?"], ["Q-2", question]]);
    });
  });

  it("REQ-083/S-1/AC-4 the next command takes the lock of a killed one within 5 seconds, and still waits for a folder with no mark", async () => {
    await withLinkRepo(async ({ root }) => {
      const lock = join(root, LOCK);
      await (await startHolder(QUESTIONS_HOLDER, [root, "hold"])).kill();
      expect(existsSync(lock)).toBe(true);
      const start = Date.now();
      expect(await withQuestionsLock(root, () => Promise.resolve(existsSync(lock)))).toBe(true);
      expect(Date.now() - start).toBeLessThan(5000);
      expect(existsSync(lock)).toBe(false);

      // Killed while the folder is not there: its mark alone is left, and the next holder takes it away.
      await (await startHolder(QUESTIONS_HOLDER, [root, "hold"])).kill();
      await rm(lock, { recursive: true });
      await withQuestionsLock(root, () => Promise.resolve());
      expect(existsSync(lock)).toBe(false);

      // So the folder of another holder, with no mark, is not removed.
      await mkdir(lock);
      let inside = false;
      const waiting = withQuestionsLock(root, () => {
        inside = true;
        return Promise.resolve();
      });
      await sleep(600);
      expect([inside, existsSync(lock)]).toEqual([false, true]);
      await rm(lock, { recursive: true });
      await waiting;
      expect([inside, existsSync(lock)]).toEqual([true, false]);
    });
  });

  it("REQ-083/S-1/AC-4 commands that find the lock of a killed one at once hold it one after the other", async () => {
    await withLinkRepo(async ({ root }) => {
      await (await startHolder(QUESTIONS_HOLDER, [root, "hold"])).kill();
      let inside = 0;
      const seen: number[] = [];
      await Promise.all(
        Array.from({ length: 4 }, () =>
          withQuestionsLock(root, async () => {
            inside += 1;
            seen.push(inside);
            await sleep(50);
            inside -= 1;
          }),
        ),
      );
      expect(seen).toEqual([1, 1, 1, 1]);
      expect(existsSync(join(root, LOCK))).toBe(false);
    });
  });

  it("REQ-083/S-1/AC-3 a developer's question is not lost when the lock stays held past the wait", async () => {
    await withLinkRepo(async ({ root, worktree, context }) => {
      const question = "Should half round down?";
      await put(worktree, ".fx/question.yaml", `format: 1\nquestion: ${question}\nblocks: The rounding is not known.\nrecommended: Round down.\nwhy: The story does not say it.\n`);
      const handle = (): Promise<unknown> => handleQuestion(context, () => "2026-01-01T00:00:00.000Z", "developer");
      const lock = join(root, LOCK);
      await mkdir(lock, { recursive: true });
      // The wait ends with a problem, thrown or not: what counts is what the next command finds.
      await handle().catch(() => undefined);
      expect(existsSync(lock)).toBe(true);
      await rm(lock, { recursive: true });

      await handle();
      const asked = (await jsonLines(root, QUESTIONS)).map((record) => [record["id"], record["question"]]);
      expect(asked).toEqual([["Q-1", question]]);
    });
  });

  it("REQ-083/S-1/AC-4 a command of another factory root of the checkout does not keep the lock of a killed one held", async () => {
    await withLinkRepo(async ({ root }) => {
      const [a, b] = [join(root, "a"), join(root, "b")];
      for (const folder of [a, b]) await mkdir(join(folder, ".factory", "state"), { recursive: true });
      await (await startHolder(QUESTIONS_HOLDER, [a, "hold"])).kill();
      expect(existsSync(join(a, LOCK))).toBe(true);
      await withQuestionsLock(b, () => Promise.resolve());

      const start = Date.now();
      const taken = await withQuestionsLock(a, () => Promise.resolve("taken")).catch((error: unknown) => String(error));
      expect(taken).toBe("taken");
      expect(Date.now() - start).toBeLessThan(5000);
      expect(existsSync(join(a, LOCK))).toBe(false);
    });
  });
});
