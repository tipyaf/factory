import { spawn } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeRiskHome, makeRiskHome, riskEnv } from "../../support/risk-home.ts";
import { shellWords } from "../../support/shell-words.ts";
import { fakeClaude, fx as storyFx, git, jsonLines, MAIN, PROJECT_FILES, STEPS, TARGET, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

// REQ-051/S-4: `fx red-check`, `story` and `gate` run project code, and these tests compare stderr exactly: the children get a
// temporary HOME with a valid box guard record and an ignored FX_BOX_RISK_FILE (support/risk-home.ts). No assertion changes.
let riskHome = "";

beforeAll(async () => {
  riskHome = await makeRiskHome();
});

afterAll(async () => {
  await removeRiskHome(riskHome);
});

function fx(args: readonly string[], cwd: string, env: Readonly<Record<string, string>> = {}): Promise<RunResult> {
  return storyFx(args, cwd, { ...riskEnv(riskHome), ...env });
}

const RUNS = ".factory/state/runs.jsonl";
const ESLINT_CONFIG = { "eslint.config.js": 'import tseslint from "typescript-eslint";\nexport default tseslint.config(...tseslint.configs.recommended);\n' };

const A_FILE = "packages/kernel/test/unit/a.test.ts";
const B_FILE = "packages/kernel/test/unit/b.test.ts";

/** A failing test of AC-1; `slip` adds an unused variable on line 3. */
function aTest(slip: boolean): string {
  return [
    'import { expect, it } from "vitest";',
    'import { double } from "../../src/math.ts";',
    ...(slip ? ["const x = 1;"] : []),
    'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });',
    "",
  ].join("\n");
}

const B_TEST = [
  'import { expect, it } from "vitest";',
  'import { half } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });',
  "",
].join("\n");

/** Both ACs in `a.test.ts`, clean. */
const A_BOTH = [
  'import { expect, it } from "vitest";',
  'import { double, half } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });',
  'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });',
  "",
].join("\n");

async function red(root: string, runs: readonly FakeRun[]): Promise<{ code: number; output: string; prompts: string[] }> {
  const fake = await fakeClaude(join(root, "..", "fake"), runs);
  const start = await fx(["story", "start", TARGET], root);
  if (start.code !== 0) throw new Error(start.stdout + start.stderr);
  const result = await fx(["story", "red", TARGET], root, fake.env);
  return { code: result.code, output: result.stdout + result.stderr, prompts: await fake.prompts() };
}

async function steps(root: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["target"] === TARGET && record["step"] !== "started");
}

async function redAttempts(root: string): Promise<unknown[]> {
  const runs = await jsonLines(root, RUNS);
  return runs.filter((record) => record["target"] === TARGET && record["step"] === "red").map((record) => record["attempt"]);
}

function codes(record: Record<string, unknown> | undefined): string[] {
  return ((record?.["problems"] ?? []) as { code: string }[]).map((problem) => problem.code);
}

async function redTree(root: string): Promise<string[]> {
  return (await git(["ls-tree", "-r", "--name-only", "fx/REQ-010/S-1", "packages/kernel/test/unit"], root)).split("\n");
}

describe("REQ-043/S-5 the red pre-check", () => {
  it("REQ-043/S-5/AC-1 a lint slip is fixed on the author's own tests, in the same attempt", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root, [{ write: { [A_FILE]: aTest(true), [B_FILE]: B_TEST } }, { write: { [A_FILE]: aTest(false) } }]);
      expect(result.code, result.output).toBe(0);
      expect(result.output).toContain("red committed after 1 attempt");
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe(`test(${TARGET}): red`);
      const tree = await redTree(repo.root);
      expect(tree).toContain(A_FILE);
      expect(tree).toContain(B_FILE);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toContain("Your tests are kept");
      expect(result.prompts[1]).toContain("RED_LINT");
      const records = await steps(repo.root);
      expect(records.map((record) => record["step"])).toEqual(["red_refused", "committing", "red"]);
      expect(records[0]?.["attempt"]).toBe(1);
      expect(records[0]?.["precheck"]).toBe(true);
      expect(new Set(codes(records[0]))).toEqual(new Set(["RED_LINT"]));
      expect(await redAttempts(repo.root)).toEqual([1, 1]);
    }, ESLINT_CONFIG);
  });

  it("REQ-043/S-5/AC-1 clean tests get no pre-check round", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root, [{ write: { [A_FILE]: aTest(false), [B_FILE]: B_TEST } }]);
      expect(result.code, result.output).toBe(0);
      expect(result.output).toContain("red committed after 1 attempt");
      expect(result.prompts).toHaveLength(1);
      expect((await steps(repo.root)).map((record) => record["step"])).toEqual(["committing", "red"]);
      expect(await redAttempts(repo.root)).toEqual([1]);
    }, ESLINT_CONFIG);
  });

  it("REQ-043/S-5/AC-2 the pre-check round runs once per attempt", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root, [
        { write: { [A_FILE]: aTest(true), [B_FILE]: B_TEST } },
        { write: { [A_FILE]: aTest(true) } },
        { write: { [A_FILE]: A_BOTH } },
      ]);
      expect(result.code, result.output).toBe(0);
      expect(result.output).toContain("red committed after 2 attempt");
      expect(result.prompts).toHaveLength(3);
      const records = await steps(repo.root);
      expect(records.map((record) => record["step"])).toEqual(["red_refused", "red_refused", "committing", "red"]);
      expect(records[0]?.["attempt"]).toBe(1);
      expect(records[0]?.["precheck"]).toBe(true);
      expect(records[1]?.["attempt"]).toBe(1);
      expect(records[1]?.["precheck"]).toBeUndefined();
      expect(codes(records[1])).toContain("RED_LINT");
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe(`test(${TARGET}): red`);
      const tree = await redTree(repo.root);
      expect(tree).toContain(A_FILE);
      expect(tree).not.toContain(B_FILE);
      expect(await redAttempts(repo.root)).toEqual([1, 1, 2]);
    }, ESLINT_CONFIG);
  });
});

/** The story worktree's component checks: ESLint flags `debugger`, tsc checks the component's sources and tests. */
const PRECHECK_CONFIG = {
  "eslint.config.js":
    'import tseslint from "typescript-eslint";\nexport default [{ files: ["**/*.ts"], languageOptions: { parser: tseslint.parser }, rules: { "no-debugger": "error" } }];\n',
  "packages/kernel/tsconfig.json": JSON.stringify({
    compilerOptions: { strict: true, module: "nodenext", target: "es2024", noEmit: true, allowImportingTsExtensions: true, skipLibCheck: true },
    include: ["src", "test"],
  }),
};

const TYPE_FILE = "packages/kernel/test/unit/math.test.ts";
const LINT_FILE = "packages/kernel/test/unit/lint.test.ts";

/** Imports the predicted, missing `math.ts` (TS2307 on line 2, which the kernel lets pass) and calls a name defined nowhere on line 3 (TS2304). */
const MISSING_NAME_TEST = [
  'import { expect, it } from "vitest";',
  'import { double } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(missingName()); });',
  "",
].join("\n");

/** Imports the predicted, missing `math.ts` and holds a `debugger` statement on line 4. */
const DEBUGGER_TEST = [
  'import { expect, it } from "vitest";',
  'import { half } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-2 halves", () => {',
  "  debugger;",
  "  expect(half(4)).toBe(2);",
  "});",
  "",
].join("\n");

/** Both ACs, importing the predicted, missing `math.ts`: its TS2307 is the only error tsc prints. */
const CLEAN_TEST = [
  'import { expect, it } from "vitest";',
  'import { double, half } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });',
  'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });',
  "",
].join("\n");

const LINT_LINE = `- RED_LINT ${LINT_FILE}:4 no-debugger`;
const TYPE_LINE = `- RED_TYPECHECK ${TYPE_FILE}:3 TS2304: `;
const USAGE = "usage: fx red-check";

/** Starts the story and writes `files` in its worktree, uncommitted; returns the worktree. */
async function storyWorktree(repo: StoryRepo, files: Readonly<Record<string, string>>): Promise<string> {
  const start = await fx(["story", "start", TARGET], repo.root);
  if (start.code !== 0) throw new Error(start.stdout + start.stderr);
  const worktree = join(repo.worktrees, "REQ-010-S-1");
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(worktree, path)), { recursive: true });
    await writeFile(join(worktree, path), text);
  }
  return worktree;
}

function lines(text: string): string[] {
  return text.split("\n").filter((line) => line !== "");
}

/** Runs `fx` with `input` on stdin, as Claude Code runs a Stop hook; the test runner's own variables are not passed on. */
function fxHook(args: readonly string[], cwd: string, input: string): Promise<RunResult> {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("VITEST") && key !== "NODE_OPTIONS" && key !== "TEST" && key !== "FX_AGENT_RUN" && key !== "FX_BOX_RISK_FILE") env[key] = value;
  }
  env["HOME"] = riskHome;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN, ...args], { cwd, env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
  });
}

function hookInput(active: boolean): string {
  return JSON.stringify({ session_id: "s-1", hook_event_name: "Stop", stop_hook_active: active });
}

describe("REQ-050/S-1 fx red-check prints the problems the pre-check refuses", () => {
  it("REQ-050/S-1/AC-1 prints the TS2304 line only, not the missing predicted module, and exits 1", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await storyWorktree(repo, { [TYPE_FILE]: MISSING_NAME_TEST });
      const result = await fx(["red-check", TARGET, "--root", repo.root], worktree);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const printed = lines(result.stdout);
      expect(printed, result.stdout).toHaveLength(1);
      expect(printed[0]?.startsWith(TYPE_LINE), printed[0]).toBe(true);
      expect(printed[0]).toContain("missingName");
      expect(result.stdout + result.stderr).not.toContain("TS2307");
    }, PRECHECK_CONFIG);
  }, 300_000);

  it("REQ-050/S-1/AC-2 a clean red, whose only tsc error is the missing predicted module, exits 0 and prints nothing", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await storyWorktree(repo, { [TYPE_FILE]: CLEAN_TEST });
      const result = await fx(["red-check", TARGET, "--root", repo.root], worktree);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toBe("");
      expect(result.stderr).toBe("");
    }, PRECHECK_CONFIG);
  }, 300_000);

  it("REQ-050/S-1/AC-2 no target, a request target, no or a relative --root and an unknown option exit 2 and name the usage", async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), "fx-red-check-usage-")));
    try {
      const root = join(dir, "demo");
      const cases: readonly (readonly string[])[] = [
        ["red-check", "--root", root],
        ["red-check", "REQ-010", "--root", root],
        ["red-check", TARGET],
        ["red-check", TARGET, "--root", "demo"],
        ["red-check", TARGET, "--root", root, "--bogus"],
      ];
      for (const args of cases) {
        const result = await fx(args, dir);
        const output = result.stdout + result.stderr;
        expect(result.code, `${args.join(" ")}: ${output}`).toBe(2);
        expect(output.toLowerCase(), args.join(" ")).toContain(USAGE);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("REQ-050/S-1 fx red-check --stop-hook", () => {
  it("REQ-050/S-1/AC-3 with stop_hook_active false it exits 2 with the lint line, then the TS2304 line, on stderr only", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await storyWorktree(repo, { [LINT_FILE]: DEBUGGER_TEST, [TYPE_FILE]: MISSING_NAME_TEST });
      const result = await fxHook(["red-check", TARGET, "--root", repo.root, "--stop-hook"], worktree, hookInput(false));
      expect(result.code, result.stdout + result.stderr).toBe(2);
      expect(result.stdout).toBe("");
      const printed = lines(result.stderr);
      expect(printed, result.stderr).toHaveLength(2);
      expect(printed[0]?.startsWith(LINT_LINE), printed[0]).toBe(true);
      expect(printed[1]?.startsWith(TYPE_LINE), printed[1]).toBe(true);
      expect(result.stderr).not.toContain("TS2307");
    }, PRECHECK_CONFIG);
  }, 300_000);

  it("REQ-050/S-1/AC-3 an active stop hook, input that is not JSON, a usage error, a root without the story and a question exit 0 silently", async () => {
    const other = await realpath(await mkdtemp(join(tmpdir(), "fx-red-check-other-")));
    try {
      await withStoryRepo(async (repo) => {
        const worktree = await storyWorktree(repo, { [LINT_FILE]: DEBUGGER_TEST, [TYPE_FILE]: MISSING_NAME_TEST });
        const hook = ["red-check", TARGET, "--root", repo.root, "--stop-hook"];
        const cases: readonly { readonly name: string; readonly args: readonly string[]; readonly input: string }[] = [
          { name: "stop_hook_active true", args: hook, input: hookInput(true) },
          { name: "not json", args: hook, input: "not json" },
          { name: "relative --root", args: ["red-check", TARGET, "--root", "demo", "--stop-hook"], input: hookInput(false) },
          { name: "no target", args: ["red-check", "--root", repo.root, "--stop-hook"], input: hookInput(false) },
          { name: "root without the story", args: ["red-check", TARGET, "--root", other, "--stop-hook"], input: hookInput(false) },
        ];
        for (const { name, args, input } of cases) {
          const result = await fxHook(args, worktree, input);
          expect({ name, code: result.code, stdout: result.stdout, stderr: result.stderr }).toEqual({ name, code: 0, stdout: "", stderr: "" });
        }
        await mkdir(join(worktree, ".fx"), { recursive: true });
        await writeFile(join(worktree, ".fx", "question.yaml"), "format: 1\nquestion: Does half round down?\n");
        const asked = await fxHook(hook, worktree, hookInput(false));
        expect({ name: "question", code: asked.code, stdout: asked.stdout, stderr: asked.stderr }).toEqual({ name: "question", code: 0, stdout: "", stderr: "" });
      }, PRECHECK_CONFIG);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  }, 300_000);

  it("REQ-050/S-1/AC-3 a check that throws, on a nested or a redirected .git in the worktree, exits 0 silently", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await storyWorktree(repo, { [LINT_FILE]: DEBUGGER_TEST });
      const hook = ["red-check", TARGET, "--root", repo.root, "--stop-hook"];
      const silent = { code: 0, stdout: "", stderr: "" };
      const nested = join(worktree, "packages", "kernel", "test", "nested");
      await mkdir(join(nested, ".git"), { recursive: true });
      await writeFile(join(nested, "file.ts"), "export const n = 1;\n");
      const first = await fxHook(hook, worktree, hookInput(false));
      expect({ code: first.code, stdout: first.stdout, stderr: first.stderr }, "nested .git").toEqual(silent);
      await rm(nested, { recursive: true, force: true });
      await writeFile(join(worktree, ".git"), `gitdir: ${join(repo.root, ".git")}\n`);
      const second = await fxHook(hook, worktree, hookInput(false));
      expect({ code: second.code, stdout: second.stdout, stderr: second.stderr }, "redirected .git").toEqual(silent);
    }, PRECHECK_CONFIG);
  }, 300_000);
});

interface HookEntry {
  readonly type?: unknown;
  readonly command?: unknown;
  readonly timeout?: unknown;
}

function settingsOf(args: readonly string[]): { readonly hooks?: Readonly<Record<string, readonly { readonly hooks?: readonly HookEntry[] }[]>> } {
  return JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as { readonly hooks?: Readonly<Record<string, readonly { readonly hooks?: readonly HookEntry[] }[]>> };
}

function stopHooks(call: Record<string, unknown>): HookEntry[] {
  return (settingsOf(call["args"] as string[]).hooks?.["Stop"] ?? []).flatMap((group) => group.hooks ?? []);
}

const VERIFY = `${PROJECT_FILES[".factory/project.yaml"] ?? ""}gates:\n  verify: [specs]\n`;

describe("REQ-050/S-1 the loop gives the Stop hook to the red run and its fix run only", () => {
  it("REQ-050/S-1/AC-6 the red call and the pre-check fix call hold the hook, the verifier call holds no hooks key", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root, [{ write: { [A_FILE]: aTest(true), [B_FILE]: B_TEST } }, { write: { [A_FILE]: aTest(false) } }]);
      expect(result.code, result.output).toBe(0);
      expect(result.prompts).toHaveLength(2);
      const roots = [repo.root, await realpath(repo.root)];
      const redCalls = (await jsonLines(join(repo.root, "..", "fake"), "claude-calls.jsonl")).filter((call) => "prompt" in call);
      expect(redCalls).toHaveLength(2);
      for (const [index, call] of redCalls.entries()) {
        const entries = stopHooks(call);
        expect(entries, `call ${String(index + 1)}`).toHaveLength(1);
        const [entry] = entries;
        expect(entry?.type).toBe("command");
        expect(entry?.timeout).toBe(300);
        const words = shellWords(String(entry?.command));
        expect(words.slice(0, 5), `call ${String(index + 1)}`).toEqual([process.execPath, MAIN, "red-check", TARGET, "--root"]);
        expect(roots, `call ${String(index + 1)}`).toContain(words[5]);
        expect(words.slice(6)).toEqual(["--stop-hook"]);
      }
      await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
      const verifier = await fakeClaude(join(repo.root, "..", "fake-verifier"), [{}]);
      await fx(["gate", "specs", "REQ-010/S-2"], repo.root, verifier.env);
      const verifierCalls = (await verifier.calls()).filter((call) => "prompt" in call);
      expect(verifierCalls).toHaveLength(1);
      for (const call of verifierCalls) expect(settingsOf(call["args"] as string[])).not.toHaveProperty("hooks");
    }, ESLINT_CONFIG);
  }, 300_000);
});
