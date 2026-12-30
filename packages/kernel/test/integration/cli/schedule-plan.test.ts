import { chmod, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { withRunRepo } from "../../support/schedule-run.ts";
import { GATES, put, RUNS, STEPS, text } from "../../support/schedule-state.ts";
import { INTEGRATION_010, secondState, withWorldRepo } from "../../support/schedule-world.ts";
import { fx, git, REQ, type StoryRepo } from "../../support/story-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

const BACKLOG = ".factory/backlog.yaml";
const PROJECT = ".factory/project.yaml";
const RECORDS = [GATES, STEPS, RUNS];
const PLAN_LINE = /^\d+\. REQ-\d+ /;

const REQUEST_CHECKLIST = [
  "format: 1",
  "stage: specs",
  "target: REQ-010",
  "items:",
  "  - id: behaviour-described",
  "    state: covered",
  `    anchor: ${REQ}/stories/S-1.md#AC-1`,
  "",
].join("\n");

/** AC-5's repository: AC-4's at its second state without REQ-012, a request checklist for REQ-010, a backlog and a ceiling of 2. */
async function withPlanRepo(fn: (repo: StoryRepo) => Promise<void>): Promise<void> {
  await withWorldRepo(async (repo) => {
    await secondState(repo.root, ["REQ-010"]);
    // The branch has `main`: else the next command of REQ-010 is `fx request sync` (REQ-074/S-8).
    await git(["branch", "-f", INTEGRATION_010, "main"], repo.root);
    await put(repo.root, `${REQ}/checklists/specs.yaml`, REQUEST_CHECKLIST);
    await put(repo.root, BACKLOG, "format: 1\norder: [REQ-011, REQ-010]\n");
    await setCeiling(repo.root, 2);
    await fn(repo);
  }, false);
}

async function setCeiling(root: string, ceiling: number): Promise<void> {
  const project = (await text(root, PROJECT)).replace(/\nscheduler:\n {2}max_parallel: \d+\n/, "\n");
  await put(root, PROJECT, `${project}scheduler:\n  max_parallel: ${String(ceiling)}\n`);
}

async function records(root: string): Promise<(string | undefined)[]> {
  return Promise.all(RECORDS.map((path) => readFile(join(root, path), "utf8").catch(() => undefined)));
}

function lines(output: string): string[] {
  return output.split("\n").filter((line) => line !== "");
}

function output(result: RunResult): string {
  return `${result.stdout}${result.stderr}`;
}

interface PlanDocument {
  readonly entries: readonly Record<string, unknown>[];
  readonly start: readonly unknown[];
  readonly deviations: readonly unknown[];
  readonly delivered: readonly unknown[];
  readonly ignored: readonly unknown[];
  readonly problems: readonly unknown[];
}

describe("fx schedule plan", () => {
  it("REQ-033/S-8/AC-5 prints the plan in rank order, as JSON with --json, and writes no record", async () => {
    await withPlanRepo(async ({ root }) => {
      const before = await records(root);

      const human = await fx(["schedule", "plan"], root);
      expect(human.code, output(human)).toBe(0);
      const printed = lines(human.stdout);
      expect(printed).toContain("1. REQ-011 specs start -> fx gate specs REQ-011/S-1");
      expect(printed).toContain("2. REQ-010 specs start -> fx gate specs REQ-010");
      expect(printed.filter((line) => line.startsWith("deviations:") || line.startsWith("delivered:") || line.startsWith("ignored"))).toEqual([]);

      const json = await fx(["--json", "schedule", "plan"], root);
      expect(json.code, output(json)).toBe(0);
      expect(json.stderr).toBe("");
      const doc = JSON.parse(json.stdout) as PlanDocument;
      expect(doc.entries.map((entry) => entry["request"])).toEqual(["REQ-011", "REQ-010"]);
      expect(doc.entries.map((entry) => entry["groups"])).toEqual([[["S-1"]], [["S-1"], ["S-2"]]]);
      expect(doc.start).toHaveLength(2);
      expect(doc.deviations).toEqual([]);
      expect(doc.delivered).toEqual([]);
      expect(doc.ignored).toEqual([]);
      expect(doc.problems).toEqual([]);

      await rm(join(root, BACKLOG));
      const unlisted = await fx(["schedule", "plan"], root);
      expect(unlisted.code, output(unlisted)).toBe(0);
      const third = lines(unlisted.stdout);
      expect(third).toContain("1. REQ-010 specs start -> fx gate specs REQ-010");
      expect(third.filter((line) => PLAN_LINE.test(line) && line.includes("REQ-011"))).toEqual([]);
      expect(third).toContain("ignored (no records): REQ-011");

      expect(await records(root)).toEqual(before);
    });
  });

  it("REQ-033/S-8/AC-5 a bad backlog or ceiling prints the problem and no plan, and a stray argument is a usage error", async () => {
    await withPlanRepo(async ({ root }) => {
      const before = await records(root);

      await put(root, BACKLOG, "format: 1\norder: [REQ-099]\n");
      const unknown = await fx(["schedule", "plan"], root);
      expect(unknown.code, output(unknown)).toBe(1);
      const fourth = lines(output(unknown));
      expect(fourth.some((line) => line.startsWith(`${BACKLOG}:1 BACKLOG_UNKNOWN_REQUEST`)), output(unknown)).toBe(true);
      expect(fourth.filter((line) => PLAN_LINE.test(line))).toEqual([]);

      await rm(join(root, BACKLOG));
      await setCeiling(root, 0);
      const ceiling = await fx(["schedule", "plan"], root);
      expect(ceiling.code, output(ceiling)).toBe(1);
      expect(output(ceiling)).toContain("SCHEDULER_CONFIG_INVALID");
      expect(lines(output(ceiling)).filter((line) => PLAN_LINE.test(line))).toEqual([]);

      await setCeiling(root, 2);
      const usage = await fx(["schedule", "plan", "--open-pr", "extra"], root);
      expect(usage.code, output(usage)).toBe(2);

      expect(await records(root)).toEqual(before);
    });
  });

  it("REQ-033/S-8/AC-5 a backlog that cannot be read is a problem, not an absent backlog", async () => {
    await withWorldRepo(async ({ root }) => {
      const path = join(root, BACKLOG);
      await put(root, BACKLOG, "format: 1\nafter: { REQ-010: [REQ-011] }\n");
      const readable = await fx(["schedule", "plan"], root);
      expect(readable.code, output(readable)).toBe(0);
      expect(lines(readable.stdout)).toContain("1. REQ-010 build wait: after REQ-011 (ignored)");

      await chmod(path, 0o000);
      try {
        const unreadable = await fx(["schedule", "plan"], root);
        expect(unreadable.code, output(unreadable)).toBe(1);
        expect(lines(output(unreadable)).filter((line) => PLAN_LINE.test(line))).toEqual([]);
        expect(output(unreadable)).toContain(BACKLOG);
      } finally {
        await chmod(path, 0o644);
      }
    }, false);
  });
});

/** Puts `request` in `wave`, with `predicted` as the file of its story S-1 when given, and gates the story again. */
async function inWave(root: string, request: string, wave: string, predicted?: string): Promise<void> {
  const folder = `.factory/requests/${request}`;
  await put(root, `${folder}/request.md`, (await text(root, `${folder}/request.md`)).replace("wave: W0", `wave: ${wave}`));
  if (predicted !== undefined) {
    const story = await text(root, `${folder}/stories/S-1.md`);
    await put(root, `${folder}/stories/S-1.md`, story.replace(`packages/kernel/src/${request.toLowerCase()}.ts`, predicted));
  }
  const gate = await fx(["gate", "specs", `${request}/S-1`], root);
  expect(gate.code, output(gate)).toBe(0);
}

describe("fx schedule plan of requests of different stages and waves", () => {
  it("REQ-083/S-3/AC-2 starts each request that shares no file, whatever its stage and wave, and the one that shares a file waits for it", async () => {
    await withRunRepo(
      async ({ root }) => {
        await inWave(root, "REQ-011", "W3");
        await inWave(root, "REQ-013", "W4");
        await inWave(root, "REQ-014", "W3", "packages/kernel/src/req-011.ts");
        // The story of REQ-012 changed since its gate: its next stage is specs.
        const story = ".factory/requests/REQ-012/stories/S-1.md";
        await put(root, story, (await text(root, story)).replace("Area.\n", "Area, rounded.\n"));
        await put(root, BACKLOG, "format: 1\norder: [REQ-011, REQ-012, REQ-013, REQ-014, REQ-010]\n");

        const plan = await fx(["schedule", "plan"], root);

        expect(plan.code, output(plan)).toBe(0);
        expect(lines(plan.stdout).filter((line) => PLAN_LINE.test(line)).slice(0, 4)).toEqual([
          "1. REQ-011 build start -> fx request run REQ-011",
          "2. REQ-012 specs start -> fx gate specs REQ-012/S-1",
          "3. REQ-013 build start -> fx request run REQ-013",
          "4. REQ-014 build wait: overlap REQ-011 (packages/kernel/src/req-011.ts)",
        ]);
      },
      { others: ["REQ-011", "REQ-012", "REQ-013", "REQ-014"], ceiling: 4 },
    );
  });
});
