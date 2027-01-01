import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { runSandboxed } from "../../../src/loop/sandboxed.ts";
import { exists } from "../../../src/loop/util.ts";
import { holdTurn, says, turnIsFree, waitingLine, withTurnHome } from "../../support/machine-turn.ts";
import { endWithin, until, type FxEnd, type RunningFx } from "../../support/signals.ts";
import { commitOnto, setBranch } from "../../support/state-branch.ts";
import { appendLine, git, jsonLines, MATH_FILE, MATH_GOOD, NODE_RUNNER, RED_TEST, RED_TEST_FILE, STEPS, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

// The configuration of the integration tests sets the marker, and these tests are about the wait.
Reflect.deleteProperty(process.env, "FX_MACHINE");

const INTEGRATION = "fx/REQ-010/integration";
const SQUARE: Readonly<Record<string, string>> = {
  "packages/kernel/src/square.ts": "export function square(n: number): number { return n * n; }\n",
  "packages/kernel/test/unit/square.test.ts":
    'import { expect, it } from "vitest";\nimport { square } from "../../src/square.ts";\nit("REQ-010/S-2/AC-1 squares", () => { expect(square(3)).toBe(9); });\n',
};

/** Files of the worktree of the check: its install ran, its test command started, and the test lets that command go on. */
const INSTALLED = "turn-installed.txt";
const STARTED = "turn-started.txt";
const GO = "turn-go.txt";
/** A file beside the checkout: while it is there, an install waits, and fails once it is gone. */
const BROKEN = "turn-broken.txt";

/** The test command of the check, which the kernel starts without a shell: it says that it started, waits, then runs Vitest; it fails when its worktree is removed meanwhile. */
const RUNNER = "turn-runner.mjs";
const RUNNER_TEXT = [
  'import { spawnSync } from "node:child_process";',
  'import { existsSync, writeFileSync } from "node:fs";',
  'import { setTimeout as sleep } from "node:timers/promises";',
  `writeFileSync("${STARTED}", "");`,
  `while (!existsSync("${GO}")) {`,
  `  if (!existsSync("${STARTED}")) process.exit(1);`,
  "  await sleep(50);",
  "}",
  'process.exitCode = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", ...process.argv.slice(2)], { stdio: "inherit" }).status ?? 1;',
  "",
].join("\n");

/** A `node_modules` folder of the worktree's own, as the kernel makes it: the tools write their caches in it. */
const LINK = `mkdir node_modules && ln -s '${join(repoRoot, "node_modules")}'/* node_modules/ && touch ${INSTALLED}`;
/** From the worktree of the check, `demo.worktrees/REQ-010`, the folder beside the checkout is two levels up. */
const INSTALL = `if test -e ../../${BROKEN}; then touch ${INSTALLED}; while test -e ../../${BROKEN}; do sleep 0.1; done; exit 1; fi; ${LINK}`;

const PROFILE = [
  "format: 1",
  `install: { command: ${JSON.stringify(INSTALL)} }`,
  "runners:",
  `  unit: { command: "node ${RUNNER} {files}" }`,
  `  integration: { command: ${JSON.stringify(`${NODE_RUNNER} {files}`)} }`,
  "rules: []",
  "",
].join("\n");

/** Commits both stories on the integration branch of REQ-010 and records them landed. */
async function integrate(repo: StoryRepo): Promise<void> {
  const build = join(repo.root, "..", "build");
  await git(["worktree", "add", "-q", "-b", INTEGRATION, build, "main"], repo.root);
  for (const [path, text] of Object.entries({ [MATH_FILE]: MATH_GOOD, [RED_TEST_FILE]: RED_TEST, [RUNNER]: RUNNER_TEXT, ...SQUARE })) {
    await mkdir(dirname(join(build, path)), { recursive: true });
    await writeFile(join(build, path), text);
  }
  await git(["add", "-A"], build);
  await git(["commit", "-q", "-m", "land(REQ-010)"], build);
  await git(["worktree", "remove", "--force", build], repo.root);
  for (const target of ["REQ-010/S-1", "REQ-010/S-2"]) await appendLine(repo.root, STEPS, { at: "2026-12-30T10:00:00.000Z", level: "L0", target, step: "landed" });
}

interface CheckFacts {
  /** A check whose home folder has a file in the place of `.fx`, and whether it made its worktree. */
  readonly noTurn: NextCheck & { readonly worktree: boolean };
  /** The commit that the integration branch got while the second check waited, and the head that this check recorded. */
  readonly movedTo: string;
  readonly recorded: unknown;
  /** How a check ended that got `SIGTERM` while it waited. */
  readonly stopped: FxEnd;
  /** The files that the commands of the check had made while the turn was held by another. */
  readonly early: readonly string[];
  /** Whether the turn was free while the test command of the check ran, and after the check. */
  readonly freeDuring: boolean;
  readonly freeAfter: boolean;
  readonly end: FxEnd;
  readonly output: string;
  /** How a second check of the same request ended that took the turn from a check that passed, and from one whose install failed. */
  readonly afterPass: NextCheck;
  readonly afterFailedInstall: NextCheck;
}

interface NextCheck {
  readonly end: FxEnd;
  readonly output: string;
}

/** Waits until the file `name` of the worktree is there; false when `check` ends without it. */
async function makes(check: RunningFx, worktree: string, name: string): Promise<boolean> {
  let over = false;
  void check.ended.then(() => {
    over = true;
  });
  return until(`the check makes ${name}`, async () => {
    if (await exists(join(worktree, name))) return true;
    return over ? false : undefined;
  });
}

/** Lets `next`, which took the turn of a check that has ended since, run its tests to the end. */
async function finish(next: RunningFx, worktree: string): Promise<NextCheck> {
  // The check before it has ended, so this file is the one of `next`.
  if (await makes(next, worktree, STARTED)) await writeFile(join(worktree, GO), "");
  return { end: await endWithin(next, performance.now(), 120_000), output: next.output() };
}

function checkOnce(): Promise<CheckFacts> {
  return withTurnHome((world) =>
    withStoryRepo(
      async (repo) => {
        await integrate(repo);
        const worktree = join(repo.worktrees, "REQ-010");
        const holder = await holdTurn(world);
        const check = ["request", "check", "REQ-010"];

        const badHome = join(repo.root, "..", "bad-home");
        await mkdir(badHome);
        await writeFile(join(badHome, ".fx"), "");
        const without = world.processes.start(check, repo.root, { HOME: badHome });
        const withoutEnd = await endWithin(without, performance.now(), 60_000);
        const noTurn = { end: withoutEnd, output: without.output(), worktree: await exists(worktree) };

        const first = world.processes.start(check, repo.root, { HOME: world.home });
        await says(first, waitingLine(world, holder));
        const stopped = await endWithin(first, first.signal("SIGTERM"), 10_000);

        const second = world.processes.start(check, repo.root, { HOME: world.home });
        await says(second, waitingLine(world, holder));
        // Time for a command that did not wait to make its file.
        await sleep(2000);
        const early: string[] = [];
        for (const name of [INSTALLED, STARTED]) if (await exists(join(worktree, name))) early.push(name);

        const tip = await git(["rev-parse", `refs/heads/${INTEGRATION}`], repo.root);
        const movedTo = await commitOnto(repo.root, tip, { "docs/during-the-wait.md": "text\n" }, "a commit during the wait");
        await setBranch(repo.root, INTEGRATION, movedTo);

        holder.signal("SIGKILL");
        let over = false;
        void second.ended.then(() => {
          over = true;
        });
        await until("the test command of the check starts", async () => {
          if (await exists(join(worktree, STARTED))) return true;
          if (over) throw new Error(`the check ended before its test command started: ${second.output()}`);
          return undefined;
        });
        const freeDuring = await turnIsFree(world.home);
        const third = world.processes.start(check, repo.root, { HOME: world.home });
        await says(third, "waiting for the machine turn");
        await writeFile(join(worktree, GO), "");
        const end = await endWithin(second, performance.now(), 120_000);
        const recorded = (await jsonLines(repo.root, STEPS)).find((record) => record["step"] === "request_checked")?.["head"];
        const afterPass = await finish(third, worktree);
        const freeAfter = await turnIsFree(world.home);

        const broken = join(repo.root, "..", BROKEN);
        await writeFile(broken, "");
        const failing = world.processes.start(check, repo.root, { HOME: world.home });
        if (!(await makes(failing, worktree, INSTALLED))) throw new Error(`the check ended before its install: ${failing.output()}`);
        const last = world.processes.start(check, repo.root, { HOME: world.home });
        await says(last, "waiting for the machine turn");
        await rm(broken);
        const failed = await endWithin(failing, performance.now(), 120_000);
        if (failed.code !== 1) throw new Error(`the install did not fail: ${failing.output()}`);
        const afterFailedInstall = await finish(last, worktree);
        return { noTurn, movedTo, recorded, stopped, early, freeDuring, freeAfter, end, output: second.output(), afterPass, afterFailedInstall };
      },
      { ".factory/profiles/node-ts.yaml": PROFILE },
    ),
  );
}

let started: Promise<CheckFacts> | undefined;
const run = (): Promise<CheckFacts> => (started ??= checkOnce());

describe("REQ-086/S-1 a request check takes the turn of the machine", () => {
  it("REQ-086/S-1/AC-2 runs neither its install nor its tests while another holds the turn, then ends as today and frees it", async () => {
    const facts = await run();
    expect(facts.early).toEqual([]);
    expect(facts.end, facts.output).toEqual({ code: 0, signal: null });
    expect(facts.output.split("\n")).toContain("request check REQ-010: passed");
    expect(facts.freeAfter).toBe(true);
    // A check of the same request that waited keeps its worktree, whichever way the check before it freed the turn.
    expect.soft(facts.afterPass.end, facts.afterPass.output).toEqual({ code: 0, signal: null });
    expect.soft(facts.afterFailedInstall.end, facts.afterFailedInstall.output).toEqual({ code: 0, signal: null });
  });

  it("REQ-086/S-1/AC-2 checks and records the commit that stands after the wait", async () => {
    const { movedTo, recorded, output } = await run();
    expect(recorded, output).toBe(movedTo);
  });

  it("REQ-086/S-1/AC-2 ends with the problem MACHINE_TURN, without a worktree, when the turn cannot be taken", async () => {
    const { noTurn } = await run();
    expect(noTurn.end, noTurn.output).toEqual({ code: 1, signal: null });
    expect(noTurn.output).toMatch(/^MACHINE_TURN the turn of the machine cannot be taken in .*bad-home.*FX_MACHINE=skip/m);
    expect(noTurn.worktree).toBe(false);
  });

  it("REQ-086/S-1/AC-2 holds the turn while its tests run", async () => {
    expect((await run()).freeDuring).toBe(false);
  });

  it("REQ-086/S-1/AC-2 a stop signal ends the wait", async () => {
    const { stopped } = await run();
    expect(stopped.code === 0, JSON.stringify(stopped)).toBe(false);
  });
});

describe("REQ-086/S-1 the commands of the kernel are marked", () => {
  it("REQ-086/S-1/AC-4 a sandboxed command sees FX_MACHINE=skip, which the kernel itself does not have", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "fx-turn-env-")));
    try {
      expect(process.env["FX_MACHINE"]).toBeUndefined();
      const result = await runSandboxed("sh -c", ["env > seen.txt"], root, { root });
      expect(result.code, result.output).toBe(0);
      expect((await readFile(join(root, "seen.txt"), "utf8")).split("\n")).toContain("FX_MACHINE=skip");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
