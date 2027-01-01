import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { decideScope } from "../../../src/check/check-scope.ts";
import { supplyKind } from "../../../src/check/supply-chain.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { fx } from "../../support/story-repo.ts";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

/** The scope as the story gives it. */
interface Scope {
  readonly kind: string;
  readonly why: string;
  readonly files: readonly { readonly path: string; readonly kind: string; readonly why: string }[];
  readonly tests: readonly string[];
  readonly checks: readonly { readonly id: string; readonly run: boolean; readonly why: string }[];
  readonly problems: readonly Problem[];
}

const TABLE_PATH = ".factory/check-scope.yaml";
const TABLE = `format: 1
documents:
  - path: docs/
checks:
  - ids: [secrets]
    starts: always
  - ids: [typecheck, lint]
    starts: code
  - ids: [unit]
    starts: tests
  - ids: [workflows]
    starts: [.github/]
`;
/** A test file whose name would add a line to the text output. */
const FORGING_TEST = "test/x\ncheck secrets not-needed.test.ts";

interface Repo {
  readonly parent: string;
  readonly root: string;
  readonly base: string;
  /** Changes one document. */
  readonly first: string;
  /** Also changes `src/data.txt`, and calls `src/` a document. */
  readonly second: string;
  /** Has a table that is not valid. */
  readonly third: string;
  /** Has a table that is not valid, and a file whose object is missing: its tree cannot be read whole. */
  readonly unreadable: string;
  /** Changes a document that two tests read. */
  readonly tested: string;
  /** A commit of another branch. */
  readonly side: string;
  readonly git: (args: readonly string[]) => Promise<string>;
  readonly scope: (args: readonly string[], cwd?: string) => Promise<RunResult>;
}

/** The commits of the story, with the first head checked out and, on disk, a table without documents that is not committed. */
async function withRepo(fn: (repo: Repo) => Promise<void>): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), "fx-scope-"));
  const root = join(parent, "demo");
  const home = join(parent, "home");
  const env = { HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C" };
  const git: Repo["git"] = async (args) => {
    const result = await run("git", args, root, env);
    if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    return result.stdout.trim();
  };
  const write = async (files: Readonly<Record<string, string>>): Promise<void> => {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
  };
  /** Commits `files` on a new branch that starts at `from`. */
  const branch = async (name: string, from: string, files: Readonly<Record<string, string>>): Promise<string> => {
    await git(["switch", "-q", "-c", name, from]);
    await write(files);
    await git(["add", "-A"]);
    await git(["commit", "-q", "-m", name]);
    return git(["rev-parse", "HEAD"]);
  };
  try {
    await mkdir(home);
    await mkdir(root);
    await git(["init", "-q", "-b", "main"]);
    await git(["config", "user.name", "Ada"]);
    await git(["config", "user.email", "ada@example.com"]);
    await write({
      [TABLE_PATH]: TABLE,
      "docs/guide-a.md": "one\n",
      "docs/guide-b.md": "one\n",
      "src/data.txt": "one\n",
      "test/b.test.ts": 'read("guide-b.md");\n',
      [FORGING_TEST]: 'read("guide-b.md");\n',
    });
    await git(["add", "-A"]);
    await git(["commit", "-q", "-m", "base"]);
    const base = await git(["rev-parse", "HEAD"]);
    const first = await branch("first", base, { "docs/guide-a.md": "two\n" });
    const second = await branch("second", first, { "src/data.txt": "two\n", [TABLE_PATH]: TABLE.replace("  - path: docs/\n", "  - path: docs/\n  - path: src/\n") });
    const third = await branch("third", base, { [TABLE_PATH]: TABLE.replace("format: 1", "format: 2") });
    const unreadable = await branch("unreadable", base, { [TABLE_PATH]: TABLE.replace("format: 1", "format: 2"), "src/lost.txt": "lost\n" });
    const lost = await git(["rev-parse", `${unreadable}:src/lost.txt`]);
    const tested = await branch("tested", base, { "docs/guide-b.md": "two\n" });
    const side = await branch("side", base, { "docs/guide-a.md": "side\n" });
    await git(["switch", "-q", "first"]);
    await rm(join(root, ".git", "objects", lost.slice(0, 2), lost.slice(2)));
    await write({ [TABLE_PATH]: TABLE.replace("documents:\n  - path: docs/\n", "documents: []\n") });
    await fn({ parent, root, base, first, second, third, unreadable, tested, side, git, scope: (args, cwd = root) => fx(["check", "scope", ...args], cwd, env) });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

const lines = (result: RunResult): string[] => result.stdout.split("\n").filter((line) => line !== "");

/** The decisions of the JSON output, as the text output prints them. */
function decisions(scope: Scope): string[] {
  return [
    `kind ${scope.kind} ${scope.why}`,
    ...(scope.kind === "tested-document" ? scope.tests.map((path) => `test ${path.replaceAll("\n", " ")}`) : []),
    ...scope.checks.map((check) => `check ${check.id} ${check.run ? "run" : "not-needed"} ${check.why}`),
  ];
}

describe("REQ-067/S-1 fx check scope", () => {
  it("REQ-067/S-1/AC-5 starts only the checks of a document, by the committed table", async () => {
    await withRepo(async ({ base, first, scope }) => {
      const text = await scope(["--base", base, "--head", first]);
      expect(text.code, text.stderr).toBe(0);
      const [kind, secrets, ...others] = lines(text);
      expect(kind).toMatch(/^kind document \S/);
      expect(secrets).toMatch(/^check secrets run \S/);
      expect(others).toEqual(["typecheck", "lint", "unit", "workflows"].map((id) => `check ${id} not-needed only documents changed`));

      const json = await scope(["--base", base, "--head", first, "--json"]);
      expect(json.code, json.stderr).toBe(0);
      const decided = JSON.parse(json.stdout) as Scope;
      expect(decisions(decided)).toEqual(lines(text));
      expect(decided.files.map(({ path, kind: of }) => [path, of])).toEqual([["docs/guide-a.md", "document"]]);
      expect(decided.problems).toEqual([]);

      // The head is HEAD by default.
      const byDefault = await scope(["--base", base]);
      expect([byDefault.code, byDefault.stdout]).toEqual([0, text.stdout]);
    });
  });

  it("REQ-067/S-1/AC-5 does not let a change widen its own table, and refuses a table that is not valid", async () => {
    await withRepo(async ({ base, second, third, unreadable, scope }) => {
      const text = await scope(["--base", base, "--head", second]);
      expect(text.code, text.stderr).toBe(0);
      expect(lines(text)[0]).toMatch(/^kind code \S/);
      for (const id of ["secrets", "typecheck", "lint", "unit"]) expect(text.stdout).toMatch(new RegExp(`^check ${id} run \\S`, "m"));
      const json = await scope(["--base", base, "--head", second, "--json"]);
      expect(json.code, json.stderr).toBe(0);
      const decided = JSON.parse(json.stdout) as Scope;
      expect(decided.files.find((file) => file.path === "src/data.txt")?.kind).toBe("code");
      expect(decisions(decided)).toEqual(lines(text));

      const invalid = await scope(["--base", base, "--head", third]);
      expect(invalid.code, invalid.stderr).toBe(1);
      expect(lines(invalid)[0]).toMatch(/^kind code \S/);
      expect(lines(invalid).at(-1)).toMatch(/^\.factory\/check-scope\.yaml:\d+ SCOPE_TABLE_INVALID \S/);
      const invalidJson = await scope(["--base", base, "--head", third, "--json"]);
      expect(invalidJson.code, invalidJson.stderr).toBe(1);
      const { problems } = JSON.parse(invalidJson.stdout) as Scope;
      expect(problems.map(({ code, path }) => [code, path])).toEqual([["SCOPE_TABLE_INVALID", TABLE_PATH]]);

      // The table of the head is judged even when another file of its tree cannot be read.
      const partial = await scope(["--base", base, "--head", unreadable]);
      expect(lines(partial)[0]).toMatch(/^kind code \S/);
      for (const id of ["secrets", "typecheck", "lint", "unit", "workflows"]) expect(partial.stdout).toMatch(new RegExp(`^check ${id} run \\S`, "m"));
      expect(lines(partial).at(-1)).toMatch(/^\.factory\/check-scope\.yaml:\d+ SCOPE_TABLE_INVALID \S/);
      expect(partial.code, partial.stderr).toBe(1);
    });
  });

  it("REQ-067/S-1/AC-5 refuses with exit code 2 a wrong commit, a missing base and a folder outside a project", async () => {
    await withRepo(async ({ parent, root, base, first, side, git, scope }) => {
      const tree = await git(["rev-parse", `${base}^{tree}`]);
      const wrongCommits: readonly (readonly string[])[] = [
        ["--base", side, "--head", first],
        ["--base", "0123456789abcdef0123456789abcdef01234567", "--head", first],
        ["--base", base, "--head", "no-such-branch"],
        ["--base", tree, "--head", first],
      ];
      for (const args of wrongCommits) {
        for (const extra of [[], ["--json"]]) {
          const refused = await scope([...args, ...extra]);
          expect([refused.code, refused.stdout], args.join(" ")).toEqual([2, ""]);
          expect(refused.stderr, args.join(" ")).toContain("SCOPE_COMMIT");
        }
      }

      const missing = await scope(["--head", first]);
      expect([missing.code, missing.stdout]).toEqual([2, ""]);
      expect(missing.stderr).toContain("fx check scope --base <commit>");

      // A commit that is an option of git is never run as one.
      const option = await scope(["--base", "--output=leak.txt", "--head", first]);
      expect([option.code, option.stdout]).toEqual([2, ""]);
      expect(await readdir(root)).not.toContain("leak.txt");

      const outside = await scope(["--base", base], parent);
      expect([outside.code, outside.stdout]).toEqual([2, ""]);
      expect(outside.stderr).not.toBe("");
    });
  });

  it("REQ-067/S-1/AC-5 prints each test of a document on one line, whatever its name", async () => {
    await withRepo(async ({ base, tested, scope }) => {
      const text = await scope(["--base", base, "--head", tested]);
      expect(text.code, text.stderr).toBe(0);
      const [kind, ...rest] = lines(text);
      expect(kind).toMatch(/^kind tested-document \S/);
      expect(rest.slice(0, 2)).toEqual(["test test/b.test.ts", `test ${FORGING_TEST.replaceAll("\n", " ")}`]);
      expect(rest.slice(2).map((line) => line.split(" ").slice(0, 3).join(" "))).toEqual([
        "check secrets run",
        "check typecheck not-needed",
        "check lint not-needed",
        "check unit run",
        "check workflows not-needed",
      ]);
    });
  });
});

describe("the table of this repository", () => {
  it("starts the supply chain check on every file that the check reads, whatever its folder, its case or its kind", async () => {
    const tableText = await readFile(join(repoRoot, TABLE_PATH), "utf8");
    const read = [
      [".pnpmfile.cjs", ".pnpmfile.cjs/index.js", ".pnpmfile.mjs", ".PNPMFILE.cjs", "docs/.pnpmfile.cjs/a.md"],
      ["package.json", "docs/package.json", "package.yaml", "docs/Package.JSON5", ".npmrc", "docs/.NPMRC"],
      ["pnpm-workspace.yaml", "docs/action.yml", ".github/workflows/ci.yml"],
    ].flat();
    // With one test that holds a sign of the table in the tree, a file under docs/ that is no program is a document.
    // The sign is joined from pieces, so that this file holds none itself.
    const platformTest = { path: "packages/x/test/integration/mac.test.ts", mode: "100644", text: `run("${["sandbox", "exec"].join("-")}");\n` };
    const files = [...read.map((path) => ({ path, mode: "100644", text: "" })), platformTest];
    const missed = read.filter((path) => {
      expect(supplyKind(path), path).toBeDefined();
      const scope = decideScope({ tableText, headTableText: tableText, changes: [{ path, oldMode: undefined, newMode: "100644" }], files });
      return scope.checks.find(({ id }) => id === "supply-chain")?.run !== true;
    });
    expect(missed).toEqual([]);
  });
});
