import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runPlanner } from "../../../src/loop/planner.ts";
import { fakeClaude, REQ, type FakeClaude } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  BREAKDOWN,
  breakdownText,
  breakdownWrittenRecords,
  branches,
  DARWIN,
  exists,
  PLANNER_BRANCH,
  PLATFORM_MESSAGE,
  recordedProblems,
  REQUEST_TEXT,
  withPlannerRepo,
  type PlannerRepo,
} from "../../support/planner-repo.ts";

interface Returned {
  readonly exit: number;
  readonly problems: readonly { readonly code: string; readonly message: string }[];
}

interface Input {
  readonly name: string;
  /** The text of `request.md`, none when null. */
  readonly requestText: string | null;
  readonly extra: Readonly<Record<string, string>>;
  /** The code and a part of the message `breakdownPlan` gives. */
  readonly code: string;
  readonly named: string;
}

const INPUTS: readonly Input[] = [
  { name: "no request.md", requestText: null, extra: {}, code: "BREAKDOWN_WRITE_REQUEST_MISSING", named: "request.md not found" },
  { name: "a breakdown already there", requestText: REQUEST_TEXT, extra: { [BREAKDOWN]: breakdownText() }, code: "BREAKDOWN_WRITE_EXISTS", named: "breakdown.md" },
  { name: "no Need line", requestText: REQUEST_TEXT.replace("Numbers.\n", "  \n"), extra: {}, code: "BREAKDOWN_WRITE_REQUEST_INVALID", named: "Need" },
];

/** The exit code and the problems of a result, whether it carries `exit`, `code` or `ok`. */
function returned(result: unknown): Returned {
  const value = result as Record<string, unknown>;
  const exit = typeof value["exit"] === "number" ? value["exit"] : typeof value["code"] === "number" ? value["code"] : value["ok"] === true ? 0 : 1;
  return { exit, problems: (value["problems"] ?? []) as Returned["problems"] };
}

/** Runs `runPlanner` in this process with the fake `claude` as the engine's binary. */
async function planner(repo: PlannerRepo, fake: FakeClaude, followAny?: boolean): Promise<Returned> {
  const saved = Object.fromEntries(Object.keys(fake.env).map((name) => [name, process.env[name]]));
  Object.assign(process.env, fake.env);
  try {
    return returned(await (followAny === undefined ? runPlanner({ root: repo.root, request: "REQ-010" }) : runPlanner({ root: repo.root, request: "REQ-010", followAny })));
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  }
}

/** Exit 1, no agent call, no worktree, no branch, the folder as it was, and a last `fail` record holding the returned problems. */
async function expectNothingStarted(repo: PlannerRepo, fake: FakeClaude, result: Returned, folder: readonly string[], count: number): Promise<void> {
  expect(result.exit).toBe(1);
  expect(await fake.calls()).toEqual([]);
  expect(await exists(repo.worktree)).toBe(false);
  expect(await exists(join(repo.parent, "demo.worktrees"))).toBe(false);
  expect(await branches(repo.root)).not.toContain(PLANNER_BRANCH);
  expect((await readdir(join(repo.root, REQ))).sort()).toEqual(folder);
  const records = await breakdownWrittenRecords(repo.root);
  expect(records).toHaveLength(count);
  const record = records.at(-1) ?? {};
  expect(record["target"]).toBe("REQ-010");
  expect(record["result"]).toBe("fail");
  expect(recordedProblems(record).map((item) => [item.code, item.message])).toEqual(result.problems.map((item) => [item.code, item.message]));
}

function expectPlatformProblem(result: Returned): void {
  expect(result.problems.map((item) => item.code)).toEqual(["BREAKDOWN_WRITE_COPY_UNSAFE"]);
  expect(result.problems[0]?.message).toContain(PLATFORM_MESSAGE);
}

async function eachInput(fn: (repo: PlannerRepo, fake: FakeClaude, input: Input, folder: readonly string[]) => Promise<void>): Promise<void> {
  for (const input of INPUTS) {
    await withPlannerRepo(
      async (repo) => {
        const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }]);
        const folder = (await readdir(join(repo.root, REQ))).sort();
        await fn(repo, fake, input, folder);
        if (input.requestText !== null) expect(await readFile(join(repo.root, REQ, "request.md"), "utf8"), input.name).toBe(input.requestText);
      },
      input.requestText,
      input.extra,
    );
  }
}

describe("REQ-031/S-4 the platform is asked before the input, and an unfit input starts nothing", () => {
  it("REQ-031/S-4/AC-7 with followAny false every unfit input gets the platform refusal alone, on every platform", async () => {
    await eachInput(async (repo, fake, input, folder) => {
      const result = await planner(repo, fake, false);
      expectPlatformProblem(result);
      await expectNothingStarted(repo, fake, result, folder, 1);
      expect(
        result.problems.map((item) => item.code),
        input.name,
      ).not.toContain(input.code);
    });
  }, 120_000);

  it("REQ-031/S-4/AC-7 without the option the input's problem on darwin, the platform refusal elsewhere", async () => {
    await eachInput(async (repo, fake, input, folder) => {
      const result = await planner(repo, fake);
      if (DARWIN) {
        expect(
          result.problems.map((item) => item.code),
          input.name,
        ).toEqual([input.code]);
        expect(result.problems[0]?.message, input.name).toContain(input.named);
      } else expectPlatformProblem(result);
      await expectNothingStarted(repo, fake, result, folder, 1);
    });
  }, 120_000);
});
