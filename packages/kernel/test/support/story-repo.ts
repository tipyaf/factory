import { appendFile, chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { PINNED_CLAUDE_VERSION } from "./claude-pin.ts";
import { repoRoot, run, type RunResult } from "./temp-workspace.ts";

export const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");
export const TARGET = "REQ-010/S-1";
export const REQ = ".factory/requests/REQ-010";
export const STORY = `${REQ}/stories/S-1.md`;
export const STEPS = ".factory/state/steps.jsonl";

const SPECS_ITEMS = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];

function story(id: string, title: string, extra: readonly string[], criteria: readonly string[]): string {
  return [
    "---",
    "format: 1",
    `id: ${id}`,
    "request: REQ-010",
    `title: ${title}`,
    "component: kernel",
    ...extra,
    "rules: [TST-001]",
    "---",
    "## Behaviour",
    `${title}.`,
    "## Acceptance criteria",
    ...criteria,
  ].join("\n");
}

function criterion(number: number, title: string): string[] {
  return [`### AC-${String(number)} — ${title}`, "Given a number", "When it is used", "Then it works", "Level: unit", ""];
}

function checklist(storyId: string): string {
  const path = `${REQ}/stories/${storyId}.md`;
  return [
    "format: 1",
    "stage: specs",
    `target: REQ-010/${storyId}`,
    "items:",
    ...SPECS_ITEMS.flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${path}#AC-1`]),
  ].join("\n");
}

/** The files of a small project with one request, REQ-010, of two stories; S-2 depends on S-1. */
export const PROJECT_FILES: Readonly<Record<string, string>> = {
  ".gitignore": "node_modules/\n",
  "package.json": JSON.stringify(
    { name: "demo", private: true, type: "module", scripts: { typecheck: "tsc -p tsconfig.json", lint: "node -e 0" } },
    null,
    2,
  ),
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      strict: true,
      module: "nodenext",
      target: "es2024",
      noEmit: true,
      allowImportingTsExtensions: true,
      skipLibCheck: true,
      types: [],
    },
    include: ["packages/kernel/src"],
  }),
  "vitest.config.ts": 'import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { include: ["packages/*/test/unit/**/*.test.ts"], passWithNoTests: true } });\n',
  "vitest.integration.config.ts":
    'import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { include: ["packages/*/test/integration/**/*.test.ts"], passWithNoTests: true } });\n',
  "packages/kernel/src/index.ts": "export const name = \"kernel\";\n",
  "packages/kernel/test/support/helper.ts": "export const helper = 1;\n",
  ".factory/project.yaml": [
    "format: 1",
    "project:",
    "  id: demo",
    "  autonomy_level: L0",
    "  repositories:",
    "    - { url: TO_BE_SET, main_branch: main }",
    "components:",
    "  kernel:",
    "    path: packages/kernel",
    "    stack_profile: profiles/node-ts.yaml",
    "story_loop:",
    "  max_green_runs: 3",
    "",
  ].join("\n"),
  ".factory/rules/TST-001.md": "---\nformat: 1\nid: TST-001\nkind: mandatory\n---\nEvery test names the full ID of the AC it proves.\n",
  [`${REQ}/request.md`]: [
    "---",
    "format: 1",
    "id: REQ-010",
    "type: feature",
    "title: Arithmetic",
    "wave: W0",
    "components: [kernel]",
    "---",
    "## Need",
    "Numbers.",
    "## Scope",
    "- Double and half.",
    "## Stories",
    "- S-1 — Double and half",
    "- S-2 — Square",
  ].join("\n"),
  [STORY]: story(
    "S-1",
    "Double and half",
    ["predicted_files:", "  - packages/kernel/src/math.ts"],
    [...criterion(1, "Doubles"), ...criterion(2, "Halves")],
  ),
  [`${REQ}/stories/S-2.md`]: story("S-2", "Square", ["depends_on: [S-1]", "predicted_files:", "  - packages/kernel/src/square.ts"], criterion(1, "Squares")),
  [`${REQ}/checklists/specs-S-1.yaml`]: checklist("S-1"),
  [`${REQ}/checklists/specs-S-2.yaml`]: checklist("S-2"),
};

export interface StoryRepo {
  /** The main checkout. */
  readonly root: string;
  /** Where story worktrees go. */
  readonly worktrees: string;
}

export async function git(args: readonly string[], cwd: string): Promise<string> {
  const result = await run("git", args, cwd);
  if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

export function fx(args: readonly string[], cwd: string, env: Readonly<Record<string, string>> = {}): Promise<RunResult> {
  return run(process.execPath, [MAIN, ...args], cwd, env);
}

async function writeFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/** How the runners of the stack profile start Vitest, and how those of the fixtures do: without `pnpm`, each run starts seconds sooner. */
export const PNPM_RUNNER = "pnpm vitest run";
export const NODE_RUNNER = "node node_modules/vitest/vitest.mjs run";

/**
 * Drops the `test_checks` and `install` keys, and their indented entries, from a stack profile: the
 * factory's own test checks need its `scripts/` folder, and its install needs a lockfile, which a
 * fixture project does not have. A rule that runs the kernel of the worktree (SEC-001) stays, and runs
 * the kernel of this checkout. The `unit` and `integration` runners start Vitest with `runner`; `PNPM_RUNNER` keeps the profile's own.
 */
export function withoutTestChecks(profile: string, runner = NODE_RUNNER): string {
  const lines = profile.split("\n");
  const kept: string[] = [];
  let dropping = false;
  for (const line of lines) {
    if (line.startsWith("test_checks:") || line.startsWith("install:")) dropping = true;
    else if (dropping && !/^\s/.test(line)) dropping = false;
    if (!dropping) kept.push(line);
  }
  // The small project has its own `lint` script, and not the scripts of this repository.
  return kept
    .join("\n")
    .replaceAll("node packages/kernel/", `node ${repoRoot}/packages/kernel/`)
    .replaceAll("node scripts/lint-changed.ts {changed}", "pnpm lint")
    .replaceAll(PNPM_RUNNER, runner);
}

/**
 * Creates a git repository of the project in a fresh temporary folder, with passing `specs` gates
 * for both stories, and removes everything afterwards (worktrees included).
 */
export async function withStoryRepo<T>(fn: (repo: StoryRepo) => Promise<T>, files: Readonly<Record<string, string>> = {}): Promise<T> {
  const parent = await mkdtemp(join(tmpdir(), "fx-story-"));
  const root = join(parent, "demo");
  try {
    const profile = withoutTestChecks(await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"));
    await writeFiles(root, { ...PROJECT_FILES, ".factory/profiles/node-ts.yaml": profile, ...files });
    await symlink(join(repoRoot, "node_modules"), join(root, "node_modules"), "dir");
    await git(["init", "-q", "-b", "main"], root);
    // The dependency link stays out of git, as `fx story start` keeps it: each worktree then gets its own `node_modules`
    // folder, where the tools write their caches, instead of a tracked link into this repository's dependencies.
    await writeFile(join(root, ".git", "info", "exclude"), "node_modules\n", { flag: "a" });
    await git(["config", "user.name", "Ada"], root);
    await git(["config", "user.email", "ada@example.com"], root);
    for (const id of ["S-1", "S-2"]) {
      const gate = await fx(["gate", "specs", `REQ-010/${id}`], root);
      if (gate.code !== 0) throw new Error(`specs gate for ${id} failed: ${gate.stdout}${gate.stderr}`);
    }
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "initial"], root);
    return await fn({ root, worktrees: join(parent, "demo.worktrees") });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

export async function jsonLines(root: string, file: string): Promise<Record<string, unknown>[]> {
  const text = await readFile(join(root, file), "utf8").catch(() => "");
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** The text of every file under `.factory/state`, by path in that folder. */
export async function stateFiles(root: string): Promise<Record<string, string>> {
  const folder = join(root, ".factory", "state");
  const files: Record<string, string> = {};
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isFile()) files[relative(folder, path)] = await readFile(path, "utf8");
  }
  return files;
}

/** The problem of a deciding command run without a declared actor (REQ-056/S-3). */
export const ACTOR_MISSING = {
  code: "ACTOR_MISSING",
  message: "no actor is declared: write FX_ACTOR=user or FX_ACTOR=orchestrator in front of the command, never in a shell profile",
  line: 1,
} as const;

// A real append: a scheduler may read the file meanwhile, and a rewrite would show it an empty one.
export async function appendLine(root: string, file: string, record: Readonly<Record<string, unknown>>): Promise<void> {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await appendFile(join(root, file), JSON.stringify(record) + "\n");
}

export const FIXTURES = join(repoRoot, "packages", "kernel", "test", "fixtures", "claude-code");
export const SUCCESS_OUTPUT = join(FIXTURES, "success-2.1.307.jsonl");
/** A run that dies before its result event, whatever it wrote before. */
export const CUT = { exit: 1, output: join(FIXTURES, "success-2.1.307-cut.jsonl") } as const;

/** The start of a test file that leaves a folder whose file nobody can remove where the test runner keeps its files. */
export const LOCK_RUNNER_FOLDER = [
  'import { chmodSync, mkdirSync, writeFileSync } from "node:fs";',
  'mkdirSync(".vitest/locked", { recursive: true });',
  'writeFileSync(".vitest/locked/file", "");',
  'chmodSync(".vitest/locked", 0o500);',
  "",
].join("\n");

/** Gives the right back in a worktree, so that it can be removed; it fails when no test locked the folder. */
export function unlockRunnerFolder(worktree: string): Promise<void> {
  return chmod(join(worktree, ".vitest", "locked"), 0o700);
}

export interface FakeRun {
  /** Git argument lists run in the working folder before the writes (`[["switch", "-c", "evil"]]`). */
  readonly git?: readonly (readonly string[])[];
  readonly write?: Readonly<Record<string, string>>;
  readonly delete?: readonly string[];
  readonly force?: boolean;
  readonly output?: string;
  readonly exit?: number;
  /** Run `git add -A` after the writes and deletions. */
  readonly stage?: boolean;
  /** Commit exactly the paths of `write` and `delete` with this message. */
  readonly commit?: string;
  /** Files written after the commit, left uncommitted. */
  readonly after?: Readonly<Record<string, string>>;
  /** Lines written each after its delay, in place of `output`; each line written is logged with its time. */
  readonly stream?: readonly StreamLine[];
  /** Lines written on `SIGTERM`, right before exiting with 143. */
  readonly onTerm?: readonly string[];
  /** Log `SIGTERM` and go on. */
  readonly ignoreTerm?: boolean;
  /** A command started before the stream and left running (`["sleep", "30"]`); its process ID is logged. */
  readonly child?: readonly string[];
  /** Milliseconds to wait after the stream before exiting. */
  readonly linger?: number;
  /** A file where the fake writes the pid of a background `sleep 60` left in its process group, then its own pid. */
  readonly background?: string;
  /** Symbolic links made after the writes: path in the working folder → absolute target. */
  readonly symlinks?: Readonly<Record<string, string>>;
  /** Hard links made after the writes: path in the working folder → absolute file. */
  readonly hardLinks?: Readonly<Record<string, string>>;
  /** Text appended to files by absolute path during the run. */
  readonly append?: Readonly<Record<string, string>>;
  /** Absolute path of a folder whose `mode` and entry `names` are logged, with `inspected`, as soon as the run starts. */
  readonly inspect?: string;
  /** Files whose text is logged, with `read`, as soon as the run starts, by path in the working folder. */
  readonly read?: readonly string[];
  /** Name of a folder of mode 0000, with a file in it, left under `CLAUDE_CODE_TMPDIR`: clean it with `removeSessionFolders`. */
  readonly closedFolder?: string;
  /** Absolute path of a file: after its changes, the run waits until it exists before it prints and exits. */
  readonly until?: string;
}

export interface StreamLine {
  readonly line: string;
  readonly delayMs?: number;
}

export interface FakeClaude {
  /** Environment that makes fx use the fake. */
  readonly env: Readonly<Record<string, string>>;
  /** The prompts of the runs so far, in order. */
  prompts(): Promise<string[]>;
  /** Every logged call, `--version` checks included. */
  calls(): Promise<Record<string, unknown>[]>;
}

/** Writes a fake `claude` in `dir` that plays `runs` in order (the last one repeats). */
export async function fakeClaude(dir: string, runs: readonly FakeRun[], version = PINNED_CLAUDE_VERSION): Promise<FakeClaude> {
  await mkdir(dir, { recursive: true });
  const log = join(dir, "claude-calls.jsonl");
  const scenario = join(dir, "scenario.json");
  const bin = join(dir, "claude");
  const script = join(repoRoot, "packages", "kernel", "test", "support", "fake-claude.ts");
  await writeFile(scenario, JSON.stringify({ version, log, runs: runs.map((item) => ({ output: SUCCESS_OUTPUT, ...item })) }));
  await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  const calls = async (): Promise<Record<string, unknown>[]> => jsonLines(dir, "claude-calls.jsonl");
  return {
    env: { FX_CLAUDE_BIN: bin, FX_FAKE_CLAUDE: scenario },
    calls,
    prompts: async () => (await calls()).filter((call) => "prompt" in call).map((call) => String(call["prompt"])),
  };
}

export const RED_TEST_FILE = "packages/kernel/test/unit/math.test.ts";

/** A red test file for REQ-010/S-1: both ACs, importing the predicted, missing `math.ts`. */
export const RED_TEST = [
  'import { expect, it } from "vitest";',
  'import { double, half } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });',
  'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });',
  "",
].join("\n");

/** Starts REQ-010/S-1 and makes its red commit with a fake test author; returns the worktree. */
export async function redDone(repo: StoryRepo): Promise<string> {
  const fake = await fakeClaude(join(repo.root, "..", "fake-red"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
  for (const step of ["start", "red"]) {
    const result = await fx(["story", step, TARGET], repo.root, fake.env);
    if (result.code !== 0) throw new Error(`${step} failed: ${result.stdout}${result.stderr}`);
  }
  return join(repo.worktrees, "REQ-010-S-1");
}

export const MATH_FILE = "packages/kernel/src/math.ts";
export const MATH_GOOD = "export function double(n: number): number { return n * 2; }\nexport function half(n: number): number { return n / 2; }\n";

/** Starts REQ-010/S-1 and makes its red and green commits with fake agents; returns the worktree. */
export async function greenDone(repo: StoryRepo): Promise<string> {
  const worktree = await redDone(repo);
  const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
  const result = await fx(["story", "green", TARGET], repo.root, fake.env);
  if (result.code !== 0) throw new Error(`green failed: ${result.stdout}${result.stderr}`);
  return worktree;
}
