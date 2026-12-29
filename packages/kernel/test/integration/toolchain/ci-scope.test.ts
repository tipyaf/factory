import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { childEnv, repoRoot } from "../../support/temp-workspace.ts";

// The parts of hosted CI follow the kind of the change (REQ-067; the kernel's page on code quality). The script of the step
// `scope` runs here on test repositories with the real kernel behind a stand-in of its base, and a stand-in of pnpm.

const SCRIPT = join(repoRoot, ".github", "scripts", "scope.sh");
const MAIN = "packages/kernel/src/cli/main.ts";

/** The base commit's kernel: it asks the real one, with the same arguments. */
const REAL_KERNEL = `import { spawnSync } from "node:child_process";
const run = spawnSync(process.execPath, [${JSON.stringify(join(repoRoot, MAIN))}, ...process.argv.slice(2)], { stdio: "inherit" });
process.exitCode = run.status ?? 1;
`;

/** A kernel that answers `text` and ends with `code`, whatever it is asked. */
const answers = (text: string, code = 0): string => `process.stdout.write(${JSON.stringify(text)});\nprocess.exitCode = ${String(code)};\n`;

const TABLE = `format: 1
documents:
  - path: docs/
  - path: GUIDE.md
    tests:
      - packages/kernel/test/unit/guide.test.ts
      - packages/kernel/test/integration/box/guide.test.ts
checks:
  - ids: [secrets]
    starts: always
  - ids: [test-linux]
    starts: tests
  - ids: [lint]
    starts: ["**/*.ts"]
`;

const BASE_FILES: Readonly<Record<string, string>> = {
  ".factory/check-scope.yaml": TABLE,
  ".factory/project.yaml": "format: 1\n",
  "package.json": '{ "type": "module" }\n',
  "docs/notes.md": "one\n",
  "GUIDE.md": "one\n",
  "src/code.ts": "export const one = 1;\n",
  "packages/kernel/test/unit/guide.test.ts": "// reads GUIDE.md\n",
  "packages/kernel/test/integration/box/guide.test.ts": "// reads GUIDE.md\n",
};

let tools = "";
const opened: string[] = [];

/** A fresh folder, removed after the tests. */
async function folder(): Promise<string> {
  const made = await realpath(await mkdtemp(join(tmpdir(), "fx-ci-scope-")));
  opened.push(made);
  return made;
}

beforeAll(async () => {
  tools = await folder();
  const pnpm = join(tools, "pnpm");
  // Notes where it ran and what it was asked; the install itself is not run here.
  await writeFile(pnpm, '#!/bin/sh\nprintf "%s\\n" "$PWD" "$*" >"$FAKE_PNPM_LOG"\nexit "${FAKE_PNPM_EXIT:-0}"\n');
  await chmod(pnpm, 0o755);
});

afterAll(async () => {
  for (const made of opened) await rm(made, { recursive: true, force: true });
});

interface Setup {
  /** Files of the pull request: `undefined` removes one. */
  readonly change: Readonly<Record<string, string | undefined>>;
  /** Files of the base that differ from the usual ones. */
  readonly base?: Readonly<Record<string, string | undefined>>;
  readonly event?: string;
  /** The branch the pull request is opened onto, `main` when not given; `null` leaves GITHUB_BASE_REF unset. */
  readonly baseRef?: string | null;
  /** Make the summary of the run a folder, so that nothing can be written to it. */
  readonly lockedSummary?: boolean;
  readonly installExit?: number;
  /** Check out the head of the pull request instead of the test merge commit. */
  readonly unmerged?: boolean;
}

interface Run {
  readonly status: number | null;
  readonly text: string;
  readonly outputs: Readonly<Record<string, string>>;
  readonly unit: readonly string[];
  readonly integration: readonly string[];
  /** Where pnpm ran and with which arguments, when it ran. */
  readonly install: readonly string[];
  readonly worktrees: number;
  /** What the script wrote in the summary of the run. */
  readonly summary: string;
}

const lines = (text: string): string[] => text.split("\n").filter((line) => line !== "");

async function run(setup: Setup): Promise<Run> {
  const workspace = await folder();
  const root = join(workspace, "repo");
  const temp = join(workspace, "temp");
  await mkdir(temp, { recursive: true });
  const git = (...args: string[]): string => {
    const identity = ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"];
    const done = spawnSync("git", [...identity, "-c", "init.defaultBranch=main", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8" });
    expect(done.status, `git ${args.join(" ")}: ${done.stderr}`).toBe(0);
    return done.stdout;
  };
  const commit = async (files: Readonly<Record<string, string | undefined>>, message: string): Promise<void> => {
    for (const [path, text] of Object.entries(files)) {
      if (text === undefined) {
        git("rm", "-q", "--", path);
        continue;
      }
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
      git("add", "--", path);
    }
    git("commit", "-q", "--allow-empty", "-m", message);
  };
  await mkdir(root, { recursive: true });
  git("init", "-q");
  // A file the setup gives as `undefined` is not in the base.
  const wanted: Record<string, string | undefined> = { ...BASE_FILES, [MAIN]: REAL_KERNEL, ...setup.base };
  await commit(Object.fromEntries(Object.entries(wanted).filter(([, text]) => text !== undefined)), "base");
  git("checkout", "-q", "-b", "change");
  await commit(setup.change, "change");
  if (setup.unmerged !== true) {
    // As GitHub checks out a pull request: the merge of the head into the base, the base its first parent.
    git("checkout", "-q", "--detach", "main");
    git("merge", "-q", "--no-ff", "-m", "test merge", "change");
  }

  const output = join(temp, "output");
  const log = join(temp, "pnpm.log");
  const summary = join(temp, "summary");
  await writeFile(output, "");
  if (setup.lockedSummary === true) await mkdir(summary);
  const env = childEnv({
    PATH: `${tools}:${dirname(process.execPath)}:${process.env["PATH"] ?? ""}`,
    GITHUB_EVENT_NAME: setup.event ?? "pull_request",
    GITHUB_OUTPUT: output,
    GITHUB_BASE_REF: setup.baseRef ?? "main",
    // Never the summary of the run that runs these tests.
    GITHUB_STEP_SUMMARY: summary,
    RUNNER_TEMP: temp,
    FAKE_PNPM_LOG: log,
    FAKE_PNPM_EXIT: String(setup.installExit ?? 0),
  });
  if (setup.baseRef === null) delete env["GITHUB_BASE_REF"];
  const done = spawnSync("bash", [SCRIPT], { cwd: root, env, encoding: "utf8" });
  const read = async (name: string): Promise<string[]> => lines(await readFile(join(temp, name), "utf8").catch(() => ""));
  return {
    status: done.status,
    text: `${done.stdout}${done.stderr}`,
    outputs: Object.fromEntries(lines(await readFile(output, "utf8")).map((line) => line.split("=", 2) as [string, string])),
    unit: await read("scope-unit.txt"),
    integration: await read("scope-integration.txt"),
    install: await read("pnpm.log"),
    worktrees: lines(git("worktree", "list")).length,
    summary: await readFile(summary, "utf8").catch(() => ""),
  };
}

const EVERYTHING = { code: "true", unit: "false", integration: "false" };
const DOCUMENT = { change: { "docs/notes.md": "two\n" } };

describe("REQ-067 the kind of the change in hosted CI", () => {
  it("leaves every code command out of a change of documents", async () => {
    const done = await run(DOCUMENT);
    expect(done.text).toContain("kind document docs/notes.md: no test reads it");
    expect(done.text).toContain("not run");
    expect(done.status).toBe(0);
    expect(done.outputs).toEqual({ code: "false", unit: "false", integration: "false" });
  });

  it("installs the kernel of the base outside the checkout, with no script, and leaves no worktree", async () => {
    const done = await run(DOCUMENT);
    expect(done.install).toHaveLength(2);
    expect(done.install[0]).toMatch(/\/temp\/scope-base$/);
    expect(done.install[1]).toBe("install --prod --frozen-lockfile --ignore-scripts --filter @factory/kernel");
    expect(done.worktrees).toBe(1);
  });

  it("gives the tests that read a changed document, unit and integration apart", async () => {
    const done = await run({ change: { "GUIDE.md": "two\n" } });
    expect(done.text).toContain("kind tested-document GUIDE.md: tests read it");
    expect(done.outputs).toEqual({ code: "false", unit: "true", integration: "true" });
    expect(done.unit).toEqual(["packages/kernel/test/unit/guide.test.ts"]);
    expect(done.integration).toEqual(["packages/kernel/test/integration/box/guide.test.ts"]);
    for (const test of [...done.unit, ...done.integration]) expect(done.text).toContain(test);
  });

  it("runs everything for a change of code", async () => {
    const done = await run({ change: { "src/code.ts": "export const one = 2;\n", "docs/notes.md": "two\n" } });
    expect(done.text).toContain("kind code: src/code.ts");
    expect(done.status).toBe(0);
    expect(done.outputs).toEqual(EVERYTHING);
  });

  it.each(["push", "workflow_dispatch", ""])("runs everything on the event `%s`, without asking", async (event) => {
    const done = await run({ ...DOCUMENT, event });
    expect(done.text).toContain("kind code: not a pull request");
    expect(done.outputs).toEqual(EVERYTHING);
    expect(done.install).toEqual([]);
  });

  it.each(["feature", "", null])("runs everything for a change of documents onto the base branch `%s`, without asking", async (baseRef) => {
    const done = await run({ ...DOCUMENT, baseRef });
    expect(done.text).toContain("kind code: the base branch is not main");
    expect(done.status).toBe(0);
    expect(done.outputs).toEqual(EVERYTHING);
    expect(done.install).toEqual([]);
  });

  it.each([
    ["documents", DOCUMENT, ["`document`", "docs/notes.md: no test reads it", "Not run: lint, unused code, types, unit tests, mutation dry run and integration tests"]],
    ["a tested document", { change: { "GUIDE.md": "two\n" } }, ["`tested-document`", "GUIDE.md: tests read it", "every test that reads no changed document"]],
    ["code", { change: { "src/code.ts": "export const one = 2;\n" } }, ["`code`", "src/code.ts", "Not run: nothing"]],
    ["a push", { ...DOCUMENT, event: "push" }, ["`code`", "not a pull request", "Not run: nothing"]],
  ])("writes the kind, why and what was not run in the summary of the run for %s", async (_case, setup, said) => {
    const done = await run(setup);
    for (const text of said) expect(done.summary).toContain(text);
  });

  it("writes no markdown nor HTML of a name of the change in the summary", async () => {
    const name = "docs/<img src=x>[a](b)*c*|\r# title.md";
    const done = await run({ change: { [name]: "x\n" } });
    expect(done.summary).toContain("img src");
    expect(done.summary).not.toMatch(/[<>[\]*|#\r]/);
    // The reason is one line of a code block: markdown in it is not read.
    expect(done.summary.split("\n").filter((line) => line.includes("img src"))).toEqual([expect.stringMatching(/^ {4}[^ ]/)]);
  });

  it.each([
    ["documents", DOCUMENT, { code: "false", unit: "false", integration: "false" }],
    ["a tested document", { change: { "GUIDE.md": "two\n" } }, { code: "false", unit: "true", integration: "true" }],
    ["code", { change: { "src/code.ts": "export const one = 2;\n" } }, EVERYTHING],
  ])("neither fails nor changes the answer when the summary cannot be written, for %s", async (_case, setup, outputs) => {
    const done = await run({ ...setup, lockedSummary: true });
    expect(done.status).toBe(0);
    expect(done.outputs).toEqual(outputs);
  });

  it("takes the kernel and the table from the base, never from the change", async () => {
    const lying = await run({ change: { [MAIN]: answers("kind document it says so\n"), "docs/notes.md": "two\n" } });
    expect(lying.text).toContain("kind code: ");
    expect(lying.outputs).toEqual(EVERYTHING);
    const table = TABLE.replace("  - path: docs/\n", "  - path: docs/\n  - path: src/\n");
    const widened = await run({ change: { ".factory/check-scope.yaml": table, "src/notes.txt": "x\n" } });
    expect(widened.outputs).toEqual(EVERYTHING);
  });

  it.each([
    ["the kernel fails", { [MAIN]: answers("kind document all fine\n", 1) }, "gave no answer"],
    ["the kernel says nothing", { [MAIN]: answers("") }, "no known kind"],
    ["the kind is unknown", { [MAIN]: answers("kind documents all\n") }, "no known kind"],
    ["the kind is not on the first line", { [MAIN]: answers("warning\nkind document x\n") }, "no known kind"],
    ["a tested document comes with no test", { [MAIN]: answers("kind tested-document x\n") }, "no test"],
    ["a test is outside the test folders", { [MAIN]: answers("kind tested-document x\ntest src/code.ts\n") }, "src/code.ts"],
    ["a test is no file", { [MAIN]: answers("kind tested-document x\ntest scripts/test/unit/gone.test.ts\n") }, "gone.test.ts"],
    ["a test is an option", { [MAIN]: answers("kind tested-document x\ntest --config=packages/a/test/unit/b.test.ts\n") }, "--config"],
    ["the base has no kernel", { [MAIN]: undefined }, "gave no answer"],
    ["the base has no table", { ".factory/check-scope.yaml": undefined }, "kind code: the base has no readable"],
  ])("runs everything when %s", async (_case, base, said) => {
    const done = await run({ ...DOCUMENT, base });
    expect(done.text).toContain(said);
    expect(done.status).toBe(0);
    expect(done.outputs).toEqual(EVERYTHING);
  });

  it("runs everything when the kernel of the base cannot be installed", async () => {
    const done = await run({ ...DOCUMENT, installExit: 1 });
    expect(done.text).toContain("kind code: the kernel of the base cannot be installed");
    expect(done.outputs).toEqual(EVERYTHING);
  });

  it("runs everything when the checkout is not the test merge of the pull request", async () => {
    const done = await run({ ...DOCUMENT, unmerged: true });
    expect(done.text).toContain("kind code: the checkout is not a merge commit");
    expect(done.outputs).toEqual(EVERYTHING);
  });
});

interface Step {
  readonly id?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly with?: Readonly<Record<string, unknown>>;
}

interface Workflow {
  readonly on: unknown;
  readonly jobs: Readonly<Record<string, { readonly if?: string; readonly steps: readonly Step[] }>>;
}

const workflow = async (): Promise<Workflow> => parse(await readFile(join(repoRoot, ".github", "workflows", "ci.yml"), "utf8")) as Workflow;

const PARTS = ["lint", "unit", "integration"];

const CODE = "steps.scope.outputs.code != 'false'";

type Outputs = Readonly<Record<string, string>>;

/** Each `if` of the steps of the parts, as GitHub reads it: an output that was not written is the empty text. */
const CONDITIONS: Readonly<Record<string, (outputs: Outputs, shard: number) => boolean>> = {
  [CODE]: (outputs) => outputs["code"] !== "false",
  [`${CODE} || steps.scope.outputs.unit == 'true'`]: (outputs) => outputs["code"] !== "false" || outputs["unit"] === "true",
  [`${CODE} || (steps.scope.outputs.integration == 'true' && matrix.shard == 1)`]: (outputs, shard) =>
    outputs["code"] !== "false" || (outputs["integration"] === "true" && shard === 1),
  "steps.scope.outputs.unit == 'true'": (outputs) => outputs["unit"] === "true",
  "steps.scope.outputs.integration == 'true' && matrix.shard == 1": (outputs, shard) => outputs["integration"] === "true" && shard === 1,
};

function runs(condition: string | undefined, outputs: Outputs, shard: number): boolean {
  if (condition === undefined) return true;
  const known = CONDITIONS[condition];
  expect(known, condition).toBeDefined();
  return known?.(outputs, shard) ?? false;
}

/** The `run` of each step of a part that runs, after the step `scope`. */
async function commands(job: string, outputs: Outputs, shard = 1): Promise<string[]> {
  const { steps } = (await workflow()).jobs[job] ?? { steps: [] };
  return steps.filter((step) => step.id !== "scope" && step.run !== undefined && runs(step.if, outputs, shard)).map((step) => step.run?.trim() ?? "");
}

describe("REQ-067 the parts of hosted CI", () => {
  it("decides in each part before anything of the change is installed, with the history it needs", async () => {
    const { jobs } = await workflow();
    for (const job of PARTS) {
      const { steps, if: condition } = jobs[job] ?? { steps: [], if: "absent" };
      expect(condition, job).toBeUndefined();
      expect(steps[0]?.with, job).toEqual({ "fetch-depth": 2, "persist-credentials": false });
      const at = steps.findIndex((step) => step.id === "scope");
      expect(steps[at], job).toEqual({ name: "Kind of the change", id: "scope", run: "bash .github/scripts/scope.sh" });
      expect(steps.slice(0, at).filter((step) => step.run !== undefined), job).toEqual([]);
    }
    // The secret scan is whole for every kind.
    expect(jobs["secrets"]?.if).toBeUndefined();
    expect(jobs["secrets"]?.steps.filter((step) => step.if?.includes("scope") === true || step.run?.includes("scope.sh") === true)).toEqual([]);
  });

  it("has no filter of paths", async () => {
    expect((await workflow()).on).toEqual({ pull_request: null, push: { branches: ["main"] }, workflow_dispatch: null });
  });

  it.each([
    ["code", EVERYTHING],
    ["no answer at all", {}],
  ])("runs every command but the ones of the documents for %s", async (_case, outputs) => {
    const { jobs } = await workflow();
    for (const job of PARTS) {
      const steps = jobs[job]?.steps.filter((step) => step.id !== "scope" && step.run !== undefined) ?? [];
      const all = steps.filter((step) => step.if === undefined || step.if.startsWith(CODE)).map((step) => step.run?.trim());
      for (const shard of [1, 2, 3]) expect(await commands(job, outputs, shard), job).toEqual(all);
    }
    expect(await commands("lint", outputs)).toContain("pnpm lint");
    expect(await commands("unit", outputs)).toContain("pnpm exec vitest run");
  });

  it("runs no command for a change of documents", async () => {
    for (const job of PARTS) for (const shard of [1, 2, 3]) expect(await commands(job, { code: "false", unit: "false", integration: "false" }, shard), job).toEqual([]);
  });

  it("runs only the tests that read a changed document", async () => {
    const outputs = { code: "false", unit: "true", integration: "true" };
    expect(await commands("lint", outputs)).toEqual([]);
    const unit = await commands("unit", outputs);
    expect(unit).toHaveLength(2);
    expect(unit[0]).toBe("pnpm install --frozen-lockfile");
    expect(unit[1]).toBe('xargs pnpm exec vitest run <"$RUNNER_TEMP/scope-unit.txt"');
    const first = await commands("integration", outputs, 1);
    expect(first).toHaveLength(3);
    expect(first[1]).toContain("bubblewrap");
    expect(first[2]).toBe('xargs pnpm exec vitest run -c vitest.integration.linux.config.ts <"$RUNNER_TEMP/scope-integration.txt"');
    for (const shard of [2, 3]) expect(await commands("integration", outputs, shard)).toEqual([]);
    expect(await commands("integration", { code: "false", unit: "true", integration: "false" }, 1)).toEqual([]);
    expect(await commands("unit", { code: "false", unit: "false", integration: "true" })).toEqual([]);
  });
});
