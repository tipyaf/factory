import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nodeFs } from "../../../src/cli/node-fs.ts";
import { fingerprintAll } from "../../../src/gate/fingerprint.ts";
import { readStanding } from "../../../src/loop/schedule-state.ts";
import type { Standing } from "../../../src/story/schedule.ts";
import {
  addOtherDossier,
  addOtherRequest,
  ANSWERS_PATH,
  appendRaw,
  DOSSIER_PATHS,
  GATES,
  gateLine,
  OTHER,
  OTHER_REQUEST,
  put,
  STEPS,
  stepLine,
  text,
} from "../../support/schedule-state.ts";
import { acceptAtHead } from "../../support/schedule-run.ts";
import { commitFile, INTEGRATION_010 } from "../../support/schedule-world.ts";
import { commitOnto, mergeOnto, setBranch, stateFiles } from "../../support/state-branch.ts";
import { appendLine, git, MATH_FILE, MATH_GOOD, STORY, withStoryRepo } from "../../support/story-repo.ts";

const LATER = "later stages have evidence";
const DOMAIN = DOSSIER_PATHS[0] ?? "";

/** AC-1's third run: both stories landed and a passing request `specs` gate with no fingerprints. */
async function thirdRunRecords(root: string): Promise<void> {
  await appendLine(root, STEPS, stepLine("REQ-010/S-1", "landed"));
  await appendLine(root, STEPS, stepLine("REQ-010/S-2", "landed"));
  await appendLine(root, GATES, gateLine("specs", "REQ-010", "pass"));
}

interface Read {
  readonly standing: Standing | undefined;
  readonly problems: readonly unknown[];
}

async function read(root: string, request: string): Promise<Read> {
  const result: Read = await readStanding(root, request);
  return result;
}

/** Reads the standing while `path` cannot be read (mode 000), then gives `path` its `mode` back. */
async function readLocked(root: string, request: string, path: string, mode: number): Promise<Read> {
  await chmod(join(root, path), 0o000);
  return read(root, request).finally(() => chmod(join(root, path), mode));
}

async function standingOf(root: string, request: string): Promise<Standing> {
  const result = await read(root, request);
  expect(result.problems).toEqual([]);
  if (result.standing === undefined) throw new Error(`no standing for ${request}`);
  return result.standing;
}

/** AC-3's repository: REQ-011's dossier of three files, gated by `design` and validated. */
async function designedRequest(root: string): Promise<Record<string, string>> {
  await addOtherDossier(root);
  const fingerprints = await fingerprintAll(root, [OTHER_REQUEST, ...DOSSIER_PATHS], nodeFs);
  await appendLine(root, GATES, gateLine("design", OTHER, "pass", fingerprints));
  await appendLine(root, STEPS, stepLine(OTHER, "design_validated", { by: "Ada", fingerprints }));
  return fingerprints;
}

/** AC-7's repository: AC-3's, plus a passing `breakdown` gate over the same files and a passing `architecture` gate. */
async function brokenDownRequest(root: string): Promise<void> {
  const fingerprints = await designedRequest(root);
  await appendLine(root, GATES, gateLine("breakdown", OTHER, "pass", fingerprints));
  await appendLine(root, GATES, gateLine("architecture", OTHER, "pass"));
}

describe("readStanding", () => {
  it("REQ-033/S-7/AC-1 builds the standing from the gate records, the step records and the story files", async () => {
    await withStoryRepo(async ({ root }) => {
      const first = await standingOf(root, "REQ-010");
      expect([first.states.design, first.states.breakdown, first.states.architecture, first.states.specs]).toEqual(["skipped", "skipped", "skipped", "skipped"]);
      expect(first.current).toBe("build");
      expect(first.unit?.argv).toEqual(["request", "run", "REQ-010"]);

      const original = await text(root, STORY);
      await put(root, STORY, `${original}\nOne more sentence.\n`);
      const second = await standingOf(root, "REQ-010");
      expect(second.states.specs).toBe("stale");
      expect(second.unit?.argv).toEqual(["gate", "specs", "REQ-010/S-1"]);

      await put(root, STORY, original);
      await thirdRunRecords(root);
      const third = await standingOf(root, "REQ-010");
      expect(third.states.specs).toBe("done");
      expect(third.states.build).toBe("done");
      expect(third.current).toBe("acceptance");
      expect(third.unit?.argv).toEqual(["request", "accept", "REQ-010"]);
    });
  });

  it("REQ-033/S-7/AC-2 counts a failed gate, and a pull request only once it has a url", async () => {
    await withStoryRepo(async ({ root }) => {
      await thirdRunRecords(root);

      await appendLine(root, GATES, gateLine("acceptance", "REQ-010", "fail"));
      const first = await standingOf(root, "REQ-010");
      expect(first.states.acceptance).toBe("failed");
      expect(first.unit).toBeNull();
      expect(first.wait).toEqual({ kind: "failed", stage: "acceptance", target: "REQ-010" });

      await appendLine(root, GATES, gateLine("acceptance", "REQ-010", "pass"));
      await appendLine(root, STEPS, stepLine("REQ-010", "pr_opened", { head: "abc123" }));
      const second = await standingOf(root, "REQ-010");
      expect(second.states.acceptance).toBe("done");
      expect(second.states.pr).toBe("open");
      expect(second.unit?.argv).toEqual(["request", "pr", "REQ-010"]);

      await appendLine(root, STEPS, stepLine("REQ-010", "pr_opened", { head: "abc123", url: "https://example.com/pull/1" }));
      const third = await standingOf(root, "REQ-010");
      expect(third.current).toBeNull();
      expect(third.wait).toEqual({ kind: "merge" });
    });
  });

  it("REQ-033/S-7/AC-3 reads the design gate against the dossier as it is now", async () => {
    await withStoryRepo(async ({ root }) => {
      await designedRequest(root);
      const first = await standingOf(root, OTHER);
      expect(first.states.design).toBe("done");
      expect(first.current).toBe("breakdown");
      expect(first.unit?.argv).toEqual(["spec", "breakdown", OTHER, "--ask"]);

      await put(root, ANSWERS_PATH, "# answers\n\nThe maintainer.\n");
      const second = await standingOf(root, OTHER);
      expect(second.states.design).toBe("stale");
      expect(second.current).toBe("design");
      expect(second.unit?.argv).toEqual(["gate", "design", OTHER]);
      expect(second.wait).toBeNull();

      const three = await fingerprintAll(root, [OTHER_REQUEST, ...DOSSIER_PATHS], nodeFs);
      await appendLine(root, GATES, gateLine("design", OTHER, "fail", three));
      const third = await standingOf(root, OTHER);
      expect(third.states.design).toBe("stale");

      const four = await fingerprintAll(root, [...DOSSIER_PATHS, ANSWERS_PATH], nodeFs);
      await appendLine(root, GATES, gateLine("design", OTHER, "fail", four));
      const fourth = await standingOf(root, OTHER);
      expect(fourth.states.design).toBe("failed");
      expect(fourth.wait).toEqual({ kind: "failed", stage: "design", target: OTHER });
    });
  });

  it("REQ-033/S-7/AC-4 a line of gates.jsonl that is not JSON gives no standing to any request", async () => {
    await withStoryRepo(async ({ root }) => {
      await addOtherRequest(root);
      const n = await appendRaw(root, GATES, "not json");
      const problem = { path: GATES, line: n, code: "SCHEDULE_STATE_INVALID", message: `invalid JSON on line ${String(n)}` };
      for (const request of ["REQ-010", OTHER]) {
        const result = await read(root, request);
        expect(result.standing).toBeUndefined();
        expect(result.problems).toEqual([problem]);
      }
    });
  });

  it("REQ-033/S-7/AC-4 a line of steps.jsonl that is not JSON gives no standing to any request", async () => {
    await withStoryRepo(async ({ root }) => {
      await addOtherRequest(root);
      await appendLine(root, STEPS, stepLine("REQ-010/S-1", "started"));
      const m = await appendRaw(root, STEPS, "not json");
      expect(m).toBe(2);
      const problem = { path: STEPS, line: m, code: "SCHEDULE_STATE_INVALID", message: `invalid JSON on line ${String(m)}` };
      for (const request of ["REQ-010", OTHER]) {
        const result = await read(root, request);
        expect(result.standing).toBeUndefined();
        expect(result.problems).toEqual([problem]);
      }
    });
  });

  it("REQ-033/S-7/AC-7 a change of request.md alone, with a later gate passing, leaves design and breakdown skipped", async () => {
    await withStoryRepo(async ({ root }) => {
      await brokenDownRequest(root);
      const original = await text(root, OTHER_REQUEST);
      await put(root, OTHER_REQUEST, `${original}\nOne more sentence.\n`);
      const standing = await standingOf(root, OTHER);
      await put(root, OTHER_REQUEST, original);
      expect(standing.states.design).toBe("skipped");
      expect(standing.states.breakdown).toBe("skipped");
      expect(standing.reasons.design).toBe(LATER);
      expect(standing.reasons.breakdown).toBe(LATER);
    });
  });

  it("REQ-033/S-7/AC-7 an edited dossier file makes design and breakdown stale, not skipped", async () => {
    await withStoryRepo(async ({ root }) => {
      await brokenDownRequest(root);
      const original = await text(root, DOMAIN);
      await put(root, DOMAIN, `${original}\nOne more rule.\n`);
      const standing = await standingOf(root, OTHER);
      await put(root, DOMAIN, original);
      expect(standing.states.design).toBe("stale");
      expect(standing.states.breakdown).toBe("stale");
      expect(standing.reasons.design).toBeUndefined();
      expect(standing.reasons.breakdown).toBeUndefined();
      expect(standing.current).toBe("design");
      expect(standing.unit?.argv).toEqual(["gate", "design", OTHER]);
    });
  });

  it("REQ-033/S-7/AC-7 a dossier file no record fingerprints makes design and breakdown stale, not skipped", async () => {
    await withStoryRepo(async ({ root }) => {
      await brokenDownRequest(root);
      await put(root, ANSWERS_PATH, "# answers\n\nThe maintainer.\n");
      const standing = await standingOf(root, OTHER);
      expect(standing.states.design).toBe("stale");
      expect(standing.states.breakdown).toBe("stale");
      expect(standing.reasons.design).toBeUndefined();
      expect(standing.reasons.breakdown).toBeUndefined();
      expect(standing.current).toBe("design");
      expect(standing.unit?.argv).toEqual(["gate", "design", OTHER]);
    });
  });

  it("REQ-033/S-7/AC-7 request.md edited with an unfingerprinted dossier file leaves neither stage skipped", async () => {
    await withStoryRepo(async ({ root }) => {
      await brokenDownRequest(root);
      await put(root, ANSWERS_PATH, "# answers\n\nThe maintainer.\n");
      const original = await text(root, OTHER_REQUEST);
      await put(root, OTHER_REQUEST, `${original}\nOne more sentence.\n`);
      const standing = await standingOf(root, OTHER);
      expect(standing.states.design).toBe("stale");
      expect(standing.states.breakdown).toBe("stale");
      expect(standing.reasons.design).toBeUndefined();
      expect(standing.reasons.breakdown).toBeUndefined();
      expect(standing.current).toBe("design");
      expect(standing.unit?.argv).toEqual(["gate", "design", OTHER]);
    });
  });

  it("REQ-033/S-7/AC-8 a landed record before the story's latest restart does not count", async () => {
    await withStoryRepo(async ({ root }) => {
      await thirdRunRecords(root);

      await appendLine(root, STEPS, stepLine("REQ-010/S-2", "restarted", { reason: "a new attempt", cause: "code" }));
      const first = await standingOf(root, "REQ-010");
      expect(first.states.build).toBe("open");
      expect(first.current).toBe("build");
      expect(first.unit?.argv).toEqual(["request", "run", "REQ-010"]);

      await appendLine(root, STEPS, stepLine("REQ-010/S-2", "landed"));
      const second = await standingOf(root, "REQ-010");
      expect(second.states.build).toBe("done");
      expect(second.current).toBe("acceptance");
    });
  });

  it("REQ-033/S-7/AC-4 a gates.jsonl that cannot be read gives no standing and a problem, not an empty list", async () => {
    await withStoryRepo(async ({ root }) => {
      expect((await read(root, "REQ-010")).standing).toBeDefined();
      const result = await readLocked(root, "REQ-010", GATES, 0o644);
      expect(result.standing).toBeUndefined();
      expect(result.problems).toHaveLength(1);
      const problem = result.problems[0] as Record<string, unknown>;
      expect(problem["code"]).toBe("SCHEDULE_STATE_INVALID");
      expect(problem["path"]).toBe(GATES);
      expect(problem["line"]).toBe(1);
    });
  });

  it("REQ-033/S-7/AC-4 a stories folder that cannot be read gives no standing and a problem, not an empty list", async () => {
    await withStoryRepo(async ({ root }) => {
      const result = await readLocked(root, "REQ-010", ".factory/requests/REQ-010/stories", 0o755);
      expect(result.standing).toBeUndefined();
      expect(result.problems).toHaveLength(1);
      const problem = result.problems[0] as Record<string, unknown>;
      expect(problem["code"]).toBe("SCHEDULE_STATE_INVALID");
      expect(String(problem["path"])).toMatch(/^\.factory\/requests\/REQ-010\/stories/);
    });
  });
});

/** The heads that the integration branch of REQ-010 takes in turn, after an acceptance at `accepted`. */
interface Heads {
  readonly accepted: string;
  readonly state: string;
  readonly source: string;
  readonly merge: string;
}

/** Both stories landed and an acceptance at the head of the branch, then a state commit, and on it a source commit or a merge of `main`. */
async function acceptedThenMoved(root: string): Promise<Heads> {
  await thirdRunRecords(root);
  const accepted = await commitOnto(root, await git(["rev-parse", "refs/heads/main"], root), { [MATH_FILE]: MATH_GOOD }, "build");
  await setBranch(root, INTEGRATION_010, accepted);
  await acceptAtHead(root, "REQ-010");
  // Outside the footprint of the request: `main` alone asks for nothing.
  await commitFile(root, "docs/x.md", "# X\n");
  const state = await commitOnto(root, accepted, await stateFiles(root), "state(REQ-010): request check pass");
  return {
    accepted,
    state,
    source: await commitOnto(root, state, { "packages/kernel/src/square.ts": "export const square = 4;\n" }, "fix"),
    merge: await mergeOnto(root, state, "refs/heads/main", "main is taken"),
  };
}

async function standingAt(root: string, head: string): Promise<Standing> {
  await setBranch(root, INTEGRATION_010, head);
  return standingOf(root, "REQ-010");
}

describe("readStanding: an acceptance counts for the head that was checked", () => {
  it("REQ-074/S-8/AC-4 it passes after a state commit, and is to be done again after a source commit, a merge or a later check of another head", async () => {
    await withStoryRepo(async ({ root }) => {
      const heads = await acceptedThenMoved(root);
      for (const name of ["accepted", "state"] as const) {
        const standing = await standingAt(root, heads[name]);
        expect(standing.states.acceptance, name).toBe("done");
        expect(standing.current, name).toBe("pr");
      }
      const expectAgain = async (head: string, what: string): Promise<void> => {
        const standing = await standingAt(root, head);
        expect(standing.states.acceptance, what).not.toBe("done");
        expect(standing.current, what).toBe("acceptance");
        expect(standing.unit?.argv, what).toEqual(["request", "accept", "REQ-010"]);
      };
      await expectAgain(heads.source, "source");
      await expectAgain(heads.merge, "merge");
      await appendLine(root, STEPS, stepLine("REQ-010", "request_checked", { result: "pass", head: heads.source }));
      await expectAgain(heads.accepted, "the last check is of another head");
    });
  });

  it("REQ-074/S-8/AC-4 with a recorded pull request, or without an integration branch, it passes at every head, as today", async () => {
    await withStoryRepo(async ({ root }) => {
      const heads = await acceptedThenMoved(root);
      // The same head without the record: only the record makes the difference.
      expect((await standingAt(root, heads.source)).states.acceptance).not.toBe("done");

      await git(["update-ref", "-d", `refs/heads/${INTEGRATION_010}`], root);
      const without = await standingOf(root, "REQ-010");
      expect(without.states.acceptance).toBe("done");
      expect(without.current).toBe("pr");

      await appendLine(root, STEPS, stepLine("REQ-010", "pr_opened", { head: heads.accepted, url: "https://example.com/pull/1" }));
      for (const [name, head] of Object.entries({ ...heads })) {
        const standing = await standingAt(root, head);
        expect(standing.states.acceptance, name).toBe("done");
        expect(standing.wait, name).toEqual({ kind: "merge" });
      }
    });
  });
});
