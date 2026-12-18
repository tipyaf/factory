import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PROJECT_FILES, REQ, STORY } from "../../support/story-repo.ts";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const PREFLIGHT = join(repoRoot, "scripts", "preflight.sh");
const CHECKER = join(repoRoot, "scripts", "preflight-check.ts");
const STEPS_FILE = ".factory/state/steps.jsonl";
const STEP_NAMES = ["clean", "merge", "records", "gates", "typecheck", "lint", "test-linux", "test-macos", "flaky", "shellcheck", "npx"];
const LINE_1 = JSON.stringify({ n: 1 });
const LINE_2 = JSON.stringify({ n: 2 });
const LINE_3 = JSON.stringify({ n: 3 });

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function packageJson(lint = "node -e 0"): string {
  const scripts = { typecheck: "node -e 0", lint, "test:linux": "node -e 0", "test:macos": "node -e 0" };
  return JSON.stringify({ name: "demo", private: true, type: "module", scripts }, null, 2) + "\n";
}

function git(args: readonly string[], cwd: string): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function write(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

function commit(root: string, files: Readonly<Record<string, string>>, message: string): void {
  write(root, files);
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", message], root);
}

interface Fixture {
  /** The fixture's temporary folder, which holds the bare origin and the clone. */
  readonly parent: string;
  /** The clone, on its branch. */
  readonly clone: string;
}

/**
 * A clone of a bare `origin` whose `main` holds a two-line `steps.jsonl` and a `package.json` whose checks exit 0, on a
 * branch that adds one line to that file.
 */
function fixture(mainFiles: Readonly<Record<string, string>> = {}): Fixture {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "preflight-")));
  dirs.push(parent);
  git(["init", "-q", "--bare", "-b", "main", "origin.git"], parent);
  git(["clone", "-q", "origin.git", "clone"], parent);
  const clone = join(parent, "clone");
  git(["config", "user.name", "Ada"], clone);
  git(["config", "user.email", "ada@example.com"], clone);
  git(["config", "commit.gpgsign", "false"], clone);
  git(["switch", "-q", "-c", "main"], clone);
  commit(
    clone,
    { ".gitignore": "node_modules/\n", "package.json": packageJson(), [STEPS_FILE]: `${LINE_1}\n${LINE_2}\n`, ...mainFiles },
    "initial",
  );
  git(["push", "-q", "-u", "origin", "main"], clone);
  git(["switch", "-q", "-c", "fx/REQ-010/S-1"], clone);
  commit(clone, { [STEPS_FILE]: `${LINE_1}\n${LINE_2}\n${LINE_3}\n` }, "add a step");
  return { parent, clone };
}

function preflight(clone: string, env: Readonly<Record<string, string>> = {}): Promise<RunResult> {
  return run(PREFLIGHT, [], clone, env);
}

function stepLine(stdout: string, name: string): string | undefined {
  return stdout.split("\n").find((line) => line.startsWith(`step ${name} `));
}

function expectFailedRun(result: RunResult, step: string): string {
  expect(result.code).toBe(1);
  expect(result.stdout).toMatch(/^result fail$/m);
  for (const name of STEP_NAMES) expect(stepLine(result.stdout, name)).toBeDefined();
  const line = stepLine(result.stdout, step) ?? "";
  expect(line.startsWith(`step ${step} fail`)).toBe(true);
  return line;
}

describe("scripts/preflight.sh", () => {
  it("REQ-043/S-1/AC-2 prints a passing block for a clean branch, which the checker accepts for its head only", async () => {
    const { clone } = fixture();
    const result = await preflight(clone);
    expect(result.code).toBe(0);
    const head = git(["rev-parse", "HEAD"], clone);
    const base = git(["rev-parse", "origin/main"], clone);
    const lines = result.stdout.trimEnd().split("\n");
    expect(lines.at(-1)).toBe("<!-- /preflight -->");
    expect(lines).toContain(`head ${head}`);
    expect(lines).toContain(`base ${base}`);
    expect(lines).toContain("result pass");
    expect(stepLine(result.stdout, "records")?.startsWith("step records pass")).toBe(true);
    expect(stepLine(result.stdout, "gates")).toBe("step gates skip no request changed");

    const accepted = spawnSync(process.execPath, [CHECKER, "--head", head], { cwd: clone, input: result.stdout, encoding: "utf8" });
    expect(accepted.status).toBe(0);
    const refused = spawnSync(process.execPath, [CHECKER, "--head", base], { cwd: clone, input: result.stdout, encoding: "utf8" });
    expect(refused.status).toBe(1);
    expect(refused.stdout).toContain(`head is ${head}, expected ${base}`);
  });

  it("REQ-043/S-1/AC-3 fails the clean step on an uncommitted file and the merge step when origin/main moved ahead", async () => {
    const { clone } = fixture();
    writeFileSync(join(clone, "note.txt"), "draft\n");
    const dirty = await preflight(clone);
    expect(expectFailedRun(dirty, "clean")).toBe("step clean fail uncommitted changes: 1 paths");

    rmSync(join(clone, "note.txt"));
    git(["switch", "-q", "main"], clone);
    commit(clone, { "main.txt": "ahead\n" }, "main moves on");
    git(["push", "-q", "origin", "main"], clone);
    git(["switch", "-q", "fx/REQ-010/S-1"], clone);
    const behind = await preflight(clone);
    expect(expectFailedRun(behind, "merge")).toMatch(/^step merge fail origin\/main [0-9a-f]{7,40} is not merged/);
  });

  it("REQ-043/S-1/AC-3 fails the records step on a lost line of main and the lint step on a failing lint", async () => {
    const { clone } = fixture();
    commit(clone, { [STEPS_FILE]: `${LINE_2}\n${LINE_3}\n` }, "lose a line");
    const lost = await preflight(clone);
    expect(expectFailedRun(lost, "records")).toBe("step records fail .factory/state/steps.jsonl: line 1 of origin/main is missing");

    commit(clone, { [STEPS_FILE]: `${LINE_1}\n${LINE_2}\n${LINE_3}\n`, "package.json": packageJson("node -e process.exit(1)") }, "break lint");
    const lint = await preflight(clone);
    expectFailedRun(lint, "lint");
  });

  it("REQ-043/S-1/AC-4 fails the flaky step on an added test that fails every second run", async () => {
    const { parent, clone } = fixture();
    symlinkSync(join(repoRoot, "node_modules"), join(clone, "node_modules"), "dir");
    const counter = join(parent, "counter");
    const test = [
      'import { existsSync, readFileSync, writeFileSync } from "node:fs";',
      'import { expect, it } from "vitest";',
      `const counter = ${JSON.stringify(counter)};`,
      'it("passes on odd runs", () => {',
      '  const run = existsSync(counter) ? Number(readFileSync(counter, "utf8")) + 1 : 1;',
      "  writeFileSync(counter, String(run));",
      "  expect(run % 2).toBe(1);",
      "});",
      "",
    ].join("\n");
    commit(clone, { "test/flaky.test.ts": test }, "add a flaky test");
    const result = await preflight(clone);
    expect(expectFailedRun(result, "flaky")).toContain("test/flaky.test.ts");
  });

  it("REQ-043/S-1/AC-4 fails the gates step on a changed story without a specs gate", async () => {
    const { clone } = fixture({ ".factory/project.yaml": PROJECT_FILES[".factory/project.yaml"] ?? "" });
    const request = `${REQ}/request.md`;
    commit(clone, { [request]: PROJECT_FILES[request] ?? "", [STORY]: PROJECT_FILES[STORY] ?? "" }, "add a story");
    const result = await preflight(clone);
    expect(expectFailedRun(result, "gates")).toContain("REQ-010/S-1");
  });

  it("REQ-043/S-1/AC-4 fails the shellcheck step when shellcheck is not on the PATH", async () => {
    const { parent, clone } = fixture();
    commit(clone, { "run.sh": "#!/bin/sh\necho hello\n" }, "add a shell file");
    const bin = join(parent, "bin");
    mkdirSync(bin);
    symlinkSync(process.execPath, join(bin, "node"));
    for (const tool of ["git", "pnpm", "sh", "bash", "env", "dirname"]) {
      const found = spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
      if (found !== "") symlinkSync(realpathSync(found), join(bin, tool));
    }
    const result = await preflight(clone, { PATH: bin });
    expect(expectFailedRun(result, "shellcheck")).toBe("step shellcheck fail shellcheck is not installed (installing it needs the user's OK)");

    const body = ["#!/bin/sh", "# body line one of the script", "# body line two of the script", "# body line three of the script", 'echo "$1"', ""].join("\n");
    const renamed = fixture({ "run.sh": body });
    git(["mv", "run.sh", "tool.sh"], renamed.clone);
    commit(renamed.clone, { "tool.sh": `${body}echo $x\n` }, "rename and edit a shell file");
    expect(git(["diff", "--name-status", "origin/main...HEAD"], renamed.clone)).toMatch(/^R\d+\trun\.sh\ttool\.sh$/m);
    const afterRename = await preflight(renamed.clone, { PATH: bin });
    expect(expectFailedRun(afterRename, "shellcheck")).toBe("step shellcheck fail shellcheck is not installed (installing it needs the user's OK)");

    const accented = fixture();
    commit(accented.clone, { "déploy.sh": "#!/bin/sh\necho $x\n" }, "add a shell file with a non-ASCII name");
    const withAccent = await preflight(accented.clone, { PATH: bin });
    expect(expectFailedRun(withAccent, "shellcheck")).toBe("step shellcheck fail shellcheck is not installed (installing it needs the user's OK)");
  });

  it("REQ-043/S-2/AC-3 fails the npx step on a committed npx of a non-dependency and passes it for a dependency", async () => {
    const manifest = JSON.parse(packageJson()) as Record<string, unknown>;
    const withDependency = JSON.stringify({ ...manifest, devDependencies: { "left-pad": "1.3.0" } }, null, 2) + "\n";
    const { clone } = fixture({ "package.json": withDependency });
    commit(clone, { "run.sh": "#!/bin/sh\nnpx cowsay\n" }, "call npx");
    const refused = await preflight(clone);
    expect(expectFailedRun(refused, "npx")).toBe("step npx fail 1 problem: run.sh:1: npx of cowsay, which is not a dependency of the repository");
    const lines = refused.stdout.split("\n");
    const shellcheck = lines.findIndex((line) => line.startsWith("step shellcheck "));
    expect(shellcheck).toBeGreaterThanOrEqual(0);
    expect(lines[shellcheck + 1]?.startsWith("step npx ")).toBe(true);

    commit(clone, { "run.sh": "#!/bin/sh\nnpx left-pad\n" }, "call npx of a dependency");
    const passed = await preflight(clone);
    expect(stepLine(passed.stdout, "npx")).toBe("step npx pass");
  });
});
