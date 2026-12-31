import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fx, STEPS } from "../../support/story-repo.ts";

const TIMES = ".factory/state/times.jsonl";
const MINUTE = 60_000;

/** Four landed stories with their awake minutes, and the day of their landing. */
const STORIES = [
  { target: "REQ-010/S-1", day: "2026-11-20", minutes: 31 },
  { target: "REQ-010/S-2", day: "2026-11-25", minutes: 43 },
  { target: "REQ-010/S-3", day: "2026-12-02", minutes: 67 },
  { target: "REQ-010/S-4", day: "2026-12-03", minutes: 89 },
];

/** A factory folder with the records of `STORIES`, and one landed story with no time record. */
async function withTimes(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "fx-times-"));
  try {
    await mkdir(join(dir, ".factory"), { recursive: true });
    await writeFile(join(dir, ".factory", "project.yaml"), "format: 1\ncomponents:\n  kernel: {}\n");
    for (const { target, day, minutes } of STORIES) {
      const line = { at: `${day}T10:00:00.000Z`, level: "L0", target };
      await appendLine(dir, TIMES, { ...line, step: "red", ok: true, wall_ms: (minutes - 10) * MINUTE, asleep_ms: 0, agents_ms: 11 * MINUTE, checks_ms: 5 * MINUTE });
      await appendLine(dir, TIMES, { ...line, step: "land", ok: true, wall_ms: 15 * MINUTE, asleep_ms: 5 * MINUTE, agents_ms: 0, checks_ms: 7 * MINUTE });
      await appendLine(dir, STEPS, { ...line, step: "landed" });
    }
    await appendLine(dir, STEPS, { at: "2026-12-04T10:00:00.000Z", level: "L0", target: "REQ-010/S-5", step: "landed" });
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("REQ-081/S-3 the fx runs times command", () => {
  it("REQ-081/S-3/AC-5 prints the stories and the two groups, as text and as JSON, without an actor", async () => {
    await withTimes(async (dir) => {
      const text = await fx(["runs", "times", "--since", "2026-12-01"], dir, { FX_ACTOR: "" });
      expect(text.code, text.stdout + text.stderr).toBe(0);
      const lines = text.stdout.split("\n");
      for (const { target, minutes } of STORIES) {
        const own = lines.filter((line) => line.includes(target));
        expect(own, target).toHaveLength(1);
        expect(own[0]).toMatch(new RegExp(`\\b${String(minutes)}\\b`));
      }
      for (const group of ["before", "since"]) expect(lines.some((line) => new RegExp(`^\\s*${group}\\b`).test(line)), group).toBe(true);

      const json = await fx(["--json", "runs", "times", "--since", "2026-12-01"], dir, { FX_ACTOR: "" });
      expect(json.code, json.stdout + json.stderr).toBe(0);
      const report = JSON.parse(json.stdout) as { stories: { target: string }[]; steps: { step: string }[]; groups: { name: string; count: number }[]; not_measured: number };
      expect(report.stories.map(({ target }) => target)).toEqual(expect.arrayContaining(STORIES.map(({ target }) => target)));
      expect(report.steps.map(({ step }) => step).sort()).toEqual(["land", "red"]);
      expect(report.groups.map(({ name, count }) => [name, count])).toEqual([["before", 2], ["since", 2]]);
      expect(report.not_measured).toBe(1);
    });
  });

  it("REQ-081/S-3/AC-5 canary: a date that is not one is refused with the usage line", async () => {
    await withTimes(async (dir) => {
      const result = await fx(["runs", "times", "--since", "tomorrow"], dir);
      expect(result.code).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.stderr).toMatch(/usage: [^]*fx runs times/);
    });
  });
});
