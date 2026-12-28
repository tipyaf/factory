import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { step } from "../../support/status-facts.ts";
import { endWithin, heldGit, leftAfter, until, withProcesses } from "../../support/signals.ts";
import { addOrigin, line, LOCAL, MAIN_STEPS, T_STARTED, withStatusRepo } from "../../support/status-repo.ts";
import { git, stateFiles, STEPS } from "../../support/story-repo.ts";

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
});
