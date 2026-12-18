import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as check from "../../../../../scripts/npx-check.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

interface SourceFile {
  readonly path: string;
  readonly text: string;
}

interface NpxProblem {
  readonly code: string;
  readonly path: string;
  readonly line: number;
  readonly message: string;
}

const { npxProblems, scanRepository } = check as unknown as {
  readonly npxProblems: (files: readonly SourceFile[], dependencies: ReadonlySet<string>) => readonly NpxProblem[];
  readonly scanRepository: (root: string) => readonly NpxProblem[] | Promise<readonly NpxProblem[]>;
};

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "npx-check-")));
  dirs.push(dir);
  return dir;
}

function write(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

function git(args: readonly string[], cwd: string): void {
  const result = spawnSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
}

/** A fresh git repository whose files are all committed. */
function repository(files: Readonly<Record<string, string>>): string {
  const root = tempDir();
  git(["init", "-q", "-b", "main"], root);
  write(root, files);
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "initial"], root);
  return root;
}

// The folders the production scan never sees: not tracked, or ignored by git.
const SKIPPED_NAMES = new Set(["node_modules", ".git", ".fx", ".vitest", "reports", ".stryker-tmp", "dist", "build", "coverage", ".DS_Store"]);
const SKIPPED_PATHS = new Set([".claude/worktrees", ".factory/state/raw"]);

/** The scanned kinds of file of the story, on a repository-relative path. */
function scanned(path: string): boolean {
  if (path === "scripts/npx-check.ts") return false;
  const name = path.split("/").at(-1) ?? "";
  if (name.endsWith(".sh") || name === "package.json") return true;
  if (path.startsWith(".githooks/") || path.startsWith("box/")) return true;
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) return true;
  if (/^packages\/kernel\/playbooks\/.+\.md$/.test(path)) return true;
  if (/^\.factory\/profiles\/[^/]+\.yaml$/.test(path)) return true;
  if (path === ".claude/settings.json") return true;
  if (/^scripts\/.+\.(ts|mjs|js)$/.test(path) && !path.startsWith("scripts/test/")) return true;
  return /^packages\/[^/]+\/src\/.+\.ts$/.test(path);
}

/** Walks the repository folder through the file system: the story's sandbox cannot run git on the worktree. */
function walk(root: string, rel = ""): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (SKIPPED_NAMES.has(entry.name) || SKIPPED_PATHS.has(path)) continue;
    if (entry.isDirectory()) found.push(...walk(root, path));
    else if (entry.isFile()) found.push(path);
  }
  return found;
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

/** The repository's dependencies and the commands their installed packages provide. */
function repositoryDependencies(root: string): Set<string> {
  const names = new Set<string>();
  const homes = [root, ...readdirSync(join(root, "packages")).map((name) => join(root, "packages", name))];
  for (const home of homes) {
    if (!existsSync(join(home, "package.json"))) continue;
    const manifest = readJson(join(home, "package.json"));
    for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
      const value = manifest[field];
      if (typeof value === "object" && value !== null) for (const name of Object.keys(value)) names.add(name);
    }
  }
  for (const name of [...names]) {
    for (const home of homes) {
      const installed = join(home, "node_modules", name, "package.json");
      if (!existsSync(installed)) continue;
      const bin = readJson(installed)["bin"];
      if (typeof bin === "string") names.add(name);
      else if (typeof bin === "object" && bin !== null) for (const command of Object.keys(bin)) names.add(command);
    }
  }
  return names;
}

describe("scripts/npx-check.ts on real files", () => {
  it("REQ-043/S-2/AC-3 finds no npx call of a non-dependency in this repository's own scanned files", () => {
    const paths = walk(repoRoot).filter(scanned);
    expect(paths).toContain("box/install.sh");
    expect(paths).toContain("scripts/preflight.ts");
    expect(paths).not.toContain("scripts/npx-check.ts");
    const files = paths.map((path) => ({ path, text: readFileSync(join(repoRoot, path), "utf8") }));
    expect(npxProblems(files, repositoryDependencies(repoRoot))).toEqual([]);
  });

  it("REQ-043/S-2/AC-4 returns one NPX_LIST_FAILED problem outside a git repository", async () => {
    const root = tempDir();
    write(root, { "package.json": "{}\n", "run.sh": "npx cowsay\n" });
    const ceiling = process.env["GIT_CEILING_DIRECTORIES"];
    process.env["GIT_CEILING_DIRECTORIES"] = dirname(root);
    try {
      const problems = await scanRepository(root);
      expect(problems).toHaveLength(1);
      expect(problems[0]?.code).toBe("NPX_LIST_FAILED");
      expect(problems[0]?.message.startsWith("git ls-files failed")).toBe(true);
    } finally {
      if (ceiling === undefined) delete process.env["GIT_CEILING_DIRECTORIES"];
      else process.env["GIT_CEILING_DIRECTORIES"] = ceiling;
    }
  });

  it("REQ-043/S-2/AC-4 reads the tracked files of a git repository", async () => {
    const root = repository({ "package.json": "{}\n", "run.sh": "npx cowsay\n" });
    const problems = await scanRepository(root);
    expect(problems.map((problem) => problem.message)).toEqual(["run.sh:1: npx of cowsay, which is not a dependency of the repository"]);
  });

  it("REQ-043/S-2/AC-6 reports an invalid root package.json", async () => {
    const root = repository({ "package.json": "{ not json\n" });
    const problems = await scanRepository(root);
    const found = problems.filter((problem) => problem.code === "NPX_PACKAGE_JSON");
    expect(found.map((problem) => problem.message)).toEqual(["package.json: not a valid package.json"]);
  });

  it("REQ-043/S-2/AC-6 reports an invalid package.json of a workspace package", async () => {
    const root = repository({ "package.json": '{ "name": "demo", "private": true }\n', "packages/a/package.json": "{ not json\n" });
    const problems = await scanRepository(root);
    const found = problems.filter((problem) => problem.code === "NPX_PACKAGE_JSON");
    expect(found.map((problem) => problem.message)).toEqual(["packages/a/package.json: not a valid package.json"]);
  });

  it("REQ-043/S-2/AC-4 returns one NPX_LIST_FAILED problem when git cannot be started", async () => {
    const root = tempDir();
    write(root, { "package.json": "{}\n", "run.sh": "npx cowsay\n" });
    const path = process.env["PATH"];
    process.env["PATH"] = join(root, "no-such-bin");
    try {
      const problems = await scanRepository(root);
      expect(problems).toHaveLength(1);
      expect(problems[0]?.code).toBe("NPX_LIST_FAILED");
      expect(problems[0]?.message.startsWith("git ls-files failed")).toBe(true);
    } finally {
      process.env["PATH"] = path;
    }
  });

  it("REQ-043/S-2/AC-11 reports a tracked link to a missing file of a scanned kind, not a skipped file", () => {
    const root = repository({ "package.json": "{}", "ok.sh": "echo ok\n" });
    symlinkSync("missing-target", join(root, "dead.sh"));
    git(["add", "-A"], root);
    git(["commit", "-q", "-m", "link"], root);
    return Promise.resolve(scanRepository(root)).then((problems) => {
      expect(problems.map((problem) => [problem.code, problem.message])).toEqual([["NPX_UNREADABLE", "dead.sh: cannot be read"]]);
    });
  });
});
