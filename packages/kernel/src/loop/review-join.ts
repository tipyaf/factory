import { mkdtemp, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { treeEntries } from "../check/box-kernel.ts";
import {
  automaticMerge,
  diffLines,
  dueProofs,
  handJoinFault,
  isBlob,
  keepable,
  keptReport,
  recordJoinFault,
  sameChange,
  unproved,
  type FileChange,
} from "../check/review-join.ts";
import { sha256 } from "../check/review-journal.ts";
import type { Replay, ReviewRecord } from "../check/review-shape.ts";
import { git, gitOk, type GitResult } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { objects } from "./check-scope.ts";
import type { ReviewPorts } from "./review-box.ts";
import { blobText, changedFiles, changeDiff, identities, SCHEMA_PATH, TEXT_PATH } from "./review-inputs.ts";
import { appendLine, keep, loadJournal, locked, pullFolder, type Journal } from "./review-journal.ts";
import { fetchMissing, MAIN, readPullRequest } from "./review-pull.ts";
import { replayProofs } from "./review-run.ts";

const KERNEL_PATH = "packages/kernel";

type Refused = { readonly problems: readonly Problem[] };
type Joined = { readonly joined: readonly string[] } | { readonly fault: string };

const refused = (code: string, message: string): Refused => ({ problems: [problem(code, message, 1)] });
const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** What `objects` prints; throws when git fails. */
async function read(root: string, args: readonly string[]): Promise<string> {
  const result = await objects(args, root);
  if (result.code !== 0) throw new Error(`git ${args[0] ?? ""} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

type Clean = (args: readonly string[], encoding?: BufferEncoding) => Promise<GitResult>;

/** Runs `use` with git in an empty bare repository that reads the objects of `root`; no setting or attribute reaches it. */
async function apart<T>(root: string, use: (clean: Clean) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), "fx-join-"));
  const env = {
    GIT_DIR: folder,
    GIT_COMMON_DIR: folder,
    GIT_OBJECT_DIRECTORY: join(folder, "objects"),
    GIT_GRAFT_FILE: "/dev/null",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_COUNT: "0",
    GIT_CONFIG_PARAMETERS: "",
    GIT_ATTR_NOSYSTEM: "1",
  };
  try {
    const format = await read(root, ["rev-parse", "--show-object-format"]);
    const store = await read(root, ["rev-parse", "--path-format=absolute", "--git-path", "objects"]);
    await gitOk(["init", "-q", "--bare", "--template=", `--object-format=${format}`, folder], folder, env);
    await writeFile(join(folder, "objects/info/alternates"), `${store}\n`);
    const empty = await gitOk(["hash-object", "-t", "tree", "/dev/null"], folder, env);
    return await use((args, encoding) =>
      git(["--no-replace-objects", "-c", "core.attributesFile=/dev/null", `--attr-source=${empty}`, ...args], folder, env, undefined, encoding),
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

interface Entry {
  readonly mode: string;
  /** One character for each byte; `undefined` for what is not a blob. */
  readonly bytes: Uint8Array | undefined;
}

async function entryOf(clean: Clean, commit: string, path: string): Promise<Entry | undefined> {
  const listed = await clean(["ls-tree", "-z", "--full-tree", commit, "--", path]);
  const entries = listed.code === 0 ? treeEntries(listed.stdout) : undefined;
  if (entries === undefined) throw new Error(`cannot read ${path} of ${commit}`);
  const entry = entries.find((item) => item.path === path);
  if (entry === undefined) return undefined;
  const blob = await clean(["cat-file", "blob", entry.oid], "latin1");
  if (blob.code !== 0) throw new Error(`cannot read ${path} of ${commit}`);
  return { mode: entry.mode, bytes: Buffer.from(blob.stdout, "latin1") };
}

/** Why the file of the merge `commit` cannot be accepted as joined by hand. */
async function fileFault(clean: Clean, commit: string, [ours, theirs]: readonly [string, string], path: string): Promise<string | undefined> {
  const joined = await entryOf(clean, commit, path);
  const why = handJoinFault(path, joined?.mode);
  if (why !== undefined) return why;
  const [left, right] = [await entryOf(clean, ours, path), await entryOf(clean, theirs, path)];
  return recordJoinFault(left?.bytes, right?.bytes, joined?.bytes ?? new Uint8Array());
}

/** The files of one merge that were joined by hand, when each is accepted. */
async function mergeFault(clean: Clean, commit: string, parents: readonly [string, string]): Promise<Joined> {
  const merged = await clean(["merge-tree", "--write-tree", "--name-only", "-z", ...parents]);
  const automatic = automaticMerge(merged.code, merged.stdout);
  if ("fault" in automatic) return { fault: `${commit} ${automatic.fault}` };
  const differ = await clean(["diff-tree", "-r", "-z", "--name-only", "--no-renames", "--ignore-submodules=none", automatic.tree, `${commit}^{tree}`]);
  if (differ.code !== 0) return { fault: `${commit} cannot be compared with its automatic merge` };
  const joined = [...new Set([...automatic.conflicts, ...differ.stdout.split("\0").filter((path) => path !== "")])].sort();
  for (const path of joined) {
    const why = await fileFault(clean, commit, parents, path);
    if (why !== undefined) return { fault: `${commit} ${path}: ${why}` };
  }
  return { joined };
}

/** Whether the commits from `head` back to `from` are automatic merges of `main`, but for sound joins of state records. */
export async function joinFault(root: string, from: string, head: string): Promise<Joined> {
  try {
    return await apart(root, async (clean) => {
      const joined = new Set<string>();
      let commit = head;
      while (commit !== from) {
        const [, ...parents] = (await read(root, ["rev-list", "--parents", "--max-count=1", commit, "--"])).split(" ");
        const [first, second] = parents;
        if (first === undefined || second === undefined || parents.length !== 2) return { fault: `${commit} is not a merge of main: it has ${String(parents.length)} parents` };
        if ((await objects(["merge-base", "--is-ancestor", second, MAIN], root)).code !== 0) return { fault: `${commit} merges ${second}, which is not on main` };
        const merge = await mergeFault(clean, commit, [first, second]);
        if ("fault" in merge) return merge;
        for (const path of merge.joined) joined.add(path);
        commit = first;
      }
      return { joined: [...joined].sort() };
    });
  } catch (error) {
    return { fault: `${head}: ${reason(error)}` };
  }
}

/**
 * The last commit of the own history of `main` that `head` holds. A commit of the branch that `main` merged later is not
 * on its first parents, so the change of a reviewed head stays the one that was reviewed.
 */
async function reviewBase(root: string, head: string): Promise<string> {
  const later = await read(root, ["rev-list", "--first-parent", MAIN, `^${head}`, "--"]);
  const oldest = later.split("\n").at(-1) ?? "";
  return read(root, ["rev-parse", "--verify", oldest === "" ? MAIN : `${oldest}^`]);
}

/** The change of `head` against `base`, file by file. */
async function changeOf(root: string, base: string, head: string): Promise<ReadonlyMap<string, FileChange>> {
  const listed = await changedFiles(root, base, head);
  if ("problems" in listed) throw new Error(listed.problems.map((item) => item.message).join("; "));
  const contents = await identities(root, head);
  const change = new Map<string, FileChange>();
  for (const { path, kind } of listed.files) {
    const lines = diffLines(await changeDiff(root, base, head, [path], base, "latin1"));
    const shows = lines.added.length + lines.removed.length > 0;
    change.set(path, { kind, ...lines, other: shows ? null : (contents.get(path) ?? "removed") });
  }
  return change;
}

/** `joinFault`, then `sameChange` on the change of each head. */
export async function joinProof(root: string, from: string, head: string): Promise<Joined> {
  const joined = await joinFault(root, from, head);
  if ("fault" in joined) return joined;
  try {
    const before = await changeOf(root, await reviewBase(root, from), from);
    const after = await changeOf(root, await read(root, ["merge-base", MAIN, head]), head);
    const fault = sameChange(before, after);
    return fault === undefined ? joined : { fault };
  } catch (error) {
    return { fault: `${head}: ${reason(error)}` };
  }
}

/** Whether each file of the commit checked out has its bytes in `folder`; a clean filter can hide a change from the status. */
async function holdsItsFiles(folder: string): Promise<boolean> {
  const listed = await objects(["ls-tree", "-r", "-z", "HEAD", "--", "."], folder);
  const entries = listed.code === 0 ? treeEntries(listed.stdout) : undefined;
  if (entries === undefined) return false;
  for (const { path, mode, oid } of entries) {
    if (mode === "160000") continue;
    const file = join(folder, path);
    const bytes = await (mode === "120000" ? readlink(file, "buffer") : readFile(file)).catch(() => undefined);
    if (bytes === undefined || !isBlob(bytes, oid)) return false;
  }
  return true;
}

/** Why the kernel of `folder` is not the one of `main`. */
async function kernelFault(root: string, folder: string): Promise<string | undefined> {
  const tree = await objects(["rev-parse", "--verify", "--quiet", "HEAD:./"], folder).catch(() => undefined);
  if (tree?.code !== 0) return `${folder} is not in a git checkout`;
  const main = await objects(["rev-parse", "--verify", "--quiet", `${MAIN}:${KERNEL_PATH}`], root);
  if (main.code !== 0 || main.stdout !== tree.stdout) return `${folder} is not ${KERNEL_PATH} of origin/main`;
  const status = await objects(["status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none", "--", "."], folder);
  // A file that the index is told not to look at would not show in the status.
  const listed = await objects(["ls-files", "-v", "-z", "--", "."], folder);
  const hidden = listed.stdout.split("\0").some((line) => line !== "" && !line.startsWith("H "));
  const clean = status.code === 0 && status.stdout === "" && listed.code === 0 && !hidden && (await holdsItsFiles(folder));
  return clean ? undefined : `${folder} has a changed or a new file`;
}

interface Asked {
  readonly pr: number;
  readonly head: string;
}

type Kept = { readonly from: string; readonly joined: readonly string[] } | Refused;

/** What of the review on `main` is not the one of the record. */
async function moved(root: string, main: string, { envelope }: ReviewRecord): Promise<("text" | "schema")[]> {
  const parts = [["text", TEXT_PATH, envelope.text_sha256], ["schema", SCHEMA_PATH, envelope.schema_sha256]] as const;
  const found: ("text" | "schema")[] = [];
  for (const [name, path, kept] of parts) {
    if (sha256((await blobText(root, main, path)) ?? "") !== kept) found.push(name);
  }
  return found;
}

/** Steps 3 to 7 of `keep`, under the lock of the journal. */
async function keptInJournal(root: string, journal: Journal, head: string, ports: ReviewPorts): Promise<Kept> {
  const found = keepable(journal.entries, head);
  if ("why" in found) return refused("REVIEW_NOTHING_TO_KEEP", found.why);
  const { head: from, content } = found.last;
  await fetchMissing(root, [from]);
  const main = await read(root, ["rev-parse", "--verify", MAIN]);
  const proof = await joinProof(root, from, head);
  if ("fault" in proof) return refused("REVIEW_NOT_KEPT", proof.fault);
  const due = dueProofs(journal.entries.flatMap((entry) => (entry.kind === "record" ? [entry.content] : [])));
  let replays: readonly Replay[] = [];
  if (due.length > 0) {
    const base = await read(root, ["merge-base", main, head]);
    replays = await replayProofs(root, { base, head, proofs: due, install: content.envelope.review_kind === "code" }, ports);
  }
  const left = unproved(due, replays, head);
  if (left.length > 0) return refused("REVIEW_NOT_KEPT", `the proof of ${left.join(", ")} is not \`gone\` on ${head}`);
  const report = keptReport({ head, from, joined: proof.joined, moved: await moved(root, main, content) });
  const file = await keep(journal.folder, `kept-${String(journal.entries.length + 1)}.txt`, report);
  await appendLine(journal, "kept", { from, head, main, joined: proof.joined, replays, report: file });
  return { from, joined: proof.joined };
}

/** The whole of `fx review keep`: the GO of the last record, kept for a head that only joined `main`. */
export async function keepGo(root: string, { pr, head }: Asked, kernel: string, ports: ReviewPorts): Promise<Kept> {
  const place = await pullFolder(process.env["FX_REVIEW_RECORDS"], pr);
  if ("problems" in place) return place;
  const pull = await readPullRequest(root, pr, head);
  if ("problems" in pull) return pull;
  const fault = await kernelFault(root, kernel);
  if (fault !== undefined) return refused("REVIEW_KERNEL", fault);
  return locked(place.folder, async () => {
    const journal = await loadJournal(place.folder);
    return "problems" in journal ? journal : keptInJournal(root, journal, head, ports);
  });
}
