import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runDesigner } from "../../../src/loop/designer.ts";
import { restoreInside, writeInside, type Entry } from "../../../src/loop/inside.ts";
import { fetchMain } from "../../../src/loop/schedule-main.ts";
import { withArchitectRepo } from "../../support/architect-repo.ts";
import * as designer from "../../support/designer-repo.ts";
import { fakeGh, type FakeGh } from "../../support/fake-gh.ts";
import { FETCH, linesOf, onCall, refOf, scriptedGit, withOrigin, type Origin } from "../../support/origin-repo.ts";
import * as planner from "../../support/planner-repo.ts";
import { commitOnto, setBranch } from "../../support/state-branch.ts";
import { appendLine, fakeClaude, fx, git, jsonLines, MATH_FILE, MATH_GOOD, PROJECT_FILES, REQ, STEPS } from "../../support/story-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

const KERNEL_LINES = ["node_modules", ".vitest", ".fx"];

/** Leaves the line `mine` alone in the shared exclude file; returns its path. */
async function onlyMine(root: string): Promise<string> {
  const exclude = join(root, ".git", "info", "exclude");
  await writeFile(exclude, "mine\n");
  return exclude;
}

/** The exclude file holds `mine` and the kernel's lines, each once, and nothing the agent added. */
async function expectKept(exclude: string): Promise<void> {
  expect(linesOf(await readFile(exclude, "utf8")).sort()).toEqual(["mine", ...KERNEL_LINES].sort());
}

/** Removes `.git/info`, as `git init --template=` leaves a repository. */
async function withoutInfo(root: string): Promise<void> {
  await rm(join(root, ".git", "info"), { recursive: true, force: true });
}

describe("REQ-083/S-2 the shared exclude file keeps the kernel's lines", () => {
  it("REQ-083/S-2/AC-2 after a planner run that hid a file, the kernel's lines stay and the agent's goes", async () => {
    await planner.withPlannerRepo(async (repo) => {
      const exclude = await onlyMine(repo.root);
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: planner.AGENT_FILES, append: { [exclude]: "hidden.txt\n" } }]);
      const result = await fx(["spec", "breakdown", "REQ-010"], repo.root, fake.env);
      if (!planner.DARWIN) {
        await planner.expectPlatformRefusal(repo, result, fake, 1);
        return;
      }
      expect(await fake.prompts(), planner.output(result)).not.toEqual([]);
      await expectKept(exclude);
    });
  });

  it("REQ-083/S-2/AC-2 after a designer run that hid a file, the kernel's lines stay and the agent's goes", async () => {
    await designer.withDesignerRepo(async (repo) => {
      const exclude = await onlyMine(repo.root);
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: designer.AGENT_FILES, append: { [exclude]: "hidden.txt\n" } }]);
      const result = await designer.inProcess(fake, () => runDesigner({ root: repo.root, request: "REQ-010", turn: 1 }));
      if (!designer.DARWIN) {
        designer.expectPlatformProblem(result);
        return;
      }
      expect(await fake.prompts(), designer.problemLines(result)).toHaveLength(1);
      await expectKept(exclude);
    });
  });

  it("REQ-083/S-2/AC-2 without the folder of the exclude file, a planner run and a designer run are recorded and throw nothing", async () => {
    const planned = await planner.withPlannerRepo(async (repo) => {
      await withoutInfo(repo.root);
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: planner.AGENT_FILES }]);
      const result = await fx(["spec", "breakdown", "REQ-010"], repo.root, fake.env);
      return { internalError: result.code === 2, records: (await planner.breakdownWrittenRecords(repo.root)).length };
    });
    const designed = await designer.withDesignerRepo(async (repo) => {
      await withoutInfo(repo.root);
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: designer.AGENT_FILES }]);
      const internalError = await designer.inProcess(fake, () => runDesigner({ root: repo.root, request: "REQ-010", turn: 1 })).then(() => false, () => true);
      return { internalError, records: (await designer.designWrittenRecords(repo.root)).length };
    });
    const recorded = { internalError: false, records: 1 };
    expect({ planned, designed }).toEqual({ planned: recorded, designed: recorded });
  });
});

const ORIGIN_MAIN = "refs/remotes/origin/main";

interface Locked {
  /** The commit `origin/main` was at before the remote moved, and the head of the remote now. */
  readonly old: string;
  readonly head: string;
  /** The environment whose `git` logs `LC_ALL` and the time of each fetch. */
  readonly env: { readonly PATH: string };
  /** `LC_ALL` of each fetch so far. */
  languages(): Promise<string[]>;
  /** The time of each fetch so far, in milliseconds. */
  times(): Promise<number[]>;
}

/**
 * Moves the remote's main branch and locks its ref in the checkout; when `leaves`, the lock goes away once a fetch was
 * refused. A lock that stays goes away at the 20th fetch: a fetch that is run for ever passes then and fails its test.
 */
async function lockedRef(root: string, origin: Origin, leaves: boolean): Promise<Locked> {
  await git(["fetch", "-q", "origin", `+refs/heads/main:${ORIGIN_MAIN}`], root);
  const old = await git(["rev-parse", ORIGIN_MAIN], root);
  const head = await origin.advance({ "docs/moved.md": "moved\n" });
  const lock = join(root, ".git", `${ORIGIN_MAIN}.lock`);
  await mkdir(join(lock, ".."), { recursive: true });
  await writeFile(lock, "");
  const dir = join(root, "..", "locked-git");
  const [languages, times] = [join(dir, "languages"), join(dir, "times")];
  await mkdir(times, { recursive: true });
  const env = await scriptedGit(dir, {
    before: onCall(FETCH, `echo "\${LC_ALL-}" >> '${languages}'; : > '${times}'/$(($n))`),
    after: onCall(FETCH, `[ "$code" -ne 0 ] && [ $(ls '${times}' | wc -l) -ge ${leaves ? "1" : "20"} ] && rm -f '${lock}'`),
  });
  return {
    old,
    head,
    env,
    languages: async () => linesOf(await readFile(languages, "utf8")),
    times: async () => (await Promise.all((await readdir(times)).map(async (name) => (await stat(join(times, name))).mtimeMs))).sort((a, b) => a - b),
  };
}

function schedulerFetch(root: string): Promise<string | undefined> {
  return fetchMain(root, "main", new AbortController().signal);
}

describe("REQ-083/S-2 the scheduler's fetch that meets another tries again", () => {
  it("REQ-083/S-2/AC-3 passes once the lock of the ref is gone, whatever the language of the machine", async () => {
    await withArchitectRepo(async ({ root }) => {
      const locked = await lockedRef(root, await withOrigin(root), true);
      vi.stubEnv("PATH", locked.env.PATH);
      vi.stubEnv("LC_ALL", "fr_FR.UTF-8");

      expect(await schedulerFetch(root)).toBeUndefined();

      expect(await refOf(root, ORIGIN_MAIN)).toBe(locked.head);
      expect(await locked.languages()).toEqual(["C", "C"]);
    });
  });

  it("REQ-083/S-2/AC-3 a lock that stays is reported at the fifth refusal, and any other failure at the first", async () => {
    await withArchitectRepo(async ({ root }) => {
      const origin = await withOrigin(root);
      const locked = await lockedRef(root, origin, false);
      vi.stubEnv("PATH", locked.env.PATH);

      expect(await schedulerFetch(root)).toContain("main.lock");

      expect(await refOf(root, ORIGIN_MAIN)).toBe(locked.old);
      const times = await locked.times();
      expect(times).toHaveLength(5);
      const gaps = times.slice(1).map((time, index) => time - (times[index] ?? 0));
      expect(gaps.at(-1)).toBeGreaterThan(gaps[0] ?? 0);
      expect((times.at(-1) ?? 0) - (times[0] ?? 0)).toBeGreaterThan(2000);

      await origin.become("down");
      expect(await schedulerFetch(root)).toEqual(expect.any(String));
      expect(await locked.times()).toHaveLength(6);
    });
  });

  it("REQ-083/S-2/AC-3 a ref that stands in the way of origin/main is no held lock, and is reported at the first fetch", async () => {
    await withArchitectRepo(async ({ root }) => {
      await withOrigin(root);
      await git(["update-ref", `${ORIGIN_MAIN}/x`, "HEAD"], root);
      const dir = join(root, "..", "blocked-git");
      const env = await scriptedGit(dir, { before: onCall(FETCH, `echo fetch >> '${dir}/fetches'`) });
      vi.stubEnv("PATH", env.PATH);

      const said = await schedulerFetch(root);

      // Git versions word this refusal differently: its removal shows the cause, not a sentence of git.
      expect(said).toEqual(expect.stringMatching(/\S/));
      expect(linesOf(await readFile(join(dir, "fetches"), "utf8")), said).toHaveLength(1);
      await git(["update-ref", "-d", `${ORIGIN_MAIN}/x`], root);
      expect(await schedulerFetch(root)).toBeUndefined();
    });
  });
});

const INTEGRATION = "fx/REQ-010/integration";
const URL = "https://example.test/pr/1";
const AT = "2026-12-07T10:00:00.000Z";

/** REQ-010 with its two stories and an acceptance checklist whose four items are covered. */
const ACCEPTED_FILES: Readonly<Record<string, string>> = {
  ...PROJECT_FILES,
  [`${REQ}/checklists/acceptance.yaml`]: [
    "format: 1",
    "stage: acceptance",
    "target: REQ-010",
    "items:",
    ...["stories-landed", "tests-green", "profile-checks-pass", "coverage-complete"].flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${REQ}/request.md#stories`]),
    "",
  ].join("\n"),
};

interface LockedPr {
  readonly root: string;
  readonly locked: Locked;
  readonly gh: FakeGh;
  readonly result: RunResult;
}

/** Runs `fx request pr` for an accepted request while the ref of the remote's moved main branch is locked. */
async function withLockedPr(leaves: boolean, fn: (pr: LockedPr) => Promise<void>): Promise<void> {
  await withArchitectRepo(async ({ root, parent }) => {
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "the request"], root);
    const origin = await withOrigin(root);
    let head = await git(["rev-parse", "main"], root);
    for (const [target, path, text] of [
      ["REQ-010/S-1", MATH_FILE, MATH_GOOD],
      ["REQ-010/S-2", "packages/kernel/src/square.ts", "export function square(n: number): number { return n * n; }\n"],
    ] as const) {
      head = await commitOnto(root, head, { [path]: text }, `land(${target})`);
      await appendLine(root, STEPS, { at: AT, level: "L0", target, step: "landed" });
    }
    await setBranch(root, INTEGRATION, head);
    await appendLine(root, STEPS, { at: AT, level: "L0", target: "REQ-010", step: "request_checked", head, result: "pass", checks: [{ name: "unit tests", ok: true }] });
    const gate = await fx(["gate", "acceptance", "REQ-010"], root);
    expect(gate.code, gate.stdout + gate.stderr).toBe(0);
    const locked = await lockedRef(root, origin, leaves);
    const gh = await fakeGh(join(parent, "fake-gh"), URL);

    await fn({ root, locked, gh, result: await fx(["request", "pr", "REQ-010"], root, { ...gh.env, ...locked.env }) });
  }, null, ACCEPTED_FILES);
}

async function openedUrls(root: string): Promise<unknown[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["step"] === "pr_opened").map((record) => record["url"]);
}

describe("REQ-083/S-2 the fetch of fx request pr that meets another tries again", () => {
  it("REQ-083/S-2/AC-4 opens the pull request once the lock of the ref is gone", async () => {
    await withLockedPr(true, async ({ root, locked, gh, result }) => {
      const said = result.stdout + result.stderr;
      expect(said).not.toContain("PR_WORKFLOWS");
      expect(result.code, said).toBe(0);
      expect(linesOf(result.stdout)).toContain(URL);
      expect(await gh.creates()).toHaveLength(1);
      expect(await openedUrls(root)).toEqual([URL]);
      expect(await refOf(root, ORIGIN_MAIN)).toBe(locked.head);
      expect(await locked.languages()).toEqual(["C", "C"]);
    });
  });

  it("REQ-083/S-2/AC-4 a lock that stays is refused with PR_WORKFLOWS after five fetches, and opens nothing", async () => {
    await withLockedPr(false, async ({ root, locked, gh, result }) => {
      const said = result.stdout + result.stderr;
      expect(result.code, said).toBe(1);
      expect(said).toContain("PR_WORKFLOWS");
      expect(await gh.creates()).toEqual([]);
      expect(await openedUrls(root)).toEqual([]);
      expect(await locked.times()).toHaveLength(5);
    });
  });
});

/** A content whose write fails after its first bytes, as on a full disk. */
function failingContent(): Uint8Array {
  function* parts(): Generator<Buffer> {
    yield Buffer.from("part");
    throw new Error("the disk is full");
  }
  return parts() as unknown as Uint8Array;
}

/** A content during whose write another process runs `act`. */
function contentDuring(act: () => void): Uint8Array {
  function* parts(): Generator<Buffer> {
    yield Buffer.from("a");
    act();
    yield Buffer.from("b");
  }
  return parts() as unknown as Uint8Array;
}

/** Runs `fn` with a folder that holds the file `old.txt`, the link `link` and the folder `folder`. */
async function withOldEntries(fn: (base: string) => Promise<void>): Promise<void> {
  const base = await realpath(await mkdtemp(join(tmpdir(), "fx-shared-")));
  try {
    await mkdir(join(base, "dir", "folder"), { recursive: true });
    await writeFile(join(base, "dir", "old.txt"), "old");
    await writeFile(join(base, "dir", "folder", "inner.txt"), "inner");
    await symlink("old.txt", join(base, "dir", "link"));
    await fn(base);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

/** Every entry under `dir`: the text of a file, the target of a link. */
async function entriesOf(base: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const name of (await readdir(join(base, "dir"), { recursive: true })).sort()) {
    const path = join(base, "dir", name);
    const info = await lstat(path);
    found[name] = info.isSymbolicLink() ? `-> ${await readlink(path)}` : info.isDirectory() ? "(folder)" : await readFile(path, "utf8");
  }
  return found;
}

const OLD_ENTRIES = { folder: "(folder)", "folder/inner.txt": "inner", link: "-> old.txt", "old.txt": "old" };

describe("REQ-083/S-2 a file is replaced, never removed first", () => {
  it("REQ-083/S-2/AC-5 a write that fails keeps the old file and leaves no other", async () => {
    await withOldEntries(async (base) => {
      await expect(writeInside(base, "dir/old.txt", failingContent())).rejects.toThrow();
      expect(await entriesOf(base)).toEqual(OLD_ENTRIES);

      await expect(writeInside(base, "dir/new.txt", failingContent())).rejects.toThrow();
      expect(await entriesOf(base)).toEqual(OLD_ENTRIES);
    });
  });

  it("REQ-083/S-2/AC-5 a restore that fails keeps the file, the link or the folder that stands at the path", async () => {
    const entries: Readonly<Record<string, () => Entry>> = {
      "a file": () => ({ kind: "file", bytes: failingContent() as Buffer, mode: 0o644 }),
      // No system makes a link whose target holds a zero byte.
      "a link": () => ({ kind: "link", target: "a\0b" }),
    };
    for (const [what, entry] of Object.entries(entries)) {
      for (const path of ["dir/old.txt", "dir/link", "dir/folder"]) {
        await withOldEntries(async (base) => {
          await expect(restoreInside(base, path, entry()), `${what} at ${path}`).rejects.toThrow();
          expect(await entriesOf(base), `${what} at ${path}`).toEqual(OLD_ENTRIES);
        });
      }
    }
  });

  it("REQ-083/S-2/AC-5 a folder or a link that comes to the path during the write is refused and kept", async () => {
    await withOldEntries(async (base) => {
      const path = join(base, "dir", "new.txt");
      const makeFolder = (): void => {
        mkdirSync(path);
        writeFileSync(join(path, "work.txt"), "work");
      };
      const refused = await writeInside(base, "dir/new.txt", contentDuring(makeFolder)).then(() => false, () => true);
      expect.soft({ refused, entries: await entriesOf(base) }, "a folder").toEqual({
        refused: true,
        entries: { ...OLD_ENTRIES, "new.txt": "(folder)", "new.txt/work.txt": "work" },
      });
    });
    await withOldEntries(async (base) => {
      const makeLink = (): void => { symlinkSync("elsewhere", join(base, "dir", "new.txt")); };
      const refused = await writeInside(base, "dir/new.txt", contentDuring(makeLink)).then(() => false, () => true);
      expect.soft({ refused, entries: await entriesOf(base) }, "a link").toEqual({
        refused: true,
        entries: { ...OLD_ENTRIES, "new.txt": "-> elsewhere" },
      });
    });
  });
});
