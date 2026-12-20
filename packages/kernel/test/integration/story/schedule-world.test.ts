import { describe, expect, it } from "vitest";
import { readWorld } from "../../../src/loop/schedule-state.ts";
import { put, stepLine, STEPS } from "../../support/schedule-state.ts";
import { A_FILE, commitFile, commitOnBranch, INTEGRATION_010, MATH, secondState, withWorldRepo } from "../../support/schedule-world.ts";
import { appendLine, git } from "../../support/story-repo.ts";

const NOW = "2026-12-19T12:00:00.000Z";
const UNTIL = "2026-12-19T15:00:00.000Z";
const EMPTY = { order: [], after: {} };

function clock(): string {
  return NOW;
}

/** A request of the world, as `readWorld` gives it. */
interface Request {
  readonly request: string;
  readonly footprint: unknown;
  readonly groups: unknown;
  readonly delivered: boolean;
  readonly inFlight: boolean;
  readonly ignored: boolean;
  readonly baseMoved: readonly string[];
  readonly pausedUntil?: string;
  readonly held: boolean;
}

interface World {
  readonly requests: readonly Request[];
  readonly problems: readonly unknown[];
}

async function world(root: string): Promise<World> {
  const result: World = await readWorld(root, clock, EMPTY);
  expect(result.problems).toEqual([]);
  return result;
}

function requestOf(result: World, id: string): Request {
  const found = result.requests.find((item) => item.request === id);
  if (found === undefined) throw new Error(`no ${id} in the world`);
  return found;
}

/** What `readWorld` says of a request's place in the schedule. */
function place(result: World, id: string): { delivered: boolean; inFlight: boolean; ignored: boolean } {
  const { delivered, inFlight, ignored } = requestOf(result, id);
  return { delivered, inFlight, ignored };
}

describe("readWorld", () => {
  it("REQ-033/S-8/AC-4 reads each request's footprint, groups and class from its stories and records", async () => {
    await withWorldRepo(async ({ root }) => {
      const first = await world(root);
      expect(place(first, "REQ-010")).toEqual({ delivered: false, inFlight: false, ignored: false });
      expect(place(first, "REQ-011")).toEqual({ delivered: false, inFlight: false, ignored: true });
      expect(place(first, "REQ-012")).toEqual({ delivered: false, inFlight: false, ignored: true });
      const ten = requestOf(first, "REQ-010");
      expect(ten.footprint).toEqual({ known: true, files: [A_FILE, MATH] });
      expect(ten.groups).toEqual([["S-1"], ["S-2"]]);
      expect(ten.pausedUntil).toBeUndefined();
      expect(ten.held).toBe(false);
      expect(requestOf(first, "REQ-011").footprint).toEqual({ known: true, files: ["packages/kernel/src/b.ts"] });
    });
  });

  it("REQ-033/S-8/AC-4 reads delivered, in flight, base moved and paused from git and the records", async () => {
    await withWorldRepo(async ({ root }) => {
      await secondState(root, ["REQ-010", "REQ-012"]);
      const second = await world(root);
      for (const id of ["REQ-010", "REQ-012"]) {
        expect(place(second, id), id).toEqual({ delivered: false, inFlight: true, ignored: false });
        expect(requestOf(second, id).baseMoved, id).toEqual([MATH]);
      }
      expect(place(second, "REQ-011").ignored).toBe(true);

      await appendLine(root, STEPS, stepLine("REQ-010/S-1", "landed"));
      await appendLine(root, STEPS, stepLine("REQ-010/S-2", "landed"));
      await commitOnBranch(root, INTEGRATION_010, A_FILE, "export const a = 1;\n");
      const third = await world(root);
      expect(place(third, "REQ-010")).toEqual({ delivered: false, inFlight: true, ignored: false });
      expect(requestOf(third, "REQ-010").baseMoved).toEqual([MATH]);

      await git(["merge", "-q", "--no-ff", "-m", "merge REQ-010", INTEGRATION_010], root);
      const fourth = await world(root);
      expect(place(fourth, "REQ-010")).toEqual({ delivered: true, inFlight: false, ignored: false });
      expect(requestOf(fourth, "REQ-010").baseMoved).toEqual([]);

      await git(["branch", "-D", INTEGRATION_010], root);
      const fifth = await world(root);
      expect(place(fifth, "REQ-010")).toEqual({ delivered: true, inFlight: false, ignored: false });
      expect(requestOf(fifth, "REQ-010").baseMoved).toEqual([]);

      await appendLine(root, STEPS, stepLine("REQ-012/S-1", "landed"));
      const sixth = await world(root);
      expect(place(sixth, "REQ-012").delivered).toBe(true);

      await appendLine(root, STEPS, stepLine("REQ-011/S-1", "paused", { until: UNTIL }));
      const seventh = await world(root);
      expect(requestOf(seventh, "REQ-011").pausedUntil).toBe(UNTIL);
      expect(place(seventh, "REQ-011").ignored).toBe(false);
    });
  });

  it("REQ-033/S-8/AC-4 a story whose front matter is not YAML is a problem of the world", async () => {
    await withWorldRepo(async ({ root }) => {
      const path = ".factory/requests/REQ-011/stories/S-1.md";
      await put(root, path, "---\nformat: 1\nid: [S-1\n---\n## Behaviour\nBroken.\n");
      const result: World = await readWorld(root, clock, EMPTY);
      const problems = result.problems as readonly Record<string, unknown>[];
      const invalid = problems.filter((problem) => problem["code"] === "SCHEDULE_STATE_INVALID");
      expect(invalid.some((problem) => String(problem["path"]).startsWith(".factory/requests/REQ-011/stories")), JSON.stringify(problems)).toBe(true);
    });
  });

  it("REQ-033/S-8/AC-4 a file with a non-ASCII name changed on main is not a quoted collision in baseMoved", async () => {
    await withWorldRepo(async ({ root }) => {
      await appendLine(root, STEPS, stepLine("REQ-010/S-1", "started"));
      await git(["branch", INTEGRATION_010, "main"], root);
      await commitFile(root, "docs/café.md", "unrelated\n");
      const result = await world(root);
      expect(place(result, "REQ-010")).toEqual({ delivered: false, inFlight: true, ignored: false });
      expect(requestOf(result, "REQ-010").baseMoved).toEqual([]);
    });
  });

  it("REQ-033/S-8/AC-4 a footprint file that main renamed away is in baseMoved", async () => {
    await withWorldRepo(async ({ root }) => {
      await commitFile(root, A_FILE, "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n");
      await appendLine(root, STEPS, stepLine("REQ-010/S-1", "started"));
      await git(["branch", INTEGRATION_010, "main"], root);
      await git(["mv", A_FILE, "packages/kernel/src/z.ts"], root);
      await git(["commit", "-q", "-m", "main renames a.ts"], root);
      const result = await world(root);
      expect(place(result, "REQ-010")).toEqual({ delivered: false, inFlight: true, ignored: false });
      expect(requestOf(result, "REQ-010").baseMoved).toContain(A_FILE);
    });
  });
});
