import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { releaseLease } from "../../../src/loop/schedule-lock.ts";
import { DARWIN, exists, type Lease } from "../../support/schedule-lease.ts";
import { deadPid, leaseByHand, lines, liveLease, output, TOKEN_ENV } from "../../support/schedule-guard.ts";
import { fx, git, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const RUNNING = "SCHEDULER_RUNNING";
const UNSAFE = "SCHEDULE_LOCK_UNSAFE";

async function fileOrNone(root: string, path: string): Promise<string | undefined> {
  return readFile(join(root, path), "utf8").catch(() => undefined);
}

/** Nothing of a story start: no story branch, no worktree, `steps.jsonl` as it was. */
async function expectNotStarted({ root, worktrees }: StoryRepo, stepsBefore: string | undefined): Promise<void> {
  expect(await git(["branch", "--list", "fx/*"], root)).toBe("");
  expect(await exists(join(worktrees, "REQ-010-S-1"))).toBe(false);
  expect(await fileOrNone(root, STEPS)).toBe(stepsBefore);
}

describe("the guard beside a live scheduler", () => {
  it("REQ-033/S-6/AC-2 a stage command refuses beside a live lease, runs with the lease's token, and runs beside a stale one", async () => {
    await withStoryRepo(async (repo) => {
      const { root, worktrees } = repo;
      const code = DARWIN ? RUNNING : UNSAFE;
      let lease: Lease | undefined;
      if (DARWIN) lease = await liveLease(root);
      else await leaseByHand(root, process.pid);
      try {
        const stepsBefore = await fileOrNone(root, STEPS);
        const gatesBefore = await fileOrNone(root, GATES);

        const start = await fx(["story", "start", TARGET], root);
        expect(start.code, output(start)).toBe(1);
        expect(output(start)).toContain(code);
        await expectNotStarted(repo, stepsBefore);

        const gate = await fx(["gate", "specs", TARGET], root);
        expect(gate.code, output(gate)).toBe(1);
        expect(output(gate)).toContain(code);
        expect(await fileOrNone(root, GATES)).toBe(gatesBefore);

        const json = await fx(["--json", "story", "start", TARGET], root);
        expect(json.code, output(json)).toBe(1);
        const doc = JSON.parse(json.stdout) as { problems: { code: string }[] };
        expect(Object.keys(doc)).toEqual(["problems"]);
        expect(doc.problems.map((problem) => problem.code)).toEqual(DARWIN ? [RUNNING] : [UNSAFE]);
        await expectNotStarted(repo, stepsBefore);

        for (const args of [["story", "status", TARGET], ["gate", "status", TARGET], ["schedule", "status"]]) {
          const reading = await fx(args, root);
          expect(output(reading), args.join(" ")).not.toContain(RUNNING);
          expect(output(reading), args.join(" ")).not.toContain(UNSAFE);
        }

        if (DARWIN && lease !== undefined) {
          const human = lines(start.stderr).find((line) => line.startsWith(RUNNING));
          expect(human).toBe(
            `${RUNNING} a scheduler is running (pid ${String(process.pid)}, since ${lease.startedAt}) and owns the main checkout: stop it with fx schedule stop, or run this through it`,
          );
          const scheduled = await fx(["story", "start", TARGET], root, { [TOKEN_ENV]: lease.token });
          expect(scheduled.code, output(scheduled)).toBe(0);
          expect(await exists(join(worktrees, "REQ-010-S-1"))).toBe(true);
        }
      } finally {
        if (lease !== undefined) await releaseLease(root, lease);
      }

      // The owner is dead: the lease is stale, which macOS can tell and the other platforms cannot.
      await leaseByHand(root, await deadPid());
      const stepsBefore = await fileOrNone(root, STEPS);
      const stale = await fx(["story", "start", TARGET], root);
      if (DARWIN) {
        expect(stale.code, output(stale)).toBe(0);
        expect(output(stale)).not.toContain(RUNNING);
        expect(await exists(join(worktrees, "REQ-010-S-1"))).toBe(true);
      } else {
        expect(stale.code, output(stale)).toBe(1);
        expect(output(stale)).toContain(UNSAFE);
        await expectNotStarted(repo, stepsBefore);
      }
    });
  });

});
