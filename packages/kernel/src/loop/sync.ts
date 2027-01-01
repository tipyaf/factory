import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { undoOnStop, writing } from "../engine/running.ts";
import { git, gitFailure, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { isStateFile, mergedRecords, planSync, specStays, syncDirty, syncRestored, withMissingLines } from "../story/sync.ts";
import { claimSync, encodingOf, headText, healRecords, isRecordFile, readIfAny, removeSync, restoreSync, saveFile, syncFolder } from "./sync-save.ts";
import { changedFiles, filesUnder } from "./worktree.ts";

export interface MergedRecords {
  readonly path: string;
  readonly local: number;
}

export type SyncOutcome =
  | { readonly ok: true; readonly head: string; readonly kept: readonly string[]; readonly merged: readonly MergedRecords[] }
  | { readonly ok: false; readonly problems: readonly Problem[] };

function failed(code: string, message: string): SyncOutcome {
  return { ok: false, problems: [problem(code, message, 1)] };
}

type Texts = Record<string, string>;

async function stateTexts(root: string): Promise<Texts> {
  const texts: Texts = {};
  for (const path of (await filesUnder(root, ".factory")).filter(isStateFile)) {
    const text = await readFile(join(root, path), encodingOf(path)).catch(() => undefined);
    if (text !== undefined) texts[path] = text;
  }
  return texts;
}

async function write(root: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text, encodingOf(path));
}

/** git cannot run after a signal: what was replaced is put back from memory. */
async function putBackOnStop(root: string, originals: Texts): Promise<void> {
  for (const [path, text] of Object.entries(originals)) {
    const current = await readIfAny(join(root, path), encodingOf(path));
    await write(root, path, isRecordFile(path) && current !== undefined ? withMissingLines(current, text) : text);
  }
  await removeSync(root);
}

interface Attempt {
  readonly outcome: SyncOutcome;
  /** A record added meanwhile made git refuse the move. */
  readonly again: boolean;
}

interface Refusal {
  readonly command: string;
  readonly stderr: string;
}

async function refusal(root: string, args: readonly string[]): Promise<Refusal | undefined> {
  const result = await git(args, root);
  return result.code === 0 ? undefined : { command: `git ${args.join(" ")}`, stderr: gitFailure(result) };
}

/** Takes the local version of `path` out of the way of the move. */
async function takeAway(root: string, path: string, committed: boolean): Promise<Refusal | undefined> {
  if (committed) return refusal(root, ["checkout", "HEAD", "--", path]);
  // a staged file must leave the index too, or git keeps it out of the checkout
  if ((await git(["ls-files", "--error-unmatch", "--", path], root)).code === 0) {
    const refused = await refusal(root, ["rm", "--cached", "--force", "--quiet", "--", path]);
    if (refused !== undefined) return refused;
  }
  await rm(join(root, path), { force: true });
  return undefined;
}

const done = (outcome: SyncOutcome): Attempt => ({ outcome, again: false });

async function attempt(root: string, mainBranch: string): Promise<Attempt> {
  const target = `origin/${mainBranch}`;
  const changed = await changedFiles(root);
  const texts: Record<string, string | undefined> = {};
  const remote: Record<string, string | undefined> = {};
  const head: Record<string, string | undefined> = {};
  for (const path of changed.filter((item) => !isStateFile(item))) {
    texts[path] = await readFile(join(root, path), encodingOf(path)).catch(() => undefined);
    remote[path] = await headText(root, target, path);
    head[path] = await headText(root, "HEAD", path);
  }
  const dirty = syncDirty({ changed, local: texts, remote, head });
  if (dirty.length > 0) return done({ ok: false, problems: dirty });
  const states = await stateTexts(root);
  for (const [path, text] of Object.entries(states)) {
    remote[path] = await headText(root, target, path);
    if (isRecordFile(path)) continue;
    // a committed checklist is git's to move; one that the move leaves alone stays as it is
    const committed = await headText(root, "HEAD", path);
    if (text === committed || (remote[path] !== undefined && specStays(path, text, committed, remote[path]))) Reflect.deleteProperty(states, path);
  }
  const problems = planSync({ local: states, remote });
  if (problems.length > 0) return done({ ok: false, problems });

  // what will be replaced: the state files, and the changed files that have the target's text already
  const originals: Texts = { ...states };
  for (const [path, text] of Object.entries(texts)) {
    if (text !== undefined && !path.startsWith(".fx/") && !specStays(path, text, head[path], remote[path])) originals[path] = text;
  }
  const paths = Object.keys(originals).sort();
  if (!(await claimSync(root))) return done(failed("SYNC_UNFINISHED", "another `fx state sync` is running: wait for it to end"));
  for (const path of paths) await saveFile(root, path, originals[path] ?? "");
  const keepStates = undoOnStop(() => putBackOnStop(root, originals));
  const seen = { added: false };
  /** The text of a record file with the lines that are new in the checkout. */
  const withNew = async (path: string, text: string, ignored?: string): Promise<string> => {
    if (!isRecordFile(path)) return text;
    const found = withMissingLines(text, (await readIfAny(join(root, path), encodingOf(path))) ?? "", ignored);
    if (found !== text) seen.added = true;
    return found;
  };
  const heads: Record<string, string | undefined> = {};
  let refused: Refusal | undefined;
  for (const path of paths) {
    heads[path] = await headText(root, "HEAD", path);
    const text = originals[path] ?? "";
    const found = await withNew(path, text, heads[path]);
    if (found !== text) {
      originals[path] = found;
      await saveFile(root, path, found);
    }
    refused = await takeAway(root, path, heads[path] !== undefined);
    if (refused !== undefined) break;
  }
  refused ??= await refusal(root, ["merge", "--ff-only", "--quiet", target]);
  const local: Texts = { ...originals };
  const merged: MergedRecords[] = [];
  const records = Object.fromEntries(Object.entries(originals).filter(([path]) => isStateFile(path)));
  for (const item of mergedRecords(records, remote)) {
    local[item.path] = item.text;
    merged.push({ path: item.path, local: item.local });
  }
  const kept = syncRestored(local, remote);
  await writing(
    (async () => {
      if (refused === undefined) {
        for (const path of kept) await write(root, path, await withNew(path, local[path] ?? ""));
      } else {
        for (const path of paths) await write(root, path, await withNew(path, originals[path] ?? "", heads[path]));
      }
      await removeSync(root);
    })().then(keepStates),
  );
  if (refused !== undefined) {
    // a record file that did not exist before is new too
    const appeared = Object.keys(await stateTexts(root)).some((path) => isRecordFile(path) && !Object.hasOwn(originals, path) && !Object.hasOwn(states, path));
    return { outcome: failed("SYNC_NOT_FAST_FORWARD", `${refused.command} failed: ${refused.stderr}`), again: seen.added || appeared };
  }
  return done({ ok: true, head: await gitOk(["rev-parse", "HEAD"], root), kept, merged });
}

/**
 * Fast-forwards the main checkout to `origin/<main branch>`, keeping the local state files (REQ-006/S-7, REQ-074/S-6).
 * With `fetched`, `origin/<main branch>` was just fetched and is not fetched again.
 */
export async function syncState(root: string, mainBranch: string, options: { readonly fetched?: boolean } = {}): Promise<SyncOutcome> {
  const folder = await syncFolder(root);
  if (folder.state === "running") return failed("SYNC_UNFINISHED", `another \`fx state sync\` is running (pid ${String(folder.pid)}): wait for it to end`);
  if (folder.state === "dead") await restoreSync(root);
  const branch = (await git(["symbolic-ref", "--quiet", "--short", "HEAD"], root)).stdout.trim();
  if (branch !== mainBranch) return failed("SYNC_WRONG_BRANCH", `the current branch is \`${branch}\`, not \`${mainBranch}\``);
  if (options.fetched !== true) {
    const fetched = await git(["fetch", "--quiet", "origin"], root);
    if (fetched.code !== 0) return failed("SYNC_FETCH_FAILED", `git fetch origin failed: ${gitFailure(fetched)}`);
  }
  const target = `origin/${mainBranch}`;
  if ((await git(["merge-base", "--is-ancestor", "HEAD", target], root)).code !== 0) return failed("SYNC_NOT_FAST_FORWARD", `${target} is not a descendant of HEAD`);
  await healRecords(root);
  const first = await attempt(root, mainBranch);
  return first.again ? (await attempt(root, mainBranch)).outcome : first.outcome;
}
