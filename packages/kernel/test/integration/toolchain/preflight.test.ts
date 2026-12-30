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
const STEP_NAMES = ["clean", "merge", "scope", "records", "gates", "accepted", "typecheck", "lint", "unused", "sast", "test-linux", "test-macos", "flaky", "shellcheck", "npx"];
const LINE_1 = JSON.stringify({ n: 1 });
const LINE_2 = JSON.stringify({ n: 2 });
const LINE_3 = JSON.stringify({ n: 3 });

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** What `pnpm test:macos` prints at its end. */
const MACOS_RUN = "echo ' Test Files  2 passed (2)' && echo '      Tests  5 passed | 1 skipped (6)'";
const mac = process.platform === "darwin";

function packageJson(lint = "node -e 0", macos = MACOS_RUN): string {
  const scripts = { typecheck: "node -e 0", lint, unused: "node -e 0", "test:linux": "node -e 0", "test:macos": macos };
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

/**
 * The security scan needs the pinned Opengrep, which hosted Linux does not have: only a file of src/ starts it here. The
 * second line names the other files of these tests, because a code file that no pattern matches starts every check.
 */
const TABLE = [
  "format: 1",
  "documents: []",
  "checks:",
  "  - { ids: [sast], starts: [src/] }",
  '  - { ids: [others], starts: [.factory/, test/, main.txt, "**/*.json", "**/*.sh"] }',
  "",
].join("\n");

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
    { ".gitignore": "node_modules/\n", ".factory/check-scope.yaml": TABLE, "package.json": packageJson(), [STEPS_FILE]: `${LINE_1}\n${LINE_2}\n`, ...mainFiles },
    "initial",
  );
  git(["push", "-q", "-u", "origin", "main"], clone);
  git(["switch", "-q", "-c", "fx/REQ-010/S-1"], clone);
  commit(clone, { [STEPS_FILE]: `${LINE_1}\n${LINE_2}\n${LINE_3}\n` }, "add a step");
  return { parent, clone };
}

/** A folder with `ioreg` and `pmset` that answer for a chosen lid and power, so that the machine that runs these tests has no say. */
function machine(lid: "Yes" | "No" = "No", power = "AC Power", percent = 100): string {
  const bin = mkdtempSync(join(tmpdir(), "preflight-machine-"));
  dirs.push(bin);
  const answers = { ioreg: `"AppleClamshellState" = ${lid}`, pmset: `Now drawing from '${power}'\n -InternalBattery-0\t${String(percent)}%;` };
  for (const [tool, answer] of Object.entries(answers)) writeFileSync(join(bin, tool), `#!/bin/sh\ncat <<'END'\n${answer.replaceAll("\\n", "\n")}\nEND\n`, { mode: 0o755 });
  return bin;
}

function onMachine(bin: string): Readonly<Record<string, string>> {
  return { PATH: `${bin}:${process.env["PATH"] ?? ""}` };
}

function preflight(clone: string, env: Readonly<Record<string, string>> = onMachine(machine())): Promise<RunResult> {
  return run(PREFLIGHT, [], clone, env);
}

/** A PATH with the tools of the preflight only: no shellcheck and no opengrep. */
function fewTools(parent: string): string {
  const bin = join(parent, "bin");
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, "node"));
  for (const tool of ["git", "pnpm", "sh", "bash", "env", "dirname"]) {
    const found = spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
    if (found !== "") symlinkSync(realpathSync(found), join(bin, tool));
  }
  return bin;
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

  it("on macOS, starts no step and prints no block on a battery with the lid closed, and only warns on mains power", async () => {
    const { clone } = fixture();
    const closed = await preflight(clone, onMachine(machine("Yes", "Battery Power")));
    expect(closed.code).toBe(mac ? 1 : 0);
    expect(closed.stdout === "").toBe(mac);
    expect(/^preflight: refused: .*lid/.test(closed.stderr)).toBe(mac);
    const mains = await preflight(clone, onMachine(machine("Yes")));
    expect(mains.code).toBe(0);
    expect(/^preflight: warning: .*lid/m.test(mains.stderr)).toBe(mac);
    expect(mains.stdout).toMatch(/^result pass$/m);
  });

  it("gives the counts of the macOS tests, and fails the step when the command passed without running a test", async () => {
    const { clone } = fixture();
    expect(stepLine((await preflight(clone)).stdout, "test-macos")).toBe(mac ? "step test-macos pass pnpm test:macos exit 0, 2 test files and 5 tests passed" : "step test-macos skip not macOS");
    commit(clone, { "package.json": packageJson(undefined, "echo 'No test files found, exiting with code 0'") }, "an empty list");
    expect(stepLine((await preflight(clone)).stdout, "test-macos")).toBe(mac ? "step test-macos fail pnpm test:macos exit 0, but no test passed" : "step test-macos skip not macOS");
  });

  it("runs what the table of origin/main asks for: nothing for a document, its tests for a document that a test reads", async () => {
    const table = [
      "format: 1",
      "documents:",
      "  - path: docs/",
      "  - { path: read.md, tests: [test/integration/read.test.ts] }",
      "checks:",
      "  - { ids: [test-linux], starts: tests }",
      "  - { ids: [test-macos], starts: code }",
      '  - { ids: [typecheck, lint, unused, sast], starts: ["**/*.ts"] }',
      '  - { ids: [flaky, shellcheck, npx], starts: ["**/*.sh"] }',
      "",
    ].join("\n");
    const passing = 'import { it } from "vitest";\nit("reads", () => {});\n';
    const config = 'export default { test: { include: ["test/integration/**/*.test.ts"] } };\n';
    const scripts = JSON.stringify({ name: "demo", type: "module", scripts: { typecheck: "exit 1", lint: "exit 1", unused: "exit 1", "test:linux": "exit 1", "test:macos": "exit 1" } });
    const { clone } = fixture({ ".gitignore": "node_modules\n", ".factory/check-scope.yaml": table, "test/integration/read.test.ts": passing, "vitest.integration.config.ts": config, "package.json": scripts });
    symlinkSync(join(repoRoot, "node_modules"), join(clone, "node_modules"), "dir");
    git(["reset", "-q", "--hard", "origin/main"], clone);
    const skipped = (stdout: string): string[] => STEP_NAMES.filter((name) => stepLine(stdout, name) === `step ${name} skip not needed for this change`);
    // Off macOS the step test-macos has its own reason, "not macOS".
    const code = ["typecheck", "lint", "unused", "sast", "test-linux", ...(mac ? ["test-macos"] : []), "flaky", "shellcheck", "npx"];

    commit(clone, { "docs/a.md": "text\n" }, "a document");
    // A change of documents starts no test run, so the state of the machine does not matter.
    const document = await preflight(clone, onMachine(machine("Yes", "Battery Power", 5)));
    expect(document.stdout).toMatch(/^step scope pass document docs\/a\.md: /m);
    expect(skipped(document.stdout)).toEqual(code);
    expect(document.code).toBe(0);

    commit(clone, { "read.md": "text\n" }, "a document that a test reads");
    const tested = await preflight(clone);
    expect(skipped(tested.stdout)).toEqual(code.filter((name) => name !== "test-linux"));
    expect(stepLine(tested.stdout, "test-linux")).toBe("step test-linux pass only the tests that read a changed document, 1 files");
    expect(tested.code).toBe(0);

    commit(clone, { ".factory/check-scope.yaml": table.replace("  - path: docs/\n", "  - path: docs/\n  - path: src/\n"), "src/a.ts": "export {};\n" }, "code that calls itself a document");
    const changed = await preflight(clone);
    expect(changed.stdout).toMatch(/^step scope pass code /m);
    expect(stepLine(changed.stdout, "typecheck")).toBe("step typecheck fail pnpm typecheck exit 1");
    expect(changed.code).toBe(1);
  });

  it("fails the accepted step on a list that grew without a reason, and the unused step on a failing command", async () => {
    const list = (count: number): string => JSON.stringify({ "a.ts": { complexity: { count } } });
    const { clone } = fixture({ "eslint-suppressions.json": list(1) });
    commit(clone, { "eslint-suppressions.json": list(2) }, "accept one more");
    expect(expectFailedRun(await preflight(clone), "accepted")).toBe("step accepted fail fx check accepted exit 1");
    commit(clone, { "eslint-suppressions.json": list(1), "package.json": packageJson().replace('"unused": "node -e 0"', '"unused": "exit 1"') }, "unused code");
    expect(expectFailedRun(await preflight(clone), "unused")).toBe("step unused fail pnpm unused exit 1");
  });

  it("runs the security scan on a change that the table gives it, and fails when the scan did not pass", async () => {
    const { parent, clone } = fixture();
    const other = await preflight(clone);
    expect(stepLine(other.stdout, "sast")).toBe("step sast skip not needed for this change");
    expect(other.code).toBe(0);

    commit(clone, { "src/a.ts": "export {};\n" }, "code");
    const refused = await preflight(clone, { PATH: fewTools(parent) });
    expect(expectFailedRun(refused, "sast")).toBe("step sast fail fx check sast exit 1");
    expect(refused.stderr).toMatch(/^SAST_(BINARY_MISSING|PLATFORM) /m);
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
    const bin = fewTools(parent);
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
    commit(clone, { "run.sh": "npx cowsay\n" }, "call npx");
    const refused = await preflight(clone);
    expect(expectFailedRun(refused, "npx")).toBe("step npx fail 1 problem: run.sh:1: npx of cowsay, which is not a dependency of the repository");
    const lines = refused.stdout.split("\n");
    const shellcheck = lines.findIndex((line) => line.startsWith("step shellcheck "));
    expect(shellcheck).toBeGreaterThanOrEqual(0);
    expect(lines[shellcheck + 1]?.startsWith("step npx ")).toBe(true);

    commit(clone, { "run.sh": "npx left-pad\n" }, "call npx of a dependency");
    const passed = await preflight(clone);
    expect(stepLine(passed.stdout, "npx")).toBe("step npx pass");
  });
});
