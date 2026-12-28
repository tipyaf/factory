import { spawn } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { step } from "../../support/status-facts.ts";
import { alive, endWithin, heldGit, leftAfter, Processes, until, withProcesses } from "../../support/signals.ts";
import { addOrigin, line, LOCAL, MAIN_STEPS, T_STARTED, withStatusRepo } from "../../support/status-repo.ts";
import { git, stateFiles, STEPS } from "../../support/story-repo.ts";

const QUESTIONS = ".factory/state/questions.jsonl";

describe("REQ-074/S-2 a signal to a command that waits on git", () => {
  it("REQ-074/S-2/AC-5 fx status ends by SIGTERM with the git it waits on, and prints no stack trace", async () => {
    await withStatusRepo(async ({ parent, root }) => {
      await withProcesses(async (processes) => {
        const held = await heldGit(join(parent, "held-git"));
        const fx = processes.start(["status"], root, held.env);
        processes.add(...(await until("a held git", held.pids)));

        const sent = fx.signal("SIGTERM");
        const end = await endWithin(fx, sent, 2000);
        const all = (await held.pids()) ?? [];
        processes.add(...all);

        expect(end).toMatchObject({ code: null, signal: "SIGTERM" });
        expect(await leftAfter(all, sent, 2000), "the held git and its sleep").toEqual([]);
        expect(fx.output()).not.toMatch(/^\s+at /m);
      });
    });
  });

  it("REQ-074/S-2/AC-6 fx state sync stopped while git show HEAD:<record file> is held removes and changes no record file", async () => {
    await withStatusRepo(async (repo) => {
      await addOrigin(repo, MAIN_STEPS + line(step(T_STARTED, `${LOCAL}/S-1`, "started")));
      // A record that only this checkout has.
      await appendFile(join(repo.root, STEPS), line(step(T_STARTED, `${LOCAL}/S-2`, "started")));
      const before = await stateFiles(repo.root);
      const head = await git(["rev-parse", "HEAD"], repo.root);
      await withProcesses(async (processes) => {
        const held = await heldGit(join(repo.parent, "held-git"), `HEAD:${STEPS}`);
        const fx = processes.start(["state", "sync"], repo.root, held.env);
        const pids = await until("the held git show", held.pids);
        processes.add(...pids);

        const sent = fx.signal("SIGTERM");
        const end = await endWithin(fx, sent, 8000);

        expect(end).toMatchObject({ code: null, signal: "SIGTERM" });
        expect(await leftAfter(pids, sent, 8000), "the held git and its sleep").toEqual([]);
        expect(await stateFiles(repo.root)).toEqual(before);
        expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(head);
      });
    });
  });

  it("REQ-074/S-2/AC-6 fx state sync stopped at a later record file keeps the record files that only this checkout has", async () => {
    await withStatusRepo(async (repo) => {
      await addOrigin(repo, MAIN_STEPS);
      // A record file that is not on HEAD: the sync handles it before the one that is held.
      await appendFile(join(repo.root, QUESTIONS), line({ record: "answer", at: T_STARTED, level: "L1", id: "Q-1", by: "user", text: "yes" }));
      await appendFile(join(repo.root, STEPS), line(step(T_STARTED, `${LOCAL}/S-2`, "started")));
      const before = await stateFiles(repo.root);
      await withProcesses(async (processes) => {
        const held = await heldGit(join(repo.parent, "held-git"), `HEAD:${STEPS}`);
        const fx = processes.start(["state", "sync"], repo.root, held.env);
        const pids = await until("the held git show", held.pids);
        processes.add(...pids);

        const sent = fx.signal("SIGTERM");
        const end = await endWithin(fx, sent, 8000);

        expect(end).toMatchObject({ code: null, signal: "SIGTERM" });
        expect(await leftAfter(pids, sent, 8000), "the held git and its sleep").toEqual([]);
        expect(await stateFiles(repo.root), "the record files after the stop").toEqual(before);
      });
    });
  });
});

describe("REQ-074/S-2 the cleanup of a test", () => {
  it("REQ-074/S-2 the cleanup ends a process that it added, and leaves alone a pid that has another start by then", async () => {
    const sleeper = spawn("sleep", ["30"], { detached: true, stdio: "ignore" });
    const pid = sleeper.pid ?? 0;
    expect(pid).toBeGreaterThan(0);
    try {
      let start = "first";
      const reused = new Processes(() => Promise.resolve([{ pid, start }]));
      reused.add(pid);
      start = "second";
      await reused.end();
      expect(alive(pid), "another process under the same pid").toBe(true);

      const own = new Processes();
      own.add(pid);
      await own.end();
      expect(alive(pid), "the process that was added").toBe(false);
    } finally {
      sleeper.kill("SIGKILL");
    }
  });
});
