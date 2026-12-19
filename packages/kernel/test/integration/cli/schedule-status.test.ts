import { access } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addOtherRequest, appendRaw, GATES, put, RUNS, STEPS, text } from "../../support/schedule-state.ts";
import { fx, git, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

const REQ_010_LINES = [
  "REQ-010: build open -> fx request run REQ-010",
  "  stages: design=skipped breakdown=skipped architecture=skipped specs=skipped build=open acceptance=open pr=open",
];
const REQ_011_LINE = "REQ-011: design open -> waiting for the person: design session";

/** AC-5's repository: AC-1's, plus REQ-011 made of a `request.md`, and a `drafts` folder that is not a request. */
async function withScheduleRepo(fn: (repo: StoryRepo) => Promise<void>): Promise<void> {
  await withStoryRepo(async (repo) => {
    await addOtherRequest(repo.root);
    await put(repo.root, ".factory/requests/drafts/request.md", "---\nformat: 1\nid: drafts\n---\n## Need\nNothing.\n");
    await fn(repo);
  });
}

function lines(output: string): string[] {
  return output.split("\n").filter((line) => line !== "");
}

function output(result: RunResult): string {
  return `${result.stdout}${result.stderr}`;
}

async function exists(root: string, path: string): Promise<boolean> {
  return access(join(root, path)).then(
    () => true,
    () => false,
  );
}

interface ScheduleDocument {
  readonly requests: readonly Record<string, unknown>[];
  readonly problems: readonly Record<string, unknown>[];
}

async function expectUsageError(args: readonly string[]): Promise<void> {
  await withScheduleRepo(async ({ root }) => {
    const result = await fx(["schedule", ...args], root);
    expect(result.code, output(result)).toBe(2);
    expect(result.stderr).toContain("fx schedule status");
    expect(result.stderr).not.toContain("unknown command");
  });
}

describe("fx schedule status", () => {
  it("REQ-033/S-7/AC-5 prints the standing of every request in number order, or of the one named", async () => {
    await withScheduleRepo(async ({ root }) => {
      const all = await fx(["schedule", "status"], root);
      expect(all.code, output(all)).toBe(0);
      const printed = lines(all.stdout);
      expect(printed.slice(0, 3)).toEqual([...REQ_010_LINES, REQ_011_LINE]);
      expect(printed[3]).toMatch(/^ {2}stages: design=open /);
      expect(printed).toHaveLength(4);
      expect(output(all)).not.toContain("drafts");

      const one = await fx(["schedule", "status", "REQ-010"], root);
      expect(one.code, output(one)).toBe(0);
      expect(lines(one.stdout)).toEqual(REQ_010_LINES);
    });
  });

  it("REQ-033/S-7/AC-5 --json prints one document of the standings and nothing on stderr", async () => {
    await withScheduleRepo(async ({ root }) => {
      const result = await fx(["--json", "schedule", "status"], root);
      expect(result.code, output(result)).toBe(0);
      expect(result.stderr).toBe("");
      const doc = JSON.parse(result.stdout) as ScheduleDocument;
      expect(doc.problems).toEqual([]);
      expect(doc.requests.map((entry) => entry["request"])).toEqual(["REQ-010", "REQ-011"]);
      const [first, second] = doc.requests;
      expect(first?.["current"]).toBe("build");
      expect(first?.["unit"]).toEqual({ request: "REQ-010", stage: "build", argv: ["request", "run", "REQ-010"], exclusive: false });
      expect(first?.["wait"]).toBeNull();
      expect(Object.keys(first?.["states"] ?? {}).sort()).toEqual(["acceptance", "architecture", "breakdown", "build", "design", "pr", "specs"]);
      expect(first?.["reasons"]).toEqual({
        design: "later stages have evidence",
        breakdown: "later stages have evidence",
        architecture: "later stages have evidence",
        specs: "no request checklist",
      });
      expect(second?.["unit"]).toBeNull();
      expect(second?.["wait"]).toEqual({ kind: "human", what: "design session" });
      expect(second?.["reasons"]).toEqual({});
    });
  });

  it("REQ-033/S-7/AC-6 a named request with no folder is a usage error of the schedule command", async () => {
    await expectUsageError(["status", "REQ-999"]);
  });

  it("REQ-033/S-7/AC-6 a named ID that is not a request ID is a usage error of the schedule command", async () => {
    await expectUsageError(["status", "REQ-1"]);
  });

  it("REQ-033/S-7/AC-6 an unknown subcommand is a usage error of the schedule command", async () => {
    await expectUsageError(["frobnicate"]);
  });

  it("REQ-033/S-7/AC-6 a broken gates.jsonl is reported once, with no standing, and nothing is written or started", async () => {
    await withScheduleRepo(async ({ root }) => {
      const gates = await text(root, GATES);
      expect(await exists(root, STEPS)).toBe(false);
      expect(await exists(root, RUNS)).toBe(false);
      const branches = await git(["branch"], root);
      const worktrees = await git(["worktree", "list"], root);

      const n = await appendRaw(root, GATES, "not json");
      const broken = await text(root, GATES);
      const problemLine = `${GATES}:${String(n)} SCHEDULE_STATE_INVALID invalid JSON on line ${String(n)}`;

      const human = await fx(["schedule", "status"], root);
      expect(human.code, output(human)).toBe(1);
      const printed = lines(output(human));
      expect(printed.filter((line) => line === problemLine)).toHaveLength(1);
      expect(printed.filter((line) => /^REQ-\d+:/.test(line))).toEqual([]);

      const json = await fx(["--json", "schedule", "status"], root);
      expect(json.code, output(json)).toBe(1);
      const doc = JSON.parse(json.stdout) as ScheduleDocument;
      expect(doc.requests).toEqual([]);
      expect(doc.problems).toEqual([{ path: GATES, line: n, code: "SCHEDULE_STATE_INVALID", message: `invalid JSON on line ${String(n)}` }]);

      expect(await text(root, GATES)).toBe(broken);
      await put(root, GATES, gates);
      expect(await text(root, GATES)).toBe(gates);
      expect(await exists(root, STEPS)).toBe(false);
      expect(await exists(root, RUNS)).toBe(false);
      expect(await git(["branch"], root)).toBe(branches);
      expect(await git(["worktree", "list"], root)).toBe(worktrees);
    });
  });

  it("REQ-033/S-7/AC-6 a gates.jsonl line that is JSON but not a gate record is a problem, not a crash", async () => {
    await withScheduleRepo(async ({ root }) => {
      const gates = await text(root, GATES);
      const noFingerprints = JSON.stringify({ at: "2026-12-19T10:00:00.000Z", level: "L0", stage: "acceptance", target: "REQ-010", result: "fail", problems: [] });
      for (const line of ["null", noFingerprints]) {
        const n = await appendRaw(root, GATES, line);
        const result = await fx(["--json", "schedule", "status"], root);
        await put(root, GATES, gates);
        expect(result.code, `${line}\n${output(result)}`).toBe(1);
        const doc = JSON.parse(result.stdout) as ScheduleDocument;
        expect(doc.requests).toEqual([]);
        expect(doc.problems).toHaveLength(1);
        expect(doc.problems[0]?.["code"]).toBe("SCHEDULE_STATE_INVALID");
        expect(doc.problems[0]?.["path"]).toBe(GATES);
        expect(doc.problems[0]?.["line"]).toBe(n);
      }
    });
  });
});
