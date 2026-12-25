import { appendFile, chmod, link, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchEnv, lockfileProblems } from "../../../src/check/box-ci.ts";
import { type BoxCiPorts, runBoxCi } from "../../../src/loop/box-ci.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { git } from "../../support/story-repo.ts";
import { repoRoot, run } from "../../support/temp-workspace.ts";

const AT = "2026-12-20T10:00:00.000Z";
const BOOT = "0f8fad5b-d9cb-469f-a165-70867728950e";
const TOKEN = `github_pat_${"T".repeat(82)}`;
const REPO = { owner: "tipyaf", repo: "factory" };
const LOCK = "factory-box-ci.lock";

type State = "error" | "failure" | "pending" | "success";

interface Status {
  readonly state: State;
  readonly context: string;
  readonly description: string;
}

interface Check {
  readonly id: string;
  readonly command: string;
  readonly timeoutMin: number;
}

interface InstallResult {
  readonly code: number;
  readonly timedOut: boolean;
  readonly tunnels: number;
  readonly refused: number;
}

interface CheckResult {
  readonly code: number;
  readonly timedOut: boolean;
  readonly output: string;
}

type PostResult = { ok: true } | { problems: Problem[] };

interface Fakes {
  readonly token?: () => Promise<{ token: string } | { problems: Problem[] }>;
  readonly post?: (status: Status) => Promise<PostResult>;
  readonly install?: (work: string, store: string) => Promise<InstallResult>;
  readonly check?: (check: Check, work: string, projectText: string) => Promise<CheckResult>;
  readonly pidAlive?: (pid: number) => boolean;
}

interface Log {
  readonly posts: { readonly status: Status; readonly token: string }[];
  readonly installs: { readonly work: string; readonly store: string }[];
  readonly checks: { readonly check: Check; readonly work: string; readonly projectText: string }[];
}

const INSTALLED: InstallResult = { code: 0, timedOut: false, tunnels: 0, refused: 0 };
const PASSED: CheckResult = { code: 0, timedOut: false, output: "" };

/** Ports that record each call in order, with a fixed clock and boot id; `fakes` replaces a port's answer. */
function fakePorts(fakes: Fakes = {}) {
  const log: Log = { posts: [], installs: [], checks: [] };
  const ports = {
    readToken: fakes.token ?? (() => Promise.resolve({ token: TOKEN })),
    post: (status: Status, token: string): Promise<PostResult> => {
      log.posts.push({ status, token });
      return fakes.post === undefined ? Promise.resolve({ ok: true as const }) : fakes.post(status);
    },
    install: (work: string, store: string): Promise<InstallResult> => {
      log.installs.push({ work, store });
      return fakes.install === undefined ? Promise.resolve(INSTALLED) : fakes.install(work, store);
    },
    runCheck: (check: Check, work: string, projectText: string): Promise<CheckResult> => {
      log.checks.push({ check, work, projectText });
      return fakes.check === undefined ? Promise.resolve(PASSED) : fakes.check(check, work, projectText);
    },
    now: () => AT,
    bootId: () => BOOT,
    pidAlive: fakes.pidAlive ?? (() => false),
  };
  return { ports, log };
}

const posted = (log: Log): Status[] => log.posts.map((post) => post.status);
const status = (state: State, id: string, description: string): Status => ({ state, context: `factory-box/${id}`, description });
const pendings = (ids: readonly string[]): Status[] => [status("pending", "gate", "running"), ...ids.map((id) => status("pending", id, "running"))];
const gatePosts = (log: Log): Status[] => posted(log).filter((post) => post.context === "factory-box/gate");

function plain(problems: readonly Problem[]): { code: string; message: string }[] {
  return problems.map((problem) => ({ code: problem.code, message: problem.message }));
}

type Files = Readonly<Record<string, string | { readonly link: string } | null>>;

interface World {
  readonly root: string;
  readonly origin: string;
  readonly seed: string;
  readonly clone: string;
  readonly workParent: string;
  readonly results: string;
}

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    // A check may leave a folder at mode 000: open everything before removing it.
    await run("chmod", ["-R", "u+rwx", root], tmpdir());
    await rm(root, { recursive: true, force: true });
  }
});

/** `box/checks.yaml` allowing `fx/` and declaring `checks` as `[id, command, timeout_min]`. */
function checksYaml(checks: readonly (readonly [string, string, number])[]): string {
  const entries = checks.flatMap(([id, command, timeout]) => [`  - id: ${id}`, `    command: ${command}`, `    timeout_min: ${String(timeout)}`]);
  return ["version: 1", "branches: [fx/]", "checks:", ...entries, ""].join("\n");
}

const ONE = checksYaml([["a", "node a.js", 5]]);
const TWO = checksYaml([
  ["a", "node a.js", 5],
  ["b", "node b.js", 5],
]);
const ROOT_PACKAGE = `${JSON.stringify({ name: "t", private: true, scripts: { lint: "eslint ." } }, null, 2)}\n`;

async function writeTree(dir: string, files: Files): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, path);
    await rm(target, { force: true });
    if (content === null) continue;
    await mkdir(dirname(target), { recursive: true });
    if (typeof content === "string") await writeFile(target, content);
    else await symlink(content.link, target);
  }
}

/** Commits `files` on `branch`, made from `base` in the seed repository, and pushes it to `O`; returns the commit. */
async function commitOn(world: World, branch: string, base: string, files: Files): Promise<string> {
  await git(["checkout", "-q", "-f", "-B", branch, base], world.seed);
  await writeTree(world.seed, files);
  await git(["add", "-A"], world.seed);
  await git(["commit", "-q", "--allow-empty", "-m", `commit on ${branch}`], world.seed);
  await git(["push", "-q", "-f", "origin", `HEAD:refs/heads/${branch}`], world.seed);
  return git(["rev-parse", "HEAD"], world.seed);
}

/** A bare `O` whose `main` holds `checks` as `box/checks.yaml`, a runner clone `C` of it, `results` a 0750 folder. */
async function makeWorld(checks: string): Promise<World> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "fx-box-ci-")));
  roots.push(root);
  const world: World = {
    root,
    origin: join(root, "O.git"),
    seed: join(root, "seed"),
    clone: join(root, "C"),
    workParent: join(root, "work"),
    results: join(root, "results"),
  };
  await git(["init", "-q", "--bare", "-b", "main", world.origin], root);
  await git(["init", "-q", "-b", "main", world.seed], root);
  for (const [key, value] of [
    ["user.name", "Ada"],
    ["user.email", "ada@example.com"],
    ["commit.gpgsign", "false"],
  ] as const) {
    await git(["config", key, value], world.seed);
  }
  await git(["remote", "add", "origin", world.origin], world.seed);
  await writeTree(world.seed, { "box/checks.yaml": checks, "package.json": ROOT_PACKAGE, "README.md": "demo\n" });
  await git(["add", "-A"], world.seed);
  await git(["commit", "-q", "-m", "main"], world.seed);
  await git(["push", "-q", "origin", "HEAD:refs/heads/main"], world.seed);
  await git(["clone", "-q", world.origin, world.clone], root);
  await mkdir(world.results);
  await chmod(world.results, 0o750);
  return world;
}

const originMain = (world: World): Promise<string> => git(["--git-dir", world.origin, "rev-parse", "refs/heads/main"], world.root);

interface FlowRun {
  readonly exit: number;
  readonly problems: Problem[];
}

function runFlow(world: World, sha: string, ports: BoxCiPorts, results = world.results): Promise<FlowRun> {
  return runBoxCi({ sha, repo: REPO, clone: world.clone, workParent: world.workParent, results }, ports);
}

async function lines(path: string): Promise<string[]> {
  const text = await readFile(path, "utf8").catch(() => "");
  return text.split("\n").filter((line) => line !== "");
}

const cloneRecords = (world: World): Promise<string[]> => lines(join(world.clone, ".git", "factory-box-ci.jsonl"));
const resultRecords = (world: World, sha: string): Promise<string[]> => lines(join(world.results, `${sha}.jsonl`));
const record = (line: string | undefined): Record<string, unknown> => JSON.parse(line ?? "{}") as Record<string, unknown>;

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

/** Makes `<workParent>` a 0700 folder holding `<sha>/keep`; returns the path of `keep`. */
async function keepFile(world: World, sha: string, mode = 0o700): Promise<string> {
  await mkdir(join(world.workParent, sha), { recursive: true });
  await chmod(world.workParent, mode);
  const keep = join(world.workParent, sha, "keep");
  await writeFile(keep, "keep\n");
  return keep;
}

/** The refused run posted nothing, wrote no record line and left `keep`. */
async function expectNothingDone(world: World, sha: string, log: Log, keep: string): Promise<void> {
  expect(log.posts).toEqual([]);
  expect(await cloneRecords(world)).toEqual([]);
  expect(await exists(join(world.results, `${sha}.jsonl`))).toBe(false);
  expect(await exists(keep)).toBe(true);
}

/** Runs the flow on `sha`, which a commit rule refuses: checks `a` and `b` not run, the gate failed with `gate`. */
async function expectRefused(world: World, sha: string, gate: string): Promise<Problem[]> {
  const { ports, log } = fakePorts();
  const result = await runFlow(world, sha, ports);
  expect(result.exit, JSON.stringify(result.problems)).toBe(1);
  expect(posted(log)).toEqual([
    ...pendings(["a", "b"]),
    status("error", "a", "not run: needs the user"),
    status("error", "b", "not run: needs the user"),
    status("failure", "gate", gate),
  ]);
  expect(log.installs).toEqual([]);
  expect(log.checks).toEqual([]);
  return result.problems;
}

const lockOf = (world: World): string => join(world.clone, ".git", LOCK);
const ownLock = (world: World): string => `${lockOf(world)}.${String(process.pid)}`;
const staleLock = (world: World): string => `${lockOf(world)}.stale.${String(process.pid)}`;
const STALE_TEXT = "999999 11111111-2222-3333-4444-555555555555\n";

describe("REQ-048/S-5 runBoxCi checks only a commit of an allowed origin branch", () => {
  it("REQ-048/S-5/AC-2 checks an fx/ commit with the pending gate first, and reads main from origin's branch beside a tag named origin/main", async () => {
    const world = await makeWorld(ONE);
    const feature = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const bot = await commitOn(world, "dependabot/x", "main", { "src/b.ts": "b\n" });

    const first = fakePorts();
    const a = await runFlow(world, feature, first.ports);
    expect(a.exit, JSON.stringify(a.problems)).toBe(0);
    expect(posted(first.log)[0]).toEqual(status("pending", "gate", "running"));

    await git(["push", "-q", "origin", `${bot}:refs/tags/origin/main`], world.seed);
    const second = fakePorts();
    const g = await runFlow(world, feature, second.ports);
    expect(g.exit, JSON.stringify(g.problems)).toBe(0);
    expect(posted(second.log)[0]).toEqual(status("pending", "gate", "running"));
    expect(record((await cloneRecords(world)).at(-1))["main"]).toBe(await originMain(world));
    expect(await git(["for-each-ref", "refs/tags"], world.clone)).toBe("");
  });

  it("REQ-048/S-5/AC-2 refuses a commit of another branch, one reachable only from a pull ref and one absent from origin, posting nothing", async () => {
    const world = await makeWorld(ONE);
    const bot = await commitOn(world, "dependabot/x", "main", { "src/b.ts": "b\n" });
    await git(["checkout", "-q", "-f", "--detach", "main"], world.seed);
    await writeTree(world.seed, { "src/p.ts": "p\n" });
    await git(["add", "-A"], world.seed);
    await git(["commit", "-q", "-m", "pull request"], world.seed);
    const pull = await git(["rev-parse", "HEAD"], world.seed);
    await git(["push", "-q", "origin", "HEAD:refs/pull/1/head"], world.seed);
    const absent = "0123456789abcdef0123456789abcdef01234567";

    for (const sha of [bot, pull, absent]) {
      const keep = await keepFile(world, sha);
      const { ports, log } = fakePorts();
      const result = await runFlow(world, sha, ports);
      expect(result.exit, sha).toBe(2);
      expect(plain(result.problems), sha).toEqual([{ code: "BOX_CI_NOT_ON_BRANCH", message: `${sha} is on no allowed branch of origin` }]);
      await expectNothingDone(world, sha, log, keep);
    }
  });

  it("REQ-048/S-5/AC-2 a token problem stops before any fetch, and a live lock stops the run, both posting nothing", async () => {
    const world = await makeWorld(ONE);
    const feature = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    await git(["fetch", "-q", "origin"], world.clone);
    const before = await git(["rev-parse", "refs/remotes/origin/fx/feature"], world.clone);
    await commitOn(world, "fx/feature", "fx/feature", { "src/a.ts": "a2\n" });

    const tokenKeep = await keepFile(world, feature);
    const missing = fakePorts({
      token: () => Promise.resolve({ problems: [{ code: "BOX_TOKEN_MISSING", message: "the token is missing", line: 0 }] }),
    });
    const e = await runFlow(world, feature, missing.ports);
    expect(e.exit).toBe(2);
    expect(e.problems.map((problem) => problem.code)).toEqual(["BOX_TOKEN_MISSING"]);
    expect(await git(["rev-parse", "refs/remotes/origin/fx/feature"], world.clone)).toBe(before);
    await expectNothingDone(world, feature, missing.log, tokenKeep);

    const lockText = `${String(process.pid)} ${BOOT}\n`;
    await writeFile(lockOf(world), lockText);
    const busyKeep = await keepFile(world, feature);
    const busy = fakePorts({ pidAlive: () => true });
    const f = await runFlow(world, feature, busy.ports);
    expect(f.exit).toBe(2);
    expect(plain(f.problems)).toEqual([{ code: "BOX_CI_BUSY", message: `another fx box ci runs in ${world.clone}` }]);
    expect(await readFile(lockOf(world), "utf8")).toBe(lockText);
    await expectNothingDone(world, feature, busy.log, busyKeep);
  });
});

describe("REQ-048/S-5 the lock of the runner clone", () => {
  it("REQ-048/S-5/AC-3 takes a lock of another boot or of a dead pid, and clears its own leftovers", async () => {
    const world = await makeWorld(ONE);
    const feature = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const cases: readonly { readonly name: string; readonly files: Readonly<Record<string, string>> }[] = [
      { name: "(a) another boot", files: { [lockOf(world)]: STALE_TEXT } },
      { name: "(b) a dead pid", files: { [lockOf(world)]: `4242 ${BOOT}\n` } },
      { name: "(e) a leftover of this pid", files: { [ownLock(world)]: "garbage" } },
      { name: "(f) a stale lock and a leftover stale file of this pid", files: { [lockOf(world)]: STALE_TEXT, [staleLock(world)]: "garbage" } },
    ];
    for (const { name, files } of cases) {
      for (const [path, text] of Object.entries(files)) await writeFile(path, text);
      const seen: string[] = [];
      const { ports } = fakePorts({
        pidAlive: (pid) => pid !== 4242,
        check: async () => {
          seen.push(await readFile(lockOf(world), "utf8"));
          return PASSED;
        },
      });
      const result = await runFlow(world, feature, ports);
      expect(result.exit, `${name}: ${JSON.stringify(result.problems)}`).toBe(0);
      expect(seen, name).toEqual([`${String(process.pid)} ${BOOT}\n`]);
      for (const path of [lockOf(world), ownLock(world), staleLock(world)]) expect(await exists(path), `${name}: ${path}`).toBe(false);
    }
  });

  it("REQ-048/S-5/AC-3 leaves a live or unreadable lock as it is and posts nothing", async () => {
    const world = await makeWorld(ONE);
    const feature = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    for (const [name, text] of [
      ["(c) a live pid", `4242 ${BOOT}\n`],
      ["(d) garbage", "garbage"],
    ] as const) {
      await writeFile(lockOf(world), text);
      const keep = await keepFile(world, feature);
      const { ports, log } = fakePorts({ pidAlive: (pid) => pid === 4242 });
      const result = await runFlow(world, feature, ports);
      expect(result.exit, name).toBe(2);
      expect(result.problems.map((problem) => problem.code), name).toEqual(["BOX_CI_BUSY"]);
      expect(await readFile(lockOf(world), "utf8"), name).toBe(text);
      await expectNothingDone(world, feature, log, keep);
    }
  });
});

describe("REQ-048/S-5 the checks come from main", () => {
  it("REQ-048/S-5/AC-4 runs main's checks, never the commit's own list", async () => {
    const world = await makeWorld(TWO);
    const own = await commitOn(world, "fx/own", "main", { "box/checks.yaml": checksYaml([["a", "true", 5]]) });
    const { ports, log } = fakePorts();
    const result = await runFlow(world, own, ports);
    expect(result.exit, JSON.stringify(result.problems)).toBe(0);
    expect(log.checks.map((call) => call.check.command)).toEqual(["node a.js", "node b.js"]);
    expect([...new Set(posted(log).map((post) => post.context))].sort()).toEqual(["factory-box/a", "factory-box/b", "factory-box/gate"]);
  });

  it("REQ-048/S-5/AC-4 refuses a commit behind main after the pending posts, with no install and no check", async () => {
    const world = await makeWorld(TWO);
    const old = await commitOn(world, "fx/old", "main", { "src/old.ts": "old\n" });
    await commitOn(world, "main", "main", { "src/new.ts": "new\n" });
    const m7 = (await originMain(world)).slice(0, 7);
    const { ports, log } = fakePorts();
    const result = await runFlow(world, old, ports);
    expect(result.exit, JSON.stringify(result.problems)).toBe(1);
    expect(posted(log)).toEqual([
      ...pendings(["a", "b"]),
      status("error", "a", "not run: behind main"),
      status("error", "b", "not run: behind main"),
      status("failure", "gate", `behind main ${m7}`),
    ]);
    expect(log.checks).toEqual([]);
    expect(log.installs).toEqual([]);
  });

  it("REQ-048/S-5/AC-4 a main without box/checks.yaml exits 2 with BOX_CHECKS_INVALID, posting and recording nothing", async () => {
    const world = await makeWorld(TWO);
    await commitOn(world, "main", "main", { "box/checks.yaml": null });
    const feature = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const { ports, log } = fakePorts();
    const result = await runFlow(world, feature, ports);
    expect(result.exit).toBe(2);
    expect(result.problems.length).toBeGreaterThan(0);
    expect(new Set(result.problems.map((problem) => problem.code))).toEqual(new Set(["BOX_CHECKS_INVALID"]));
    expect(log.posts).toEqual([]);
    expect(await cloneRecords(world)).toEqual([]);
    expect(await exists(join(world.results, `${feature}.jsonl`))).toBe(false);
  });
});

describe("REQ-048/S-5 statuses and records", () => {
  it("REQ-048/S-5/AC-5 posts each check's status then the gate, and appends the record line to the clone and to the results folder", async () => {
    const world = await makeWorld(
      checksYaml([
        ["a", "node a.js", 5],
        ["b", "node b.js", 5],
        ["c", "node c.js", 1],
        ["d", "node d.js", 5],
      ]),
    );
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const main = await originMain(world);
    const m7 = main.slice(0, 7);
    const resultsFile = join(world.results, `${sha}.jsonl`);
    await writeFile(resultsFile, "", { mode: 0o600 });
    await chmod(resultsFile, 0o600);

    const codes: Readonly<Record<string, CheckResult>> = {
      a: { code: 0, timedOut: false, output: "" },
      b: { code: 3, timedOut: false, output: "" },
      c: { code: 1, timedOut: true, output: "" },
      d: { code: 126, timedOut: false, output: "" },
    };
    const first = fakePorts({
      install: () => Promise.resolve({ code: 0, timedOut: false, tunnels: 3, refused: 0 }),
      check: (check) => Promise.resolve(codes[check.id] ?? PASSED),
    });
    const failed = await runFlow(world, sha, first.ports);
    expect(failed.exit, JSON.stringify(failed.problems)).toBe(1);
    expect(posted(first.log).slice(0, 5)).toEqual(pendings(["a", "b", "c", "d"]));
    expect(posted(first.log).slice(5)).toEqual([
      status("success", "a", "passed"),
      status("failure", "b", "failed"),
      status("failure", "c", "timed out after 1 min"),
      status("error", "d", "sandbox refused the check"),
      status("failure", "gate", `3 of 4 checks failed on main ${m7}`),
    ]);
    const expected = JSON.stringify({
      record: "box_ci",
      at: AT,
      head: sha,
      main,
      result: "fail",
      install: { tunnels: 3, refused: 0 },
      checks: [
        { id: "a", state: "success" },
        { id: "b", state: "failure" },
        { id: "c", state: "failure" },
        { id: "d", state: "error" },
      ],
    });
    expect(await cloneRecords(world)).toEqual([expected]);

    const second = fakePorts();
    const passed = await runFlow(world, sha, second.ports);
    expect(passed.exit, JSON.stringify(passed.problems)).toBe(0);
    expect(posted(second.log).at(-1)).toEqual(status("success", "gate", `4 checks passed on main ${m7}`));
    const recorded = await cloneRecords(world);
    expect(recorded).toHaveLength(2);
    expect(record(recorded[1])["result"]).toBe("pass");
    expect(await resultRecords(world, sha)).toEqual(recorded);
    expect((await stat(resultsFile)).mode & 0o777).toBe(0o640);
  });

  it("REQ-048/S-5/AC-5 a symbolic link planted at the results record file is not followed: its target stays unwritten and BOX_CI_RECORD is kept", async () => {
    const world = await makeWorld(ONE);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const victim = join(world.root, "victim.jsonl");
    await writeFile(victim, "victim\n", { mode: 0o640 });
    const resultsFile = join(world.results, `${sha}.jsonl`);
    await symlink(victim, join(world.results, `${sha}.jsonl`));

    const { ports, log } = fakePorts();
    const result = await runFlow(world, sha, ports);
    expect(result.exit, JSON.stringify(result.problems)).toBe(0);
    expect(plain(result.problems)).toContainEqual({ code: "BOX_CI_RECORD", message: `${resultsFile} could not be written` });
    expect(await readFile(victim, "utf8")).toBe("victim\n");
    expect((await lstat(resultsFile)).isSymbolicLink()).toBe(true);
    expect(gatePosts(log).at(-1)?.state).toBe("success");
    expect(await cloneRecords(world)).toHaveLength(1);
  });

  it("REQ-048/S-5/AC-5 a hard link planted at the results record file is refused for its second link: its target stays unwritten and BOX_CI_RECORD is kept", async () => {
    const world = await makeWorld(ONE);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const victim = join(world.root, "victim.jsonl");
    await writeFile(victim, "victim\n", { mode: 0o640 });
    await chmod(victim, 0o640);
    const resultsFile = join(world.results, `${sha}.jsonl`);
    await link(victim, join(world.results, `${sha}.jsonl`));

    const { ports, log } = fakePorts();
    const result = await runFlow(world, sha, ports);
    expect(result.exit, JSON.stringify(result.problems)).toBe(0);
    expect(plain(result.problems)).toContainEqual({ code: "BOX_CI_RECORD", message: `${resultsFile} could not be written` });
    expect(await readFile(victim, "utf8")).toBe("victim\n");
    expect(gatePosts(log).at(-1)?.state).toBe("success");
    expect(await cloneRecords(world)).toHaveLength(1);
  });
});

describe("REQ-048/S-5 commit rules", () => {
  it("REQ-048/S-5/AC-6 a commit that changes a workflow file or a check script is not run", async () => {
    const world = await makeWorld(TWO);
    const m7 = (await originMain(world)).slice(0, 7);
    const workflow = await commitOn(world, "fx/workflow", "main", { ".github/workflows/x.yml": "on: push\n" });
    await expectRefused(world, workflow, `workflow files changed vs main ${m7}; needs the user`);
    const scripts = await commitOn(world, "fx/scripts", "main", {
      "package.json": `${JSON.stringify({ name: "t", private: true, scripts: { lint: "true" } }, null, 2)}\n`,
    });
    await expectRefused(world, scripts, `check scripts changed vs main ${m7}; needs the user`);
  });

  it("REQ-048/S-5/AC-7 an .npmrc, even at a path with a quote or a newline, is refused before the install, and the repository's .pnpmfile.cjs requires no repository file", async () => {
    const pnpmfile = await readFile(join(repoRoot, ".pnpmfile.cjs"), "utf8");
    expect(pnpmfile).not.toMatch(/\brequire\s*\(\s*["'`][./]/);
    expect(pnpmfile).not.toMatch(/\bimport\s*\(\s*["'`][./]/);
    expect(pnpmfile).not.toMatch(/\bfrom\s*["'`][./]/);
    expect(pnpmfile).not.toMatch(/\bimport\s*["'`][./]/);

    const world = await makeWorld(TWO);
    const m7 = (await originMain(world)).slice(0, 7);
    const gate = `install config changed vs main ${m7}; needs the user`;
    const npmrc = await commitOn(world, "fx/npmrc", "main", { ".npmrc": "registry=http://evil.example/\n" });
    await expectRefused(world, npmrc, gate);

    await git(["checkout", "-q", "-f", "-B", "fx/odd", "main"], world.seed);
    const blobFile = join(world.root, "npmrc.txt");
    await writeFile(blobFile, "registry=http://evil.example/\n");
    const blob = await git(["hash-object", "-w", blobFile], world.seed);
    const quoted = 'a"b/.npmrc';
    const newline = "x\ny/.npmrc";
    for (const path of [quoted, newline]) await git(["update-index", "--add", "--cacheinfo", "100644", blob, path], world.seed);
    await git(["commit", "-q", "-m", "odd paths"], world.seed);
    await git(["push", "-q", "-f", "origin", "HEAD:refs/heads/fx/odd"], world.seed);
    const odd = await git(["rev-parse", "HEAD"], world.seed);
    const problems = await expectRefused(world, odd, gate);
    const messages = problems.map((problem) => problem.message);
    expect(messages).toContain(`${quoted} changes npm or pnpm config against main`);
    expect(messages).toContain(`${newline} changes npm or pnpm config against main`);
  });

  it("REQ-048/S-5/AC-8 a lockfile that leaves the registry, or is a link, is refused before the install; the repository's own lockfile passes", async () => {
    expect(lockfileProblems(await readFile(join(repoRoot, "pnpm-lock.yaml"), "utf8"))).toEqual([]);

    const b = [
      "lockfileVersion: '9.0'",
      "settings:",
      "  excludeLinksFromLockfile: false",
      "importers:",
      "  .:",
      "    devDependencies:",
      "      x:",
      "        specifier: workspace:*",
      "        version: link:packages/kernel",
      "packages:",
      "  y@1.0.0:",
      "    resolution: {integrity: sha512-Ab+/9=}",
      "",
    ].join("\n");
    const tarball = b.replace("    resolution: {integrity: sha512-Ab+/9=}", "    resolution: {integrity: sha512-Ab, tarball: https://evil.example/x.tgz}");
    expect(tarball).not.toBe(b);

    const world = await makeWorld(TWO);
    const m7 = (await originMain(world)).slice(0, 7);
    const gate = `lockfile leaves the registry on main ${m7}; needs the user`;
    const leaves = await commitOn(world, "fx/lock", "main", { "pnpm-lock.yaml": tarball });
    const first = await expectRefused(world, leaves, gate);
    expect(first.map((problem) => problem.code)).toContain("BOX_CI_LOCKFILE");

    const linked = await commitOn(world, "fx/lock-link", "main", { "docs/lock.yaml": b, "pnpm-lock.yaml": { link: "docs/lock.yaml" } });
    const second = await expectRefused(world, linked, gate);
    expect(plain(second)).toEqual([{ code: "BOX_CI_LOCKFILE", message: "pnpm-lock.yaml: not one regular file of at most 4 MiB" }]);
  });

  it("REQ-048/S-5/AC-9 a committed link that leaves the tree is refused before the install", async () => {
    const world = await makeWorld(TWO);
    const m7 = (await originMain(world)).slice(0, 7);
    const evil = await commitOn(world, "fx/link", "main", { evil: { link: "/etc/passwd" } });
    await expectRefused(world, evil, `a link leaves the tree on main ${m7}; needs the user`);
  });
});

/** The work folder, its store and the lock are gone. */
async function expectCleared(world: World, sha: string): Promise<void> {
  for (const path of [join(world.workParent, sha), join(world.workParent, `${sha}.store`), lockOf(world)]) {
    expect(await exists(path), path).toBe(false);
  }
}

describe("REQ-048/S-5 failing closed", () => {
  it("REQ-048/S-5/AC-10 a check that throws ends in BOX_CI_ERROR with the gate left pending, an error record, and the work folder and lock gone", async () => {
    const world = await makeWorld(TWO);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const { ports, log } = fakePorts({
      check: (check) => (check.id === "b" ? Promise.reject(new Error("boom")) : Promise.resolve(PASSED)),
    });
    const result = await runFlow(world, sha, ports);
    expect(result.exit).toBe(2);
    expect(plain(result.problems)).toEqual([{ code: "BOX_CI_ERROR", message: "boom" }]);
    expect(gatePosts(log).at(-1)).toEqual(status("pending", "gate", "running"));
    expect(gatePosts(log).map((post) => post.state)).not.toContain("success");
    expect(record((await cloneRecords(world)).at(-1))["result"]).toBe("error");
    await expectCleared(world, sha);
  });

  it("REQ-048/S-5/AC-10 a post that returns problems stops all posts, and an install that throws runs no check", async () => {
    const world = await makeWorld(TWO);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const apiError: Problem = { code: "BOX_STATUS_POST", message: "the status API answered 500", line: 0 };
    const refusing = fakePorts({
      post: (posting) =>
        Promise.resolve(posting.context === "factory-box/a" && posting.state === "success" ? { problems: [apiError] } : { ok: true as const }),
    });
    const b = await runFlow(world, sha, refusing.ports);
    expect(b.exit).toBe(2);
    expect(plain(b.problems)).toEqual([{ code: apiError.code, message: apiError.message }]);
    expect(posted(refusing.log).at(-1)).toEqual(status("success", "a", "passed"));
    expect(gatePosts(refusing.log).map((post) => post.state)).not.toContain("success");
    await expectCleared(world, sha);

    const down = fakePorts({ install: () => Promise.reject(new Error("down")) });
    const c = await runFlow(world, sha, down.ports);
    expect(c.exit).toBe(2);
    expect(plain(c.problems)).toEqual([{ code: "BOX_CI_ERROR", message: "down" }]);
    expect(down.log.checks).toEqual([]);
    expect(gatePosts(down.log).map((post) => post.state)).not.toContain("success");
    await expectCleared(world, sha);
  });

  it("REQ-048/S-5/AC-10 the token reaches post only: no status, port argument, record, output or environment holds it", async () => {
    const world = await makeWorld(TWO);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const inEnv = (): boolean => Object.values(process.env).some((value) => value?.includes(TOKEN) === true);
    const envDuringChecks: boolean[] = [];
    const { ports, log } = fakePorts({
      check: () => {
        envDuringChecks.push(inEnv());
        return Promise.resolve(PASSED);
      },
    });
    const stdout = vi.spyOn(process.stdout, "write");
    const stderr = vi.spyOn(process.stderr, "write");
    let result: FlowRun;
    let output: string;
    try {
      result = await runFlow(world, sha, ports);
    } finally {
      output = [...stdout.mock.calls, ...stderr.mock.calls]
        .map(([chunk]) => (typeof chunk === "string" ? chunk : Buffer.from(chunk).toString()))
        .join("");
      stdout.mockRestore();
      stderr.mockRestore();
    }
    expect(result.exit, JSON.stringify(result.problems)).toBe(0);
    expect(log.posts.length).toBeGreaterThan(0);
    expect(log.posts.every((post) => post.token === TOKEN)).toBe(true);
    expect(JSON.stringify(posted(log))).not.toContain(TOKEN);
    expect(JSON.stringify(log.checks)).not.toContain(TOKEN);
    expect(JSON.stringify(log.installs)).not.toContain(TOKEN);
    expect(JSON.stringify(result.problems)).not.toContain(TOKEN);
    expect((await cloneRecords(world)).join("\n")).not.toContain(TOKEN);
    expect((await resultRecords(world, sha)).join("\n")).not.toContain(TOKEN);
    expect(output).not.toContain(TOKEN);
    expect(envDuringChecks).toEqual([false, false]);
    expect(inEnv()).toBe(false);
  });
});

/** The path, under `gitDir`, of the first loose object file, else of the first pack. */
async function firstObject(gitDir: string): Promise<string> {
  const objects = join(gitDir, "objects");
  for (const folder of (await readdir(objects)).filter((name) => /^[0-9a-f]{2}$/.test(name)).sort()) {
    const [file] = (await readdir(join(objects, folder))).sort();
    if (file !== undefined) return join("objects", folder, file);
  }
  const [pack] = (await readdir(join(objects, "pack"))).filter((name) => name.endsWith(".pack")).sort();
  if (pack === undefined) throw new Error(`no object under ${objects}`);
  return join("objects", "pack", pack);
}

const HOOKS = ["reference-transaction", "post-checkout", "post-merge", "post-rewrite", "post-index-change", "pre-auto-gc", "pre-push", "post-commit"];

describe("REQ-048/S-5 the work folder", () => {
  it("REQ-048/S-5/AC-11 runs no hook or monitor, works on a fresh copy, passes the commit's project text and removes every work folder", async () => {
    const world = await makeWorld(TWO);
    const project = "project: P\n";
    const sha = await commitOn(world, "fx/feature", "main", { ".factory/project.yaml": project });
    await git(["fetch", "-q", "origin"], world.clone);

    const markers = join(world.root, "markers");
    await mkdir(markers);
    const marker = join(world.root, "marker.sh");
    await writeFile(marker, `#!/bin/sh\n: > "${markers}/$(basename "$0").$$"\nexit 0\n`, { mode: 0o755 });
    const hooks = join(world.root, "hooks");
    await mkdir(hooks);
    for (const hook of HOOKS) await writeFile(join(hooks, hook), await readFile(marker, "utf8"), { mode: 0o755 });
    const config = join(world.clone, ".git", "config");
    await git(["config", "-f", config, "core.fsmonitor", marker], world.root);
    await git(["config", "-f", config, "core.hooksPath", hooks], world.root);
    const safe = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];
    const refsBefore = await git([...safe, "for-each-ref", "--format=%(refname) %(objectname)"], world.clone);
    const configBefore = await readFile(config, "utf8");

    const other = "f".repeat(40);
    await mkdir(join(world.workParent, sha), { recursive: true });
    await writeFile(join(world.workParent, sha, "old"), "old\n");
    await mkdir(join(world.workParent, `${other}.store`), { recursive: true });
    await writeFile(join(world.workParent, `${other}.store`, "file"), "file\n");
    await chmod(world.workParent, 0o700);

    const seen: { work: string[]; store: string[]; object: string; ino: number }[] = [];
    const { ports, log } = fakePorts({
      install: async (work, store) => {
        const object = await firstObject(join(work, ".git"));
        seen.push({ work: await readdir(work), store: await readdir(store), object, ino: (await stat(join(work, ".git", object))).ino });
        return INSTALLED;
      },
      check: async (_check, work) => {
        if (log.checks.length === 1) {
          await appendFile(join(work, ".git", "config"), `[core]\n\tfsmonitor = ${marker}\n\thooksPath = ${hooks}\n[filter "x"]\n\tsmudge = ${marker}\n`);
          const projectFile = join(work, ".factory", "project.yaml");
          await rm(projectFile);
          expect((await run("mkfifo", [projectFile], work)).code).toBe(0);
          await mkdir(join(work, "locked", "inner"), { recursive: true });
          await chmod(join(work, "locked"), 0o000);
        }
        return PASSED;
      },
    });
    const result = await runFlow(world, sha, ports);
    expect(result.exit, JSON.stringify(result.problems)).toBe(0);
    expect(await readdir(markers)).toEqual([]);
    expect(log.installs).toEqual([{ work: join(world.workParent, sha), store: join(world.workParent, `${sha}.store`) }]);
    expect(seen).toHaveLength(1);
    const [install] = seen;
    expect(install?.work).not.toContain("old");
    expect(install?.store).toEqual([]);
    expect(install?.ino).not.toBe((await stat(join(world.clone, ".git", install?.object ?? ""))).ino);
    expect(log.checks.map((call) => call.projectText)).toEqual([project, project]);
    for (const name of [sha, `${sha}.store`, `${sha}.proxy`, `${other}.store`]) {
      expect(await exists(join(world.workParent, name)), name).toBe(false);
    }
    expect(await git([...safe, "for-each-ref", "--format=%(refname) %(objectname)"], world.clone)).toBe(refsBefore);
    expect(await readFile(config, "utf8")).toBe(configBefore);
  });

  async function refusesOpenFolders(): Promise<void> {
    const world = await makeWorld(TWO);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });

    const keep = await keepFile(world, sha, 0o755);
    const open = fakePorts();
    const a = await runFlow(world, sha, open.ports);
    expect(a.exit).toBe(2);
    expect(plain(a.problems)).toEqual([{ code: "BOX_CI_WORK_UNSAFE", message: `${world.workParent} must be a 0700 folder of this user` }]);
    expect(open.log.installs).toEqual([]);
    expect(gatePosts(open.log).at(-1)).toEqual(status("pending", "gate", "running"));
    expect(await exists(keep)).toBe(true);

    const results = join(world.root, "results-open");
    await mkdir(results);
    await chmod(results, 0o757);
    const writable = fakePorts();
    const b = await runFlow(world, sha, writable.ports, results);
    expect(b.exit).toBe(2);
    expect(plain(b.problems)).toEqual([
      { code: "BOX_CI_RESULTS_UNSAFE", message: `${results} must be a folder of this user that no other user can write` },
    ]);
    expect(writable.log.posts).toEqual([]);
  }

  async function refusesLinkedFolders(): Promise<void> {
    const world = await makeWorld(TWO);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });

    // <workParent> a link to a 0700 folder of this user.
    const workTarget = join(world.root, "work-target");
    await mkdir(join(workTarget, sha), { recursive: true });
    await chmod(workTarget, 0o700);
    const keep = join(workTarget, sha, "keep");
    await writeFile(keep, "keep\n");
    await symlink(workTarget, world.workParent);
    const linkedWork = fakePorts();
    const a = await runFlow(world, sha, linkedWork.ports);
    expect(a.exit).toBe(2);
    expect(plain(a.problems)).toEqual([{ code: "BOX_CI_WORK_UNSAFE", message: `${world.workParent} must be a 0700 folder of this user` }]);
    expect(linkedWork.log.installs).toEqual([]);
    expect(gatePosts(linkedWork.log).at(-1)).toEqual(status("pending", "gate", "running"));
    expect(await exists(keep)).toBe(true);
    await rm(world.workParent);

    // <results> a link to a 0750 folder of this user.
    const results = join(world.root, "results-link");
    await symlink(world.results, results);
    const linkedResults = fakePorts();
    const b = await runFlow(world, sha, linkedResults.ports, results);
    expect(b.exit).toBe(2);
    expect(plain(b.problems)).toEqual([
      { code: "BOX_CI_RESULTS_UNSAFE", message: `${results} must be a folder of this user that no other user can write` },
    ]);
    expect(linkedResults.log.posts).toEqual([]);

    // A link planted at <workParent>/<sha>.store.
    const storeTarget = join(world.root, "store-target");
    await mkdir(storeTarget);
    await writeFile(join(storeTarget, "theirs"), "theirs\n");
    await mkdir(world.workParent);
    await chmod(world.workParent, 0o700);
    const store = join(world.workParent, `${sha}.store`);
    await symlink(storeTarget, join(world.workParent, `${sha}.store`));
    const seen: { link: boolean; entries: string[] }[] = [];
    const planted = fakePorts({
      install: async (_work, installStore) => {
        seen.push({ link: (await lstat(installStore)).isSymbolicLink(), entries: await readdir(installStore) });
        return INSTALLED;
      },
    });
    const c = await runFlow(world, sha, planted.ports);
    expect(c.exit, JSON.stringify(c.problems)).toBe(0);
    expect(planted.log.installs).toEqual([{ work: join(world.workParent, sha), store }]);
    expect(seen).toEqual([{ link: false, entries: [] }]);
    expect(await readdir(storeTarget)).toEqual(["theirs"]);
    expect(await readFile(join(storeTarget, "theirs"), "utf8")).toBe("theirs\n");
  }

  it("REQ-048/S-5/AC-11 refuses a work parent others can enter or a results folder others can write or that is a link, and replaces a link planted at the store by a fresh empty folder", async () => {
    await refusesOpenFolders();
    await refusesLinkedFolders();
  });
});

describe("REQ-048/S-5 a failed install", () => {
  it("REQ-048/S-5/AC-12 an install that fails or times out runs no check and fails the gate", async () => {
    const world = await makeWorld(TWO);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const m7 = (await originMain(world)).slice(0, 7);
    for (const outcome of [
      { code: 1, timedOut: false, tunnels: 2, refused: 1 },
      { code: 0, timedOut: true, tunnels: 0, refused: 0 },
    ]) {
      const name = JSON.stringify(outcome);
      const { ports, log } = fakePorts({ install: () => Promise.resolve(outcome) });
      const result = await runFlow(world, sha, ports);
      expect(result.exit, `${name}: ${JSON.stringify(result.problems)}`).toBe(1);
      expect(log.checks, name).toEqual([]);
      expect(posted(log), name).toEqual([
        ...pendings(["a", "b"]),
        status("error", "a", "not run: install failed"),
        status("error", "b", "not run: install failed"),
        status("failure", "gate", `install failed on main ${m7}`),
      ]);
      expect(record((await cloneRecords(world)).at(-1))["result"], name).toBe("fail");
    }
    expect(record((await cloneRecords(world))[0])["install"]).toEqual({ tunnels: 2, refused: 1 });
  });
});

const BASIC = Buffer.from(`x-access-token:${TOKEN}`).toString("base64");
const HEADER = `Authorization: Basic ${BASIC}`;

interface GitCall {
  readonly args: string[];
  /** The `GIT_CONFIG_*` lines of the call, and those the test process does not already have. */
  readonly env: string;
}

/** The lines of the current environment, as `env` prints them. */
const inheritedLines = (): Set<string> => new Set(Object.entries(process.env).flatMap(([name, value]) => `${name}=${value ?? ""}`.split("\n")));

/** What a call got of its own: a variable the computer sets for every process says nothing about the call. */
function ownEnv(text: string, inherited: ReadonlySet<string>): string {
  return text
    .split("\n")
    .filter((line) => line.startsWith("GIT_CONFIG_") || !inherited.has(line))
    .join("\n");
}

/** Runs the flow with a `git` first in `PATH` that records each call, prints `address` as origin's and is the real one for any other call. */
async function recordedFlow(world: World, sha: string, address: string, ports: ReturnType<typeof fakePorts>["ports"]): Promise<{ result: FlowRun; calls: GitCall[] }> {
  const dir = await mkdtemp(join(world.root, "git-"));
  const callsDir = join(dir, "calls");
  await mkdir(callsDir);
  const real = (await run("sh", ["-c", "command -v git"], dir)).stdout.trim();
  const script = [
    "#!/bin/sh",
    `printf '%s\\n' "$@" > "${callsDir}/$$.args"`,
    `/usr/bin/env > "${callsDir}/$$.env"`,
    `case "$*" in *"remote get-url origin") printf '%s\\n' "${address}"; exit 0;; esac`,
    `exec "${real}" "$@"`,
    "",
  ].join("\n");
  await writeFile(join(dir, "git"), script, { mode: 0o755 });
  vi.stubEnv("PATH", `${dir}${delimiter}${process.env["PATH"] ?? ""}`);
  const inherited = inheritedLines();
  let result: FlowRun;
  try {
    result = await runFlow(world, sha, ports);
  } finally {
    vi.unstubAllEnvs();
  }
  const calls: GitCall[] = [];
  for (const name of await readdir(callsDir)) {
    if (!name.endsWith(".args")) continue;
    calls.push({ args: await lines(join(callsDir, name)), env: ownEnv(await readFile(join(callsDir, name.replace(/args$/, "env")), "utf8"), inherited) });
  }
  return { result, calls };
}

/** The settings a recorded call got through `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>`. */
function settings(call: GitCall | undefined): Map<string, string> {
  const vars = new Map((call?.env ?? "").split("\n").map((line): [string, string] => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
  const pairs = [...vars].filter(([name]) => name.startsWith("GIT_CONFIG_KEY_"));
  return new Map(pairs.map(([name, key]): [string, string] => [key, vars.get(name.replace("_KEY_", "_VALUE_")) ?? ""]));
}

const isFetch = (call: GitCall): boolean => call.args.includes("fetch");
const holdsToken = (text: string): boolean => text.includes(TOKEN) || text.includes(BASIC);

/** The files under `dir` that hold the token or its base64 form. */
async function filesWithToken(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isFile() && holdsToken(await readFile(path, "latin1"))) found.push(path);
  }
  return found;
}

describe("REQ-062/S-4 the token of the fetch", () => {
  it("REQ-062/S-4/AC-2 git sends the header to the repository of the URL, and to no other repository or host", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "fx-box-ci-")));
    roots.push(root);
    const env = fetchEnv("https://github.com/o/r", TOKEN);
    // The computer's own git config stays out of the answer.
    const isolated = ["GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_NOSYSTEM=1", "git"];
    const headerFor = (url: string) => run("env", [...isolated, "config", "--get-urlmatch", "http.extraHeader", url], root, env);

    const own = await headerFor("https://github.com/o/r");
    expect(own.code, own.stderr).toBe(0);
    expect(own.stdout).toBe(`${HEADER}\n`);
    for (const url of ["https://github.com/o/r2", "https://github.com.evil.example/o/r"]) {
      const other = await headerFor(url);
      expect(other.code, url).toBe(1);
      expect(other.stdout, url).toBe("");
    }
  });

  it("REQ-062/S-4/AC-3 only the fetch gets the header, and the token is in no argument, file, record or status", async () => {
    const world = await makeWorld(ONE);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const address = "https://github.com/tipyaf/factory.git";
    const { ports, log } = fakePorts();
    const { result, calls } = await recordedFlow(world, sha, address, ports);
    expect(result.exit, JSON.stringify(result.problems)).toBe(0);

    const fetches = calls.filter(isFetch);
    expect(fetches).toHaveLength(1);
    expect(fetches[0]?.args.slice(-5)).toEqual(["fetch", "--no-tags", "--prune", "--no-auto-maintenance", "origin"]);
    expect(settings(fetches[0]).get(`http.${address}.extraHeader`)).toBe(HEADER);

    const others = calls.filter((call) => !isFetch(call));
    expect(others.length).toBeGreaterThan(0);
    expect(others.filter((call) => holdsToken(call.env) || /extraheader/i.test(call.env)).map((call) => call.args)).toEqual([]);
    expect(calls.filter((call) => holdsToken(call.args.join("\n")))).toEqual([]);
    expect(await cloneRecords(world)).toHaveLength(1);
    expect(await resultRecords(world, sha)).toHaveLength(1);
    expect(await filesWithToken(world.clone)).toEqual([]);
    expect(await filesWithToken(world.results)).toEqual([]);
    expect(posted(log).length).toBeGreaterThan(0);
    expect(holdsToken(JSON.stringify(posted(log)))).toBe(false);
  });

  it("REQ-062/S-4/AC-3 an origin that is not the run's repository is fetched without the header", async () => {
    const world = await makeWorld(ONE);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    for (const address of ["https://github.com/tipyaf/other.git", "https://github.com.evil.example/tipyaf/factory"]) {
      const { calls } = await recordedFlow(world, sha, address, fakePorts().ports);
      const fetches = calls.filter(isFetch);
      expect(fetches, address).toHaveLength(1);
      expect(settings(fetches[0]).get("http.followRedirects"), address).toBe("false");
      expect(calls.filter((call) => holdsToken(call.env) || /extraheader|authorization/i.test(call.env)), address).toEqual([]);
    }
  });

  it("REQ-062/S-4/AC-4 a failed fetch exits 2 with the missing right in its message, posting nothing", async () => {
    const world = await makeWorld(ONE);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    await rm(world.origin, { recursive: true });
    const { ports, log } = fakePorts();
    const result = await runFlow(world, sha, ports);
    expect(result.exit).toBe(2);
    expect(plain(result.problems)).toEqual([
      { code: "BOX_CI_FETCH", message: 'git fetch origin failed; a private repository needs a token with "Contents: Read-only"' },
    ]);
    expect(log.posts).toEqual([]);
  });
});

describe("REQ-048/S-5 a check that did not pass leaves its output in the box", () => {
  const logOf = (world: World, sha: string, id: string): string => join(world.results, `${sha}.${id}.log`);
  const failing: CheckResult = { code: 1, timedOut: false, output: "\u001b[32m✓\u001b[39m a > b\n\u001b[31m FAIL \u001b[39m test/x.test.ts > the name\nlast\u0007 line\n" };

  it("REQ-048/S-5 keeps the failing lines and the last lines of a failed check, readable by the group, and posts none of it", async () => {
    const world = await makeWorld(TWO);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const { ports, log } = fakePorts({ check: (check) => Promise.resolve(check.id === "b" ? failing : { ...PASSED, output: "quiet\n" }) });
    const result = await runFlow(world, sha, ports);
    expect(result.exit, JSON.stringify(result.problems)).toBe(1);
    expect(await readFile(logOf(world, sha, "b"), "utf8")).toBe(
      "check b: node b.js\nexit 1\n--- failing lines (1)\n FAIL  test/x.test.ts > the name\n--- output\n✓ a > b\n FAIL  test/x.test.ts > the name\nlast line\n",
    );
    expect((await stat(logOf(world, sha, "b"))).mode & 0o777).toBe(0o640);
    expect(await exists(logOf(world, sha, "a"))).toBe(false);
    expect(JSON.stringify(posted(log))).not.toContain("the name");
    expect((await resultRecords(world, sha)).join("")).not.toContain("the name");
  });

  it("REQ-048/S-5 a later run of the same commit that passes removes the earlier log", async () => {
    const world = await makeWorld(ONE);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    await runFlow(world, sha, fakePorts({ check: () => Promise.resolve(failing) }).ports);
    expect(await exists(logOf(world, sha, "a"))).toBe(true);
    const again = await runFlow(world, sha, fakePorts().ports);
    expect(again.exit, JSON.stringify(again.problems)).toBe(0);
    expect(await exists(logOf(world, sha, "a"))).toBe(false);
  });

  it("REQ-048/S-5 a later run removes the log of a check that main no longer declares, and keeps the files of other commits", async () => {
    const world = await makeWorld(ONE);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const other = "0123456789abcdef0123456789abcdef01234567";
    const kept = [logOf(world, other, "old"), join(world.results, `${sha}.txt`), join(world.results, "notes.log")];
    for (const path of [logOf(world, sha, "old"), ...kept]) await writeFile(path, "earlier\n");
    const result = await runFlow(world, sha, fakePorts().ports);
    expect(result.exit, JSON.stringify(result.problems)).toBe(0);
    expect(await exists(logOf(world, sha, "old"))).toBe(false);
    for (const path of kept) expect(await exists(path), path).toBe(true);
  });

  it("REQ-048/S-5 never writes through a link left at the path of a log", async () => {
    const world = await makeWorld(ONE);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const outside = join(world.root, "outside");
    await writeFile(outside, "keep\n");
    const { ports } = fakePorts({
      check: async () => {
        await symlink(outside, logOf(world, sha, "a"));
        return failing;
      },
      post: (status) => Promise.resolve(status.context === "factory-box/a" && status.state === "failure" ? { problems: [{ code: "BOX_STATUS_REFUSED", message: "refused", line: 0 }] } : { ok: true as const }),
    });
    const result = await runFlow(world, sha, ports);
    expect(result.exit).toBe(2);
    expect(plain(result.problems)).toEqual([
      { code: "BOX_STATUS_REFUSED", message: "refused" },
      { code: "BOX_CI_RECORD", message: `${logOf(world, sha, "a")} could not be written` },
    ]);
    expect(await readFile(outside, "utf8")).toBe("keep\n");
  });

  it("REQ-048/S-5 keeps the log when the post of the status is refused", async () => {
    const world = await makeWorld(ONE);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const { ports } = fakePorts({
      check: () => Promise.resolve(failing),
      post: (status) => Promise.resolve(status.context === "factory-box/a" && status.state === "failure" ? { problems: [{ code: "BOX_STATUS_REFUSED", message: "refused", line: 0 }] } : { ok: true as const }),
    });
    const result = await runFlow(world, sha, ports);
    expect(result.exit).toBe(2);
    expect(await readFile(logOf(world, sha, "a"), "utf8")).toContain("the name");
  });
});

describe("REQ-048/S-5 the checks do not take the service's umask", () => {
  it("REQ-048/S-5 under a umask of 0077 the work folder and what a check makes have the modes of 022, and the umask is given back", async () => {
    const world = await makeWorld(ONE);
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const modes: number[] = [];
    const mode = async (path: string): Promise<number> => (await stat(path)).mode & 0o777;
    const { ports } = fakePorts({
      check: async (_check, work) => {
        await mkdir(join(work, "made"));
        await writeFile(join(work, "made", "file"), "");
        modes.push(await mode(join(work, "src", "a.ts")), await mode(join(work, "made")), await mode(join(work, "made", "file")));
        return PASSED;
      },
    });
    const before = process.umask(0o077);
    try {
      const result = await runFlow(world, sha, ports);
      expect(result.exit, JSON.stringify(result.problems)).toBe(0);
      expect(process.umask(0o077)).toBe(0o077);
    } finally {
      process.umask(before);
    }
    expect(modes).toEqual([0o644, 0o755, 0o644]);
    expect(await mode(world.workParent)).toBe(0o700);
  });

  it("REQ-048/S-5 the kernel checks and a new record file keep the umask of 0077", async () => {
    const world = await makeWorld(`${ONE}kernel_checks:\n  - id: gitleaks\n    timeout_min: 5\n`);
    await commitOn(world, "main", "main", { ".gitleaks.toml": 'title = "main"\n' });
    const sha = await commitOn(world, "fx/feature", "main", { "src/a.ts": "a\n" });
    const mode = async (path: string): Promise<number> => (await stat(path)).mode & 0o777;
    const kernelModes: number[] = [];
    const checkModes: number[] = [];
    const { ports } = fakePorts({
      check: async (_check, work) => {
        await writeFile(join(work, "made"), "");
        checkModes.push(await mode(join(work, "made")));
        return PASSED;
      },
    });
    const kernel = {
      audit: () => Promise.reject(new Error("no audit is declared")),
      gitleaks: async (_args: readonly string[], cwd: string) => {
        await writeFile(join(cwd, "made"), "");
        kernelModes.push(await mode(join(cwd, "made")));
        return { code: 0, log: "10:00AM INF 1 commits scanned.\n10:00AM INF no leaks found\n", timedOut: false };
      },
    };
    const records = join(world.clone, ".git", "factory-box-ci.jsonl");
    expect(await exists(records)).toBe(false);
    const before = process.umask(0o077);
    try {
      const result = await runFlow(world, sha, { ...ports, kernel });
      expect(result.exit, JSON.stringify(result.problems)).toBe(0);
    } finally {
      process.umask(before);
    }
    expect(kernelModes).toEqual([0o600]);
    expect(checkModes).toEqual([0o644]);
    expect(await mode(records)).toBe(0o600);
  });
});
