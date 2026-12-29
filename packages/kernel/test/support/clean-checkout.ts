import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { writeLiveRun } from "../../src/engine/live-files.ts";
import { nextRunId, RAW_DIR } from "../../src/measure/record.ts";
import { withCleanRepo, type CleanRepo, type CleanRepoOptions } from "./clean-repo.ts";
import { COMMANDS } from "./schedule-guard.ts";
import { snapshot } from "./schedule-lease.ts";
import { git } from "./story-repo.ts";
import type { RunResult } from "./temp-workspace.ts";

/** REQ-080/S-2: a current checkout, other checkouts of the same project beside it, and a folder for the raw outputs. */

export const MARK = ".fx-raw-copy";
export const LIVE_NAME = "fx-0123456789ab-20261229t101112345z-00000001";

export interface CheckoutWorld {
  /** The current checkout, its `origin`, and the folder that holds them all. */
  readonly repo: CleanRepo;
  readonly parent: string;
  /** The folder given to `--raw-to`; it exists. */
  readonly rawTo: string;
  /** Clones the remote into `<parent>/<name>`: a checkout that keeps nothing. */
  readonly clone: (name: string) => Promise<string>;
}

export async function withCheckouts(fn: (world: CheckoutWorld) => Promise<void>, first: Pick<CleanRepoOptions, "files" | "links"> = {}): Promise<void> {
  await withCleanRepo({ ...first, stories: [] }, async (repo) => {
    const parent = join(repo.root, "..");
    const rawTo = join(parent, "raw-copies");
    await mkdir(rawTo);
    // As in a real project, `.factory/state` holds a tracked file beside the ignored raw outputs.
    await mkdir(join(repo.root, ".factory", "state"), { recursive: true });
    await writeFile(join(repo.root, ".factory", "state", "steps.jsonl"), "");
    await git(["add", "-A"], repo.root);
    await git(["commit", "-q", "-m", "state"], repo.root);
    await git(["push", "-q", "origin", "main"], repo.root);
    await fn({
      repo,
      parent,
      rawTo,
      async clone(name) {
        const folder = join(parent, name);
        await git(["clone", "-q", repo.origin.bare, folder], parent);
        await nameAuthor(folder);
        await appendFile(join(folder, ".git", "info", "exclude"), `.fx/\n${RAW_DIR}\n`);
        return folder;
      },
    });
  });
}

export async function nameAuthor(folder: string): Promise<void> {
  await git(["config", "user.name", "Ada"], folder);
  await git(["config", "user.email", "ada@example.com"], folder);
}

/** Commits every change on a new branch and pushes it: the remote holds the commit. */
export async function pushOn(folder: string, branch: string): Promise<void> {
  await git(["switch", "-q", "-c", branch], folder);
  await git(["add", "-A"], folder);
  await git(["commit", "-q", "-m", branch], folder);
  await git(["push", "-q", "origin", branch], folder);
}

/** The name of the output of a run that started `days` days ago. */
export function rawName(days: number): string {
  return `${nextRunId(new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString(), undefined)}.jsonl`;
}

/** Writes a raw output into a checkout, readable by others. */
export async function writeRaw(checkout: string, name: string, text: string): Promise<void> {
  await mkdir(join(checkout, RAW_DIR), { recursive: true });
  await writeFile(join(checkout, RAW_DIR, name), text, { mode: 0o644 });
}

/** Makes a folder of raw copies, mode 0700, with the given files, and the mark unless `marked` is false. */
export async function copyFolder(path: string, files: Readonly<Record<string, string>>, marked = true): Promise<void> {
  await mkdir(path, { mode: 0o700 });
  if (marked) await writeFile(join(path, MARK), "", { mode: 0o600 });
  for (const [name, text] of Object.entries(files)) await writeFile(join(path, name), text, { mode: 0o600 });
}

/** A live file of `pid`; without a start time a living process cannot be told. */
export async function liveRunIn(checkout: string, pid: number): Promise<void> {
  const problems = await writeLiveRun(checkout, {
    format: 1,
    name: LIVE_NAME,
    target: "REQ-010/S-1",
    step: "red",
    agent: "test-author",
    runner: "direct",
    started_at: "2026-12-29T10:11:12.345Z",
    time_limit_ms: 2_700_000,
    pid,
    process_start: null,
  });
  if (problems.length > 0) throw new Error(JSON.stringify(problems));
}

/** Registers a command of `pid` in the checkout, as the guard of the scheduler does. */
export async function registerCommand(checkout: string, pid: number): Promise<void> {
  await mkdir(join(checkout, COMMANDS), { recursive: true, mode: 0o700 });
  const entry = { pid, startedAt: "2026-12-29T10:11:12.345Z", command: "story run REQ-010/S-1", scheduled: false };
  await writeFile(join(checkout, COMMANDS, `${String(pid)}.json`), JSON.stringify(entry), { mode: 0o600 });
}

/** The entries under `folder` that `before` had and that are gone. */
export async function goneFrom(folder: string, before: Readonly<Record<string, string>>): Promise<string[]> {
  const after = await snapshot(folder).catch((): Record<string, string> => ({}));
  return Object.keys(before).filter((path) => after[path] === undefined);
}

/** The lines of the standard output that name the path, or its last part, and match `verb`. */
export function linesAbout(result: RunResult, path: string, verb: RegExp): string[] {
  return result.stdout.split("\n").filter((line) => line.includes(basename(path)) && verb.test(line));
}
