import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildInvocation, type InvocationInput } from "../../../src/engine/claude-code.ts";
import { hiddenPaths, makeTempDir, readablePaths, removeTempDir } from "../../../src/engine/sandbox-paths.ts";
import * as red from "../../../src/loop/red.ts";
import { openStory, type StoryContext } from "../../../src/loop/story-context.ts";
import { changedFiles } from "../../../src/loop/worktree.ts";
import { startFakeModel, type FakeModel } from "../../support/fake-model.ts";
import { pinnedClaude, runEngine, shellQuote } from "../../support/host-engine.ts";
import { fx, TARGET, withStoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

/*
 * REQ-050/S-1/AC-5, written by a person outside the sandbox (ADR-0011; the agents' host folder is read-only): the pinned
 * Claude Code runs the Stop hook of `fx red-check` in a real session. HYPOTHESES (1) to (6) of the story are proven here
 * on macOS only; no Linux job installs the pinned Claude Code.
 */

const LINT_PROBLEM_FILE = "packages/kernel/test/unit/lint-problem.test.ts";
const TYPE_PROBLEM_FILE = "packages/kernel/test/unit/type-problem.test.ts";
const CLEAN_FILE = "packages/kernel/test/unit/clean.test.ts";

const FILES: Readonly<Record<string, string>> = {
  "eslint.config.js": 'import tseslint from "typescript-eslint";\nexport default [{ files: ["**/*.ts"], languageOptions: { parser: tseslint.parser }, rules: { "no-debugger": "error" } }];\n',
  "packages/kernel/tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, module: "nodenext", target: "es2024", skipLibCheck: true, types: [] }, include: ["src", "test"] }),
};

/** A test file with one lint problem, a test file with one `TS2304` (a code the kernel refuses), a clean one. */
const PROBLEM_SOURCES: Readonly<Record<string, string>> = {
  [LINT_PROBLEM_FILE]: "debugger;\nexport {};\n",
  [TYPE_PROBLEM_FILE]: "export const value = missingName();\n",
};
const CLEAN_SOURCES: Readonly<Record<string, string>> = { [CLEAN_FILE]: "export const value = 1;\n" };

interface Session {
  readonly model: FakeModel;
  readonly git: { readonly isError: boolean; readonly text: string };
  readonly output: string;
  /** The lines of `redPrecheck` for the worktree, as the prompt shows them. */
  readonly expected: readonly string[];
}

/** The problems of the pre-check: `redPrecheck`, or before the story's code exists the same two checks `redStep` runs. */
async function precheck(context: StoryContext): Promise<readonly { readonly code: string; readonly message: string }[]> {
  const module = red as Record<string, unknown>;
  if (typeof module["redPrecheck"] === "function") return (await (module["redPrecheck"] as (context: StoryContext) => Promise<readonly { code: string; message: string }[]>)(context));
  const worktree = context.names.worktree;
  const changed = await changedFiles(worktree);
  const testDir = `${context.componentPath}/test`;
  return [...(await red.redLint(worktree, changed, testDir, context.root)), ...(await red.redTypeCheck(context, changed, testDir))];
}

/** The text of the user message that carries the hook's feedback, when the model got one after its first stop. */
function feedbackOf(model: FakeModel): string | undefined {
  const [, , third] = model.requests.filter((request) => request.conversation);
  return third?.userTexts.find((text) => text.includes("- RED_"));
}

describe.runIf(process.platform === "darwin")("REQ-050/S-1 the Stop hook of the red run, in the pinned Claude Code", () => {
  /** Runs one real Claude Code session in a story worktree holding `sources`, with the kernel's invocation and sandbox. */
  async function session(sources: Readonly<Record<string, string>>, check: (session: Session) => void): Promise<void> {
    const claude = pinnedClaude();
    const home = homedir();
    const installed = await realpath(repoRoot);
    const config = await realpath(await mkdtemp(join(tmpdir(), "fx-claude-config-")));
    const tempDir = await makeTempDir();
    const hidden = await hiddenPaths();
    try {
      await withStoryRepo(async (repo) => {
        const root = await realpath(repo.root);
        const started = await fx(["story", "start", TARGET], root);
        expect(started.code, started.stdout + started.stderr).toBe(0);
        const worktree = await realpath(join(repo.worktrees, "REQ-010-S-1"));
        for (const [path, text] of Object.entries(sources)) {
          await mkdir(dirname(join(worktree, path)), { recursive: true });
          await writeFile(join(worktree, path), text);
        }
        // The kernel never writes `hasTrustDialogAccepted`: the worktree is not trusted here either.
        await writeFile(join(config, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true }));
        const context = await openStory(root, TARGET);
        if (Array.isArray(context)) throw new Error(JSON.stringify(context));
        const pathVariable = process.env["PATH"] ?? "";
        const model = await startFakeModel([{ id: "hook-git", name: "Bash", input: { command: `git -C ${shellQuote(worktree)} status`, description: "Show the git status" } }]);
        try {
          const hookCommand = [process.execPath, join(installed, "packages", "kernel", "src", "cli", "main.ts"), "red-check", TARGET, "--root", root, "--stop-hook"].map((part) => shellQuote(part)).join(" ");
          const input: InvocationInput = {
            bin: claude,
            playbook: "You do what you are told.",
            prompt: "Run the command.",
            workdir: worktree,
            root,
            readablePaths: await readablePaths(installed, pathVariable),
            hiddenPaths: [...hidden, root],
            tempDir,
            writablePaths: ["packages/kernel/test/**"],
            readOnlyPaths: [],
            model: "claude-fake-model",
            env: {
              PATH: pathVariable,
              HOME: home,
              LANG: "en_US.UTF-8",
              CLAUDE_CONFIG_DIR: config,
              // REQ-051/S-4: the hook runs `fx red-check`, which the box guard refuses without an accepted risk; the test configuration names a valid record under the temporary root.
              ...(process.env["FX_BOX_RISK_FILE"] === undefined ? {} : { FX_BOX_RISK_FILE: process.env["FX_BOX_RISK_FILE"] }),
            },
            stopHook: hookCommand,
          };
          const engine = await runEngine({ invocation: buildInvocation(input), home, baseUrl: model.url });
          const git = model.results.get("hook-git");
          const problems = await precheck(context);
          const expected = problems.map((item) => `- ${item.code} ${item.message}`);
          check({ model, git: { isError: git?.isError ?? false, text: git?.text ?? "" }, output: engine.stdout + engine.stderr, expected });
        } finally {
          await model.close();
        }
      }, FILES);
    } finally {
      await removeTempDir(tempDir);
      await rm(config, { recursive: true, force: true });
    }
  }

  it("REQ-050/S-1/AC-5 shows the author the problems of the pre-check once, though the git directory is unreadable in its sandbox", async () => {
    await session(PROBLEM_SOURCES, ({ model, git, output, expected }) => {
      expect(git.isError, `${git.text}\n${output}`).toBe(true);
      const conversation = model.requests.filter((request) => request.conversation);
      // The Bash call, the first stop, the stop after the hook's feedback; no request after the second stop.
      expect(conversation.length, output).toBe(3);
      const feedback = feedbackOf(model);
      expect(feedback, output).toBeDefined();
      expect(expected.length).toBe(2);
      expect(feedback).toContain(expected.join("\n"));
      // Claude Code may put its own words before the first line on the same line: count the problems, they are exactly the expected ones.
      expect((feedback ?? "").match(/- RED_[A-Z]+ /g)?.length).toBe(expected.length);
    });
  }, 900_000);

  it("REQ-050/S-1/AC-5 ends at the first stop, with no extra request, when the pre-check finds no problem", async () => {
    await session(CLEAN_SOURCES, ({ model, expected, output }) => {
      expect(expected).toEqual([]);
      expect(model.requests.filter((request) => request.conversation).length, output).toBe(2);
      expect(feedbackOf(model)).toBeUndefined();
    });
  }, 900_000);
});
