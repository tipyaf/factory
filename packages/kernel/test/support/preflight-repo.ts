import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { repoRoot, run, type RunResult } from "./temp-workspace.ts";

/** REQ-082/S-1: a repository that `scripts/preflight.sh` of the checkout under test runs on. */

const PREFLIGHT = join(repoRoot, "scripts", "preflight.sh");
const CHECKER = join(repoRoot, "scripts", "preflight-check.ts");

/** What `pnpm test:macos` prints at its end. */
export const MACOS_SUMMARY = " Test Files  2 passed (2)\n      Tests  5 passed (5)\n";

/** Only a file of src/ starts the security scan, which needs the pinned Opengrep; every other file of the fixture starts the other checks. */
export const SCOPE_TABLE = [
  "format: 1",
  "documents: []",
  "checks:",
  "  - { ids: [sast], starts: [src/] }",
  '  - { ids: [others], starts: [.factory/, test/, main.txt, "**/*.json", "**/*.ts"] }',
  "",
].join("\n");

const PASSING_SCRIPTS: Readonly<Record<string, string>> = {
  typecheck: "node -e 0",
  lint: "node -e 0",
  unused: "node -e 0",
  "test:linux": "node -e 0",
  "test:macos": "node test/macos-summary.mjs",
};

export type Files = Readonly<Record<string, string>>;

export interface PreflightRepo {
  /** The clone, on its branch. */
  readonly clone: string;
  /** A folder outside the clone, where the runs of a fixture write their marks. */
  readonly marks: string;
  /** A folder outside the clone for programs put on the PATH. */
  readonly bin: string;
}

const parents: string[] = [];

/** Removes every repository made so far; for `afterEach`. */
export function removePreflightRepos(): void {
  for (const parent of parents.splice(0)) rmSync(parent, { recursive: true, force: true });
}

export function git(args: readonly string[], cwd: string): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function commit(root: string, files: Files, message: string): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", message], root);
}

/**
 * A clone of a bare `origin`. Its `main` holds `mainFiles` and a `package.json` whose checks pass, but for `scripts`; its
 * branch adds `branchFiles`, which gets the folder of marks.
 */
export function preflightRepo(scripts: Files, mainFiles: Files, branchFiles: (marks: string) => Files): PreflightRepo {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "preflight-")));
  parents.push(parent);
  const [clone, marks, bin] = [join(parent, "clone"), join(parent, "marks"), join(parent, "bin")];
  mkdirSync(marks);
  mkdirSync(bin);
  git(["init", "-q", "--bare", "-b", "main", "origin.git"], parent);
  git(["clone", "-q", "origin.git", "clone"], parent);
  git(["config", "user.name", "Ada"], clone);
  git(["config", "user.email", "ada@example.com"], clone);
  git(["config", "commit.gpgsign", "false"], clone);
  git(["switch", "-q", "-c", "main"], clone);
  const manifest = { name: "demo", private: true, type: "module", scripts: { ...PASSING_SCRIPTS, ...scripts } };
  commit(
    clone,
    {
      // Without a slash: the linked folder is a symbolic link, which `node_modules/` does not ignore.
      ".gitignore": "node_modules\n",
      ".factory/check-scope.yaml": SCOPE_TABLE,
      ".factory/state/steps.jsonl": "",
      // At a ceiling of 1 the preflight gives its steps no number of test workers (REQ-086/S-2).
      ".factory/project.yaml": "format: 1\nscheduler:\n  max_parallel: 1\n",
      "main.txt": "main\n",
      "package.json": `${JSON.stringify(manifest, null, 2)}\n`,
      "test/macos-summary.mjs": `process.stdout.write(${JSON.stringify(MACOS_SUMMARY)});\n`,
      "vitest.integration.config.ts": 'export default { test: { include: ["test/integration/**/*.test.ts"] } };\n',
      ...mainFiles,
    },
    "initial",
  );
  git(["push", "-q", "-u", "origin", "main"], clone);
  git(["switch", "-q", "-c", "fx/REQ-010/S-1"], clone);
  commit(clone, branchFiles(marks), "the change");
  symlinkSync(join(repoRoot, "node_modules"), join(clone, "node_modules"), "dir");
  return { clone, marks, bin };
}

/** Runs the preflight on the clone. `workers` is VITEST_MAX_WORKERS, always set: the process that runs the tests may set it. */
export function preflight(clone: string, workers = "", env: Files = {}): Promise<RunResult> {
  return run(PREFLIGHT, [], clone, { VITEST_MAX_WORKERS: workers, ...env });
}

/** Gives a block to `scripts/preflight-check.ts` for the head `head`. */
export function checkBlock(clone: string, block: string, head: string): { readonly status: number | null; readonly stdout: string } {
  return spawnSync(process.execPath, [CHECKER, "--head", head], { cwd: clone, input: block, encoding: "utf8" });
}

export function stepLine(stdout: string, name: string): string | undefined {
  return stdout.split("\n").find((line) => line.startsWith(`step ${name} `));
}
