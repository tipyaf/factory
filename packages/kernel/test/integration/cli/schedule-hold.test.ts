import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exists, LEASE, STOP } from "../../support/schedule-lease.ts";
import { lines, output } from "../../support/schedule-guard.ts";
import { CHILDREN } from "../../support/schedule-run.ts";
import { stepLine } from "../../support/schedule-state.ts";
import { appendLine, fx, git, jsonLines, STEPS, withStoryRepo } from "../../support/story-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

const REASON = "wait for the review";
const HELD_IN_PLAN = /^\d+\. REQ-010 .*wait: .*\bheld\b/;

async function controlRecords(root: string, step: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["step"] === step);
}

function printed(result: RunResult): string[] {
  return lines(output(result));
}

async function stepsText(root: string): Promise<string | undefined> {
  return readFile(join(root, STEPS), "utf8").catch(() => undefined);
}

describe("fx schedule hold and resume", () => {
  it("REQ-033/S-6/AC-4 hold and resume append one record each, by the git user, and the plan reads them", async () => {
    await withStoryRepo(async ({ root }) => {
      const first = await fx(["schedule", "hold", "REQ-010", "--reason", REASON], root);
      expect(first.code, output(first)).toBe(0);
      expect(printed(first)).toContain("held REQ-010");
      const held = await controlRecords(root, "schedule_held");
      expect(held).toHaveLength(1);
      expect(held[0]?.["target"]).toBe("REQ-010");
      expect(held[0]?.["by"]).toBe("Ada");
      expect(held[0]?.["reason"]).toBe(REASON);
      expect(Number.isNaN(Date.parse(String(held[0]?.["at"])))).toBe(false);
      expect(typeof held[0]?.["level"]).toBe("string");

      const again = await fx(["schedule", "hold", "REQ-010", "--reason", REASON], root);
      expect(again.code, output(again)).toBe(0);
      expect(printed(again)).toContain("REQ-010 is already held");
      expect(await controlRecords(root, "schedule_held")).toHaveLength(1);

      const heldPlan = await fx(["schedule", "plan"], root);
      expect(heldPlan.code, output(heldPlan)).toBe(0);
      expect(lines(heldPlan.stdout).filter((line) => HELD_IN_PLAN.test(line)), heldPlan.stdout).toHaveLength(1);

      const resumed = await fx(["schedule", "resume", "REQ-010"], root);
      expect(resumed.code, output(resumed)).toBe(0);
      expect(printed(resumed)).toContain("resumed REQ-010");
      const records = await controlRecords(root, "schedule_resumed");
      expect(records).toHaveLength(1);
      expect(records[0]?.["target"]).toBe("REQ-010");
      expect(records[0]?.["by"]).toBe("Ada");

      const resumedAgain = await fx(["schedule", "resume", "REQ-010"], root);
      expect(resumedAgain.code, output(resumedAgain)).toBe(0);
      expect(printed(resumedAgain)).toContain("REQ-010 is neither held nor blocked");
      expect(await controlRecords(root, "schedule_resumed")).toHaveLength(1);

      const freePlan = await fx(["schedule", "plan"], root);
      expect(freePlan.code, output(freePlan)).toBe(0);
      expect(lines(freePlan.stdout).filter((line) => HELD_IN_PLAN.test(line)), freePlan.stdout).toEqual([]);
      expect(lines(freePlan.stdout).some((line) => /^\d+\. REQ-010 /.test(line)), freePlan.stdout).toBe(true);
    });
  });

  it("REQ-033/S-6/AC-4 --json prints one document, and an empty git user name is recorded as unknown", async () => {
    await withStoryRepo(async ({ root }) => {
      const hold = await fx(["--json", "schedule", "hold", "REQ-010"], root);
      expect(hold.code, output(hold)).toBe(0);
      expect(JSON.parse(hold.stdout)).toEqual({ request: "REQ-010", changed: true, by: "Ada", problems: [] });

      const resume = await fx(["--json", "schedule", "resume", "REQ-010"], root);
      expect(resume.code, output(resume)).toBe(0);
      expect(JSON.parse(resume.stdout)).toEqual({ request: "REQ-010", changed: true, by: "Ada", problems: [] });

      const again = await fx(["--json", "schedule", "resume", "REQ-010"], root);
      expect(again.code, output(again)).toBe(0);
      expect(JSON.parse(again.stdout)).toEqual({ request: "REQ-010", changed: false, problems: [] });

      await git(["config", "user.name", ""], root);
      const nameless = await fx(["schedule", "hold", "REQ-010"], root);
      expect(nameless.code, output(nameless)).toBe(0);
      const held = await controlRecords(root, "schedule_held");
      expect(held).toHaveLength(2);
      expect(held[1]?.["by"]).toBe("unknown");
      expect(held[1]).not.toHaveProperty("reason");
    });
  });

  it("REQ-033/S-6/AC-4 resume clears a block of a failed stage, and appends nothing after a stage that is done", async () => {
    await withStoryRepo(async ({ root }) => {
      await appendLine(root, STEPS, stepLine("REQ-010", "schedule_ended", { stage: "build", reason: "failed", exit: 1 }));
      const failed = await fx(["schedule", "resume", "REQ-010"], root);
      expect(failed.code, output(failed)).toBe(0);
      expect(printed(failed)).toContain("resumed REQ-010");
      expect(await controlRecords(root, "schedule_resumed")).toHaveLength(1);

      await appendLine(root, STEPS, stepLine("REQ-010", "schedule_ended", { stage: "build", reason: "done", exit: 0 }));
      const done = await fx(["schedule", "resume", "REQ-010"], root);
      expect(done.code, output(done)).toBe(0);
      expect(printed(done)).toContain("REQ-010 is neither held nor blocked");
      expect(await controlRecords(root, "schedule_resumed")).toHaveLength(1);
    });
  });
});

describe("fx schedule inside an agent run", () => {
  it("REQ-033/S-6/AC-5 the writing subcommands refuse under FX_AGENT_RUN before reading their arguments, and a bad ID is a usage error", async () => {
    await withStoryRepo(async ({ root }) => {
      const before = await stepsText(root);
      const agent = { FX_AGENT_RUN: "1" };
      const writing: readonly (readonly string[])[] = [["hold", "REQ-010"], ["resume", "REQ-010"], ["stop"], ["run"], ["hold"]];
      for (const args of writing) {
        const result = await fx(["schedule", ...args], root, agent);
        expect(result.code, `${args.join(" ")}: ${output(result)}`).toBe(1);
        expect(output(result), args.join(" ")).toContain("SCHEDULE_AGENT_RUN");
      }
      const hold = await fx(["schedule", "hold", "REQ-010"], root, agent);
      expect(output(hold)).toContain("fx schedule hold cannot run inside an agent run");

      const empty = await fx(["schedule", "hold", "REQ-010"], root, { FX_AGENT_RUN: "" });
      expect(empty.code, output(empty)).toBe(1);
      expect(output(empty)).toContain("SCHEDULE_AGENT_RUN");

      expect(await stepsText(root)).toBe(before);
      for (const path of [STOP, LEASE, CHILDREN]) expect(await exists(join(root, path)), path).toBe(false);

      for (const args of [["plan"], ["status"]]) {
        const reading = await fx(["schedule", ...args], root, agent);
        expect(reading.code, `${args.join(" ")}: ${output(reading)}`).toBe(0);
        expect(output(reading)).not.toContain("SCHEDULE_AGENT_RUN");
      }

      for (const args of [["hold", "REQ-999"], ["hold"], ["resume", "REQ-999"]]) {
        const usage = await fx(["schedule", ...args], root);
        expect(usage.code, `${args.join(" ")}: ${output(usage)}`).toBe(2);
        expect(usage.stderr, args.join(" ")).toContain("fx schedule hold");
        expect(output(usage)).not.toContain("unknown command");
      }
      expect(await stepsText(root)).toBe(before);
    });
  });
});
