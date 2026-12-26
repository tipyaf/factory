import { existsSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ReplayRun } from "../../../src/check/review-shape.ts";
import { replayRuns } from "../../../src/cli/review-replay-main.ts";
import { removeLocked } from "../../support/locked-folders.ts";
import { git } from "../../support/story-repo.ts";

/**
 * What the story leaves to its tests: `review-replay-main.ts` exports
 * `replayRuns({ folder, base, runs, limits })`, which its entry calls too. `folder` is the folder of the review, with
 * `repo/` and perhaps `installed/`; `base` is the merge base; `limits` is `{ seconds, bytes }`, 120 seconds and 1 MiB
 * when it is not given. It gives one `ReplayRun` for each `ReplayRequest`, in their order.
 *
 * That a run reaches no network, no home folder and no place outside its copy needs a sandbox of its own: a host test,
 * `test/integration/host/pull-review-replay.test.ts`, which a person writes.
 */

const LIMITS = { seconds: 20, bytes: 100_000 };
const DEPENDENCY = "node_modules/dep/index.txt";

type Requests = Parameters<typeof replayRuns>[0]["runs"];

let parent = "";

interface Clone {
  readonly folder: string;
  readonly replay: (runs: Requests, limits?: typeof LIMITS) => ReturnType<typeof replayRuns>;
}

async function write(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/** The folder of a review whose change is two commits after the merge base; `also` is one more file that it changes. */
async function cloned(name: string, { installed = true, also }: { readonly installed?: boolean; readonly also?: string } = {}): Promise<Clone> {
  const [author, folder] = [join(parent, name, "author"), join(parent, name, "review")];
  const extra = (text: string): Readonly<Record<string, string>> => (also === undefined ? {} : { [also]: text });
  await write(author, { "source.txt": "the text of the base\n", "removed.txt": "removed by the change\n", "other.txt": "other\n", ".gitignore": "node_modules\n", ...extra("{}\n") });
  await git(["init", "-q", "-b", "main"], author);
  for (const [key, value] of [["user.name", "Ada"], ["user.email", "ada@example.com"]] as const) await git(["config", key, value], author);
  const commit = async (): Promise<string> => {
    await git(["add", "-A"], author);
    await git(["commit", "-q", "-m", "a commit"], author);
    return git(["rev-parse", "HEAD"], author);
  };
  const base = await commit();
  await rm(join(author, "removed.txt"));
  await write(author, { "added.txt": "added by the change\n", ...extra('{ "name": "demo" }\n') });
  await commit();
  await write(author, { "source.txt": "the text of the head\n" });
  await commit();

  for (const part of ["input", "cwd", "tmp"]) await mkdir(join(folder, part), { recursive: true });
  for (const part of installed ? ["repo", "installed"] : ["repo"]) {
    const clone = join(folder, part);
    await git(["clone", "-q", author, clone], parent);
    await git(["checkout", "-q", "--detach"], clone);
    await git(["branch", "-q", "-D", "main"], clone);
    await git(["remote", "remove", "origin"], clone);
  }
  if (installed) {
    // As pnpm does: a dependency is a relative link inside `node_modules`.
    await write(join(folder, "installed"), { "node_modules/.pnpm/dep@1.0.0/node_modules/dep/index.txt": "the dependency\n" });
    await symlink(".pnpm/dep@1.0.0/node_modules/dep", join(folder, "installed/node_modules/dep"));
  }
  return { folder, replay: (runs, limits = LIMITS) => replayRuns({ folder, base, runs, limits }) };
}

/** Each file and link under `folder` with its content; git writes its index again when it only looks. */
async function contents(folder: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isDirectory() || path.endsWith(".git/index")) continue;
    found.set(relative(folder, path), (await lstat(path)).isSymbolicLink() ? `-> ${await readlink(path)}` : await readFile(path, "base64"));
  }
  return found;
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Expects that each process whose ID is a line of `output` ends within some seconds. */
async function expectEnded(output: string | undefined, count: number): Promise<void> {
  const pids = (output ?? "").split("\n").filter((line) => /^\d+$/.test(line)).map(Number);
  expect(pids, output).toHaveLength(count);
  for (let left = 50; left > 0 && pids.some(isRunning); left -= 1) await wait(100);
  expect(pids.filter(isRunning)).toEqual([]);
}

beforeAll(async () => {
  parent = await realpath(await mkdtemp(join(tmpdir(), "fx-replay-")));
});

afterAll(async () => {
  if (parent !== "") await rm(parent, { recursive: true, force: true });
});

describe("REQ-070/S-3 the proofs of a review, run again", () => {
  it("REQ-070/S-3/AC-3 ends a command that prints without end or takes too long, leaves no child of any run, and removes a copy with a folder that is read only", async () => {
    const { replay } = await cloned("limits");
    const started = Date.now();
    const [endless] = await replay([{ command: "yes without end", state: "head" }], { seconds: 60, bytes: 100_000 });
    // The limit of the output ends it, long before the one of the time.
    expect(Date.now() - started).toBeLessThan(40_000);
    expect(endless).toMatchObject({ result: "cannot tell" });
    expect(endless?.output.length).toBeLessThanOrEqual(100_000);

    const later = Date.now();
    const [late, left, after] = await replay(
      [
        { command: "sleep 170 & echo $!; echo $$; wait", state: "head" },
        { command: "sleep 170 > /dev/null 2>&1 & echo $!; exit 0", state: "head" },
        { command: "echo still runs", state: "head" },
      ],
      { seconds: 5, bytes: 100_000 },
    );
    expect(Date.now() - later).toBeLessThan(40_000);
    expect(late).toMatchObject({ result: "cannot tell" });
    expect(late?.seconds).toBeGreaterThanOrEqual(4);
    await expectEnded(late?.output, 2);
    expect(left, left?.output).toMatchObject({ result: "gone", exit: 0 });
    await expectEnded(left?.output, 1);
    expect(after, after?.output).toMatchObject({ result: "gone", exit: 0, output: "still runs\n" });

    // A command that leaves a folder that is read only gives a result too.
    const { folder, replay: replayLocked } = await cloned("locked");
    // What a run leaves by mistake is in this folder, so the test can remove it.
    const own = join(parent, "own");
    await mkdir(own);
    vi.stubEnv("TMPDIR", own);
    try {
      const [ran] = await replayLocked([{ command: "mkdir -p d/e && touch d/f d/e/f && chmod 555 d/e d && pwd", state: "head" }]);
      expect(ran, ran?.output).toMatchObject({ result: "gone", exit: 0 });
      const copy = ran?.output.trimEnd() ?? "";
      expect(copy).toMatch(/^\//);
      expect.soft(existsSync(copy), copy).toBe(false);

      const change = 'mkdir "$TMPDIR/d" && touch "$TMPDIR/d/f" && chmod 555 "$TMPDIR/d" && echo repaired > new.txt';
      const [repaired] = await replayLocked([{ command: '[ -z "$(ls -A "$TMPDIR")" ] && test -f new.txt', state: { change } }]);
      expect(repaired, repaired?.output).toMatchObject({ result: "gone", exit: 0 });
    } finally {
      vi.unstubAllEnvs();
      for (const place of [own, folder]) removeLocked(place);
    }
  });

  it("REQ-070/S-3/AC-3 gives each run its own copy of the installed head and its own empty temporary folder, and changes nothing of the clone", async () => {
    const { folder, replay } = await cloned("copies");
    const before = await contents(folder);
    const noted = '[ -z "$(ls -A "$TMPDIR")" ] && echo noted > "$TMPDIR/note" && cat "$TMPDIR/note"';
    const [changed, next] = await replay([
      { command: `${noted} && echo changed > source.txt && echo changed > ${DEPENDENCY} && cat source.txt ${DEPENDENCY} && pwd`, state: "head" },
      { command: `${noted} && cat source.txt ${DEPENDENCY} && pwd`, state: "head" },
    ]);
    expect(changed, changed?.output).toMatchObject({ result: "gone" });
    expect(changed?.output).toMatch(/^noted\nchanged\nchanged\n/);
    expect(next, next?.output).toMatchObject({ result: "gone" });
    expect(next?.output).toMatch(/^noted\nthe text of the head\nthe dependency\n/);
    for (const ran of [changed, next]) {
      const copy = ran?.output.trimEnd().split("\n").at(-1) ?? "";
      expect(copy).toMatch(/^\//);
      expect([join(folder, "repo"), join(folder, "installed")]).not.toContain(copy);
      expect(existsSync(copy), copy).toBe(false);
    }
    expect(await contents(folder)).toEqual(before);
  });

  it("REQ-070/S-3/AC-3 runs the command after a repair that exits with 0 and changes a file, one of those asked when they are given", async () => {
    const { replay } = await cloned("repairs");
    const command = "grep -q repaired source.txt";
    const repair = "echo repaired > source.txt";
    const runs = await replay([
      { command, state: "head" },
      { command, state: { change: repair } },
      { command, state: { change: repair, files: ["other.txt", "source.txt"] } },
      { command: "true", state: { change: repair, files: ["other.txt"] } },
      { command: "true", state: { change: `${repair}; exit 1` } },
      { command: "true", state: { change: "cat source.txt" } },
      // The same content written again is no change.
      { command: "true", state: { change: "echo other > other.txt" } },
    ]);
    expect(runs.map((ran: ReplayRun) => ran.result)).toEqual(["still there", "gone", "gone", "cannot tell", "cannot tell", "cannot tell", "cannot tell"]);
  });

  it("REQ-070/S-3/AC-3 puts back the files of the merge base beside the installed dependencies, but not when a lockfile or a package.json changed", async () => {
    const { replay } = await cloned("base");
    const [base, head] = await replay([
      { command: `cat source.txt removed.txt ${DEPENDENCY} && [ ! -e added.txt ]`, state: "base" },
      { command: "cat source.txt added.txt && [ ! -e removed.txt ]", state: "head" },
    ]);
    expect(base, base?.output).toMatchObject({ result: "gone", output: "the text of the base\nremoved by the change\nthe dependency\n" });
    expect(head, head?.output).toMatchObject({ result: "gone", output: "the text of the head\nadded by the change\n" });

    for (const [name, also, installed] of [
      ["lockfile", "pnpm-lock.yaml", true],
      ["manifest", "packages/demo/package.json", false],
    ] as const) {
      const other = await cloned(name, { also, installed });
      const [refused, control] = await other.replay([
        { command: "true", state: "base" },
        // Without an installed copy, the clone is copied.
        { command: installed ? `cat ${DEPENDENCY}` : "cat source.txt && [ ! -e node_modules ]", state: "head" },
      ]);
      expect(refused, name).toMatchObject({ result: "cannot tell" });
      expect(control, control?.output).toMatchObject({ result: "gone" });
    }
  });

  it("REQ-070/S-3/AC-1 counts a repair that changes only the mode of a file as one that changes this file", async () => {
    const { replay } = await cloned("modes");
    const command = "test -x source.txt";
    const repair = "chmod +x source.txt";
    const runs = await replay([
      { command, state: "head" },
      { command, state: { change: repair } },
      { command, state: { change: repair, files: ["source.txt"] } },
      { command, state: { change: repair, files: ["other.txt"] } },
      // The mode that the file has already is no change.
      { command: "true", state: { change: "chmod -x source.txt" } },
    ]);
    expect(runs.map((ran: ReplayRun) => ran.result)).toEqual(["still there", "gone", "gone", "cannot tell", "cannot tell"]);
  });
});
