import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runUsage } from "../../../src/import/usage.ts";
import { commitToMain, core, dataFolder, git, makeCheckout, makeHome, MARKER, statePath, treeOf, write, writeList, writeState } from "../../support/import-home.ts";
import { lineOf, runRecord, type StateRecord } from "../../support/read-records.ts";
import {
  importCheckouts,
  requestFolder,
  requestText,
  storyPath,
  storyText,
  type UsageDocument,
  type UsageGroup,
  usageOf,
  writeRequest,
  writeStack,
} from "../../support/spec-files.ts";

const SMALL = { files: 2, criteria: 3 };
const MIDDLE = { files: 4, criteria: 5 };
const homes: string[] = [];

function newHome(): string {
  const home = makeHome();
  homes.push(home);
  return home;
}

/** A checkout with this stack and these runs; nothing is committed. */
function checkoutWith(home: string, { name, project, stack = "node-ts", runs }: { readonly name: string; readonly project: string; readonly stack?: string; readonly runs: readonly StateRecord[] }): string {
  const checkout = makeCheckout(home, name, project);
  writeStack(checkout, project, stack);
  writeState(checkout, "runs", runs.map(lineOf));
  return checkout;
}

/** The document of `core --json usage`, which must exit 0. */
async function usage(home: string): Promise<UsageDocument> {
  const run = await core(home, ["--json", "usage"]);
  expect(run.status, run.stdout + run.stderr).toBe(0);
  const document = usageOf(run);
  expect(document.problems).toEqual([]);
  return document;
}

/** The group of the runs of this step, which the tests give to one target alone. */
function groupOfStep({ groups }: UsageDocument, step: string): UsageGroup | undefined {
  const found = groups.filter((group) => group.step === step);
  expect(found, step).toHaveLength(1);
  return found[0];
}

/** Runs `core import` in another process as soon as the first read transaction of this process ends; gives its exit code, once it ran. */
function importAfterFirstRead(home: string): () => number | null | undefined {
  const main = join(import.meta.dirname, "..", "..", "..", "src", "cli", "main.ts");
  const exec = Reflect.get<DatabaseSync, "exec">(DatabaseSync.prototype, "exec");
  let reading = false;
  let status: number | null | undefined;
  vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (this: DatabaseSync, sql: string) {
    Reflect.apply(exec, this, [sql]);
    if (sql.startsWith("BEGIN")) reading = true;
    else if (reading && status === undefined && ["COMMIT", "ROLLBACK"].includes(sql)) {
      status = spawnSync(process.execPath, [main, "import"], { env: { ...process.env, HOME: home } }).status;
    }
  });
  return () => status;
}

/** The names of the git commands that `core usage` runs in this process, with what it says of the one request of `home`. */
function usageWithGitLog(home: string): { readonly commands: readonly string[]; readonly document: UsageDocument } {
  const bin = join(home, "bin");
  const log = join(home, "git.log");
  mkdirSync(bin);
  const real = execFileSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(join(bin, "git"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nexec "${real}" "$@"\n`);
  chmodSync(join(bin, "git"), 0o700);
  vi.stubEnv("HOME", home);
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env["PATH"] ?? ""}`);
  const { values, problems } = runUsage({ folder: dataFolder(home), home });
  vi.unstubAllEnvs();
  expect(problems).toEqual([]);
  const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n") : [];
  return { commands: lines.flatMap((line) => / (ls-tree|cat-file) /.exec(line)?.[1] ?? []), document: values as unknown as UsageDocument };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-072/S-3 core usage", () => {
  it("REQ-072/S-3/AC-3 prints the groups with their sums and the limits, quotes no file and changes none", async () => {
    const home = newHome();
    const resets_at = "2999-01-01T00:00:00.000Z";
    const one = checkoutWith(home, {
      name: "one",
      project: "alpha",
      runs: [
        runRecord("REQ-010/S-1", 2),
        runRecord("REQ-010/S-1", 4, { cost_computed: null, rate_limit: [{ window: "five_hour", utilization: 0.5, resets_at }] }),
        runRecord("REQ-010", 6, { step: "specs", agent: "spec-writer" }),
        runRecord("REQ-9000/S-1", 8, { step: "red", agent: "test-author" }),
      ],
    });
    writeRequest(one, "REQ-010", SMALL);
    const two = checkoutWith(home, { name: "two", project: "beta", stack: "python", runs: [runRecord("REQ-010/S-1", 8)] });
    writeRequest(two, "REQ-010", MIDDLE);
    for (const checkout of [one, two]) commitToMain(checkout);
    await importCheckouts(home, [one, two]);
    const before = treeOf(home);

    const json = await core(home, ["--json", "usage"]);
    const text = await core(home, ["usage"]);
    expect(treeOf(home)).toEqual(before);
    expect([json.status, text.status], json.stderr + text.stderr).toEqual([0, 0]);
    expect(json.stdout + json.stderr + text.stdout + text.stderr).not.toContain(MARKER);

    const { groups, limits, facts, unread, problems } = usageOf(json);
    const story = { type: "feature", step: "green", agent: "developer", comparable: true };
    const unknown = { type: "unknown", stack: "unknown", size: "unknown", comparable: false };
    const expected = [
      { project: "alpha", ...story, stack: "node-ts", size: "S", runs: 2, cost_computed: 0.25, cost_unknown: 1, duration_ms: 6000, turns: 6 },
      { project: "alpha", ...story, step: "specs", agent: "spec-writer", stack: "node-ts", size: "S", runs: 1, cost_computed: 0.75, cost_unknown: 0, duration_ms: 6000, turns: 3 },
      { project: "alpha", ...unknown, step: "red", agent: "test-author", runs: 1, cost_computed: 1, cost_unknown: 0, duration_ms: 8000, turns: 3 },
      { project: "beta", ...story, stack: "python", size: "M", runs: 1, cost_computed: 1, cost_unknown: 0, duration_ms: 8000, turns: 3 },
    ];
    expect(groups).toHaveLength(expected.length);
    expect(groups).toEqual(expect.arrayContaining(expected));

    const window = { window: "five_hour", utilization: 0.5, resets_at, at: "2026-12-20T10:04:00.000Z", state: "below" };
    expect([...limits].sort((a, b) => a.project.localeCompare(b.project))).toEqual([
      { project: "alpha", known: true, state: "below", windows: [window] },
      { project: "beta", known: false, state: "unknown", windows: [] },
    ]);
    expect([...facts].sort((a, b) => a.project.localeCompare(b.project))).toEqual([
      { project: "alpha", request: "REQ-010", from: "main" },
      { project: "beta", request: "REQ-010", from: "main" },
    ]);
    expect({ unread, problems }).toEqual({ unread: [], problems: [] });
  });

  it("REQ-072/S-3/AC-3 refuses an extra argument and a folder with no database like the other commands", async () => {
    const home = newHome();
    const extra = await core(home, ["--json", "usage", "extra"]);
    expect([extra.status, usageOf(extra).problems.map(({ code, message }) => [code, message])]).toEqual([2, [["USAGE", "usage takes 0 arguments, not 1"]]]);

    const folder = join(home, "no-database");
    mkdirSync(folder, { mode: 0o700 });
    const [refused, other] = [await core(home, ["--json", "usage", "--data", folder]), await core(home, ["--json", "live", "--data", folder])];
    expect(usageOf(other).problems).toHaveLength(1);
    expect([refused.status, usageOf(refused).problems]).toEqual([other.status, usageOf(other).problems]);
    expect(readdirSync(folder)).toEqual([]);
  });

  it("REQ-072/S-3/AC-4 reads a request at the imported main commit, and in the working tree when main has none", async () => {
    const home = newHome();
    const runs = [runRecord("REQ-010/S-1", 1), runRecord("REQ-9000/S-1", 2, { step: "red", agent: "test-author" })];
    const one = checkoutWith(home, { name: "one", project: "alpha", runs });
    writeRequest(one, "REQ-010", SMALL);
    commitToMain(one);
    write(one, storyPath("REQ-010", "S-1"), storyText("REQ-010", "S-1", { files: 5, criteria: 3 }));
    writeRequest(one, "REQ-9000", MIDDLE);
    await importCheckouts(home, [one]);

    const document = await usage(home);
    expect(groupOfStep(document, "green")).toMatchObject({ type: "feature", stack: "node-ts", size: "S", comparable: true });
    expect(groupOfStep(document, "red")).toMatchObject({ type: "feature", stack: "node-ts", size: "M", comparable: true });
    expect([...document.facts].sort((a, b) => a.request.localeCompare(b.request))).toEqual([
      { project: "alpha", request: "REQ-010", from: "main" },
      { project: "alpha", request: "REQ-9000", from: "working" },
    ]);

    // Main moves after the import: the facts stay those of the imported commit.
    commitToMain(one);
    expect(await usage(home)).toEqual(document);
  });

  it("REQ-072/S-3/AC-4 the main commit of a second checkout of the project comes before the working tree of the first", async () => {
    const home = newHome();
    const [one, two] = ["one", "two"].map((name) => checkoutWith(home, { name, project: "alpha", runs: [runRecord("REQ-010/S-1", 1)] })) as [string, string];
    commitToMain(one);
    writeRequest(one, "REQ-010", MIDDLE);
    writeRequest(two, "REQ-010", SMALL);
    commitToMain(two);
    await importCheckouts(home, [one, two]);

    const document = await usage(home);
    expect(groupOfStep(document, "green")).toMatchObject({ size: "S", comparable: true });
    expect(document.facts).toEqual([{ project: "alpha", request: "REQ-010", from: "main" }]);
  });

  it("REQ-072/S-3/AC-4 reads a request at main with as many git commands for thirty stories as for two", async () => {
    const pad = "x".repeat(1_000_000);
    // The last request holds more than one batch may give: 70 files that compress to almost nothing.
    for (const { stories, padding, commands } of [
      { stories: 2, padding: "", commands: ["ls-tree", "cat-file"] },
      { stories: 30, padding: "", commands: ["ls-tree", "cat-file"] },
      { stories: 70, padding: pad, commands: ["ls-tree", "cat-file", "cat-file"] },
    ]) {
      const home = newHome();
      const last = `S-${String(stories)}`;
      const one = checkoutWith(home, { name: "one", project: "alpha", runs: [runRecord(`REQ-010/${last}`, 1)] });
      writeRequest(one, "REQ-010", SMALL);
      for (let id = 2; id < stories; id += 1) write(one, storyPath("REQ-010", `S-${String(id)}`), `${storyText("REQ-010", `S-${String(id)}`, SMALL)}${padding}\n`);
      write(one, storyPath("REQ-010", last), storyText("REQ-010", last, MIDDLE));
      // Names that only a listing cut at NUL keeps whole: none of them is a story.
      for (const name of ["S-98.md\nS-99.md", "S-97.md\tx", "\u00e9.md"]) write(one, `${requestFolder("REQ-010")}/stories/${name}`, "no front matter\n");
      commitToMain(one);
      await importCheckouts(home, [one]);

      const read = usageWithGitLog(home);
      expect(read.document.unread, last).toEqual([]);
      expect(groupOfStep(read.document, "green"), last).toMatchObject({ comparable: true, stack: "node-ts", size: "M" });
      expect(read.commands, last).toEqual(commands);
    }
  });

  it("REQ-072/S-3/AC-5 a link, a file over 1 MiB, a file with no front matter and an entry that is no file at main make their requests unknown", async () => {
    const home = newHome();
    const targets = [["REQ-010", "sound"], ["REQ-9001", "linked"], ["REQ-9002", "large"], ["REQ-9003", "broken"], ["REQ-9004", "nested"]] as const;
    const one = checkoutWith(home, { name: "one", project: "alpha", runs: targets.map(([request, step], index) => runRecord(`${request}/S-1`, index + 1, { step })) });
    for (const request of ["REQ-010", "REQ-9002", "REQ-9003", "REQ-9004"]) writeRequest(one, request, SMALL);
    // The link leads to a sound request: a reader that follows it gives a comparable group.
    symlinkSync("REQ-010", join(one, requestFolder("REQ-9001")));
    write(one, storyPath("REQ-9002", "S-1"), `${storyText("REQ-9002", "S-1", SMALL)}${"x".repeat(1024 * 1024)}\n`);
    write(one, `${requestFolder("REQ-9003")}/request.md`, `${MARKER} is not front matter\n`);
    // A repository in the place of a story: git keeps its commit, not a file.
    const nested = join(one, storyPath("REQ-9004", "S-1"));
    rmSync(nested);
    mkdirSync(nested);
    git(nested, "init", "--quiet");
    git(nested, "commit", "--quiet", "--allow-empty", "--message", "nested");
    commitToMain(one);
    // In this checkout, the folder of all the requests is a link at main only: the working tree has a sound request there.
    const two = checkoutWith(home, { name: "two", project: "beta", runs: [runRecord("REQ-010/S-1", 9, { step: "above" })] });
    writeRequest(two, "REQ-010", SMALL);
    renameSync(join(two, ".factory", "requests"), join(two, "specs"));
    symlinkSync("../specs", join(two, ".factory", "requests"));
    commitToMain(two);
    rmSync(join(two, ".factory", "requests"));
    writeRequest(two, "REQ-010", SMALL);
    await importCheckouts(home, [one, two]);

    const document = await usage(home);
    const byRequest = (a: { project: string; request: string }, b: { project: string; request: string }): number => `${a.project} ${a.request}`.localeCompare(`${b.project} ${b.request}`);
    expect([...document.unread].sort(byRequest)).toEqual([
      { project: "alpha", request: "REQ-9001", reason: "link" },
      { project: "alpha", request: "REQ-9002", reason: "too-large" },
      { project: "alpha", request: "REQ-9003", reason: "invalid" },
      { project: "alpha", request: "REQ-9004", reason: "invalid" },
      { project: "beta", request: "REQ-010", reason: "link" },
    ]);
    for (const step of ["linked", "large", "broken", "nested", "above"]) expect(groupOfStep(document, step), step).toMatchObject({ comparable: false, runs: 1 });
    expect(groupOfStep(document, "sound")).toMatchObject({ comparable: true, size: "S" });
  });

  it("REQ-072/S-3/AC-5 a link in the working tree is not followed, be it the folder of a request or a story file", async () => {
    const home = newHome();
    const runs = [runRecord("REQ-9001/S-1", 1, { step: "folder" }), runRecord("REQ-9002/S-1", 2, { step: "story" })];
    const one = checkoutWith(home, { name: "one", project: "alpha", runs });
    commitToMain(one);
    const outside = join(home, "outside");
    writeRequest(outside, "REQ-9001", SMALL);
    write(one, `${requestFolder("REQ-9002")}/request.md`, requestText("REQ-9002"));
    symlinkSync(join(outside, requestFolder("REQ-9001")), join(one, requestFolder("REQ-9001")));
    mkdirSync(join(one, requestFolder("REQ-9002"), "stories"));
    symlinkSync(join(outside, storyPath("REQ-9001", "S-1")), join(one, storyPath("REQ-9002", "S-1")));
    await importCheckouts(home, [one]);

    const document = await usage(home);
    expect([...document.unread].sort((a, b) => a.request.localeCompare(b.request))).toEqual([
      { project: "alpha", request: "REQ-9001", reason: "link" },
      { project: "alpha", request: "REQ-9002", reason: "link" },
    ]);
    for (const step of ["folder", "story"]) expect(groupOfStep(document, step), step).toMatchObject({ comparable: false });

    // After the import, the listed checkout itself becomes a link to an unlisted folder, where the first request is sound.
    const unlisted = join(home, "unlisted");
    renameSync(one, unlisted);
    rmSync(join(unlisted, requestFolder("REQ-9001")));
    writeRequest(unlisted, "REQ-9001", SMALL);
    symlinkSync(unlisted, one);
    const { facts, groups } = usageOf(await core(home, ["--json", "usage"]));
    expect({ facts, comparable: groups.filter((group) => group.comparable) }).toEqual({ facts: [], comparable: [] });
  });

  it("REQ-072/S-3/AC-5 a file that git cannot read makes its request unreadable, with no fall back to the working tree", async () => {
    const home = newHome();
    const one = checkoutWith(home, { name: "one", project: "alpha", runs: [runRecord("REQ-010/S-1", 1)] });
    writeRequest(one, "REQ-010", SMALL);
    commitToMain(one);
    await importCheckouts(home, [one]);
    const blob = git(one, "rev-parse", `HEAD:${requestFolder("REQ-010")}/request.md`);
    rmSync(join(one, ".git", "objects", blob.slice(0, 2), blob.slice(2)));

    const document = await usage(home);
    expect(document.unread).toEqual([{ project: "alpha", request: "REQ-010", reason: "unreadable" }]);
    expect(groupOfStep(document, "green")).toMatchObject({ comparable: false });
  });

  it("REQ-072/S-3/AC-3 counts every run it reads: one whose agent is not a word, and none without the checkout of its project", async () => {
    const home = newHome();
    const rate_limit = [{ window: "five_hour" as const, utilization: 0.99, resets_at: "2999-01-01T00:00:00.000Z" }];
    const runs = [runRecord("REQ-010/S-1", 1), runRecord("REQ-010/S-1", 2, { agent: "Code Reviewer", rate_limit })];
    const one = checkoutWith(home, { name: "one", project: "alpha", runs });
    const two = checkoutWith(home, { name: "two", project: "beta", runs: [runRecord("REQ-010/S-1", 1)] });
    for (const checkout of [one, two]) {
      writeRequest(checkout, "REQ-010", SMALL);
      commitToMain(checkout);
    }
    await importCheckouts(home, [one]);

    const { groups, limits } = await usage(home);
    expect.soft(groups.map(({ agent, runs: count, cost_computed }) => [agent, count, cost_computed]).sort()).toEqual([["developer", 1, 0.125], ["unknown", 1, 0.25]]);
    expect.soft(limits.map(({ project, state }) => [project, state])).toEqual([["alpha", "near"]]);

    // The import of `beta` lands while the command reads: its runs come with its checkout, or not at all.
    writeList(dataFolder(home), [one, two]);
    // The git commands of this process read the settings of the test home, not those of the user.
    vi.stubEnv("HOME", home);
    const imported = importAfterFirstRead(home);
    const { values, problems } = runUsage({ folder: dataFolder(home), home });
    expect([imported(), problems]).toEqual([0, []]);
    const during = values as unknown as UsageDocument;
    expect(during.groups.filter((group) => !group.comparable)).toEqual([]);
  });

  it("REQ-072/S-3/AC-4 the first listed checkout is read first, also after an import that keeps its last copy", async () => {
    const home = newHome();
    const [one, two] = ["one", "two"].map((name) => checkoutWith(home, { name, project: "alpha", runs: [runRecord("REQ-010/S-1", 1)] })) as [string, string];
    writeRequest(one, "REQ-010", SMALL);
    writeRequest(two, "REQ-010", MIDDLE);
    for (const checkout of [one, two]) commitToMain(checkout);
    await importCheckouts(home, [one, two]);
    expect(groupOfStep(await usage(home), "green")).toMatchObject({ size: "S" });

    appendFileSync(join(one, statePath("runs")), "not json\n");
    await core(home, ["import"]);
    const { groups } = usageOf(await core(home, ["--json", "usage"]));
    expect(groups.map((group) => group.size)).toEqual(["S"]);
  });
});
