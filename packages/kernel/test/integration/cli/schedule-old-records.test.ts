// needs-macos (fails on Linux): it runs agents
import { describe, expect, it } from "vitest";
import { withNewBug } from "../../support/new-request.ts";
import { age, GATES, RUNS, scheduleRecords, STEPS } from "../../support/schedule-run.ts";
import { tableEnv } from "../../support/signals.ts";
import { fx, jsonLines } from "../../support/story-repo.ts";

describe("REQ-081/S-4 fx schedule run on records older than the deferral", () => {
  it("REQ-081/S-4/AC-1 starts the next stage at once and prints no deferred line", async () => {
    await withNewBug(async ({ root, id, fake }) => {
      const breakdown = await fx(["spec", "breakdown", id, "--ask"], root, fake.env);
      expect(breakdown.code, breakdown.stdout + breakdown.stderr).toBe(0);
      for (const path of [GATES, STEPS, RUNS]) await age(root, path);
      // The request has records that would defer it, were they young.
      for (const path of [STEPS, RUNS]) expect((await jsonLines(root, path)).map((record) => record["target"]), path).toContain(id);

      const result = await fx(["schedule", "run", "--max-starts", "1"], root, { ...tableEnv(), ...fake.env });

      const printed = result.stdout + result.stderr;
      expect(printed.split("\n").filter((line) => /^(?:started|ended|deferred) /.test(line)), printed).toEqual([
        `started ${id} architecture: fx spec architect ${id}`,
        `ended ${id} architecture: done`,
      ]);
      expect((await scheduleRecords(root)).map((record) => [record["step"], record["command"]])).toEqual([
        ["scheduled", ["spec", "architect", id]],
        ["schedule_ended", ["spec", "architect", id]],
      ]);
    });
  });
});
