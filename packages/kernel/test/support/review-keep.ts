import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findingPrint } from "../../src/check/review-journal.ts";
import { commitOnBranch } from "./integration-commit.ts";
import { cleanReview, edited, type Json } from "./review-file.ts";
import { HIGH, JournalBuilder, LOW, MEDIUM, sha256, type RoundInput } from "./review-journal.ts";
import type { KeepConfig, ReplayAnswer } from "./review-keep-cli.ts";
import { about, PR, withPull, type Env, type PullRepo } from "./review-records.ts";
import type { BoxCall } from "./review-run-cli.ts";
import { git } from "./story-repo.ts";
import { run, type RunResult } from "./temp-workspace.ts";

/** REQ-069/S-1: a pull request with a GO, joins of `main` made without a checkout, and `fx review keep` with a stub of the box. */

type Files = Readonly<Record<string, string>>;

export const GATES_FILE = ".factory/state/gates.jsonl";
export const SOURCE_FILE = "src/half.ts";
export const OTHER_FILE = "docs/other.md";
export const KERNEL_FILE = "packages/kernel/src/half.ts";
/** The change moves its files to two folders. */
export const SPLIT_FOLDER = "docs/lib";

const jsonLines = (gates: readonly string[]): string => gates.map((gate) => `${JSON.stringify({ gate })}\n`).join("");
const START = ["specs", "red"];
const OURS = ["ours green", "ours review"];
const THEIRS = ["theirs green", "theirs review"];
/** The state record with exactly the lines of both sides. */
export const JOINED_GATES = jsonLines([...START, ...OURS, ...THEIRS]);
/** The same with one line of `main` changed. */
export const CHANGED_GATES = jsonLines([...START, ...OURS, "theirs grey", "theirs review"]);

const SOURCE_HEAD = "export const half = (n: number): number => n / 2;\n";
const SOURCE_MIDDLE = Array.from({ length: 10 }, (_, index) => `// ${String(index)}\n`).join("");
/** The source file, with other first lines or other lines at its end. */
export const source = ({ first = SOURCE_HEAD, end = "" }: { readonly first?: string; readonly end?: string }): string => `${first}${SOURCE_MIDDLE}${end}`;
export const OURS_END = "export const third = 3;\n";
const OTHER_TEXT = "# Other\nNo change touches it.\n";

const MAIN_FILES: Files = {
  ".gitignore": "node_modules/\n",
  // The install of the proofs starts this file of `main`.
  "packages/kernel/src/cli/box-install-main.ts": "process.exitCode = 0;\n",
  [KERNEL_FILE]: SOURCE_HEAD,
  [SOURCE_FILE]: source({}),
  [OTHER_FILE]: OTHER_TEXT,
  [GATES_FILE]: jsonLines(START),
  ...Object.fromEntries(["a", "b", "c", "d"].map((name) => [`${SPLIT_FOLDER}/${name}.md`, `# ${name}\n${`A line of ${name}.\n`.repeat(10)}`])),
};
export const THEIR_GATES: Files = { [GATES_FILE]: jsonLines([...START, ...THEIRS]) };

export interface KeepRepo extends PullRepo {
  /** The tip of `main` before any join. */
  readonly main: string;
  /** The head that has the GO. */
  readonly reviewed: string;
  /** The folder of a kernel that is the one of `main`. */
  readonly kernel: string;
  /** A commit on top of `parent`; no branch of the remote moves. */
  readonly commit: (parent: string, files: Files) => Promise<string>;
  /** The merge of `theirs` in `ours`, the reviewed head when it is not given: the automatic one with `files` written over it. */
  readonly joinMain: (theirs: string, files?: Files, ours?: string) => Promise<string>;
  /** Gives the remote this head of the pull request and this tip of `main`. */
  readonly publish: (head: string, main: string) => Promise<void>;
  /** Writes this journal, the one of `goJournal` when it is not given, in place of the one that is there. */
  readonly journal: (builder?: JournalBuilder) => Promise<void>;
  readonly keep: (head: string, options?: { readonly kernel?: string; readonly answer?: ReplayAnswer; readonly env?: Env }) => Promise<RunResult>;
  /** `fx review gate` on `head`, with the same stub of the box. */
  readonly gate: (head: string, options?: { readonly json?: boolean; readonly env?: Env }) => Promise<RunResult>;
  /** Every kept file but the locks, with its text. */
  readonly keptFiles: () => Promise<Readonly<Record<string, string>>>;
  /** The calls that the box got since the journal was written. */
  readonly calls: () => Promise<BoxCall[]>;
}

export const printOf = (finding: Json): string => {
  const value: object = finding;
  return findingPrint(value as Parameters<typeof findingPrint>[0]);
};

const replayOf = (finding: Json, head: string, accepted: boolean): Json => ({
  id: finding["id"],
  print: printOf(finding),
  head,
  purpose: "finding",
  on_head: { result: "still there", exit: 1, seconds: 0.1, output: "" },
  on_other: { result: accepted ? "gone" : "still there", exit: accepted ? 0 : 1, seconds: 0.1, output: "" },
  accepted,
});

/** The finding whose proof runs again: it was closed, and its proof was accepted. */
export const DUE = String(MEDIUM["id"]);
export const DUE_COMMAND = (MEDIUM["proof"] as Json)["command"];

/** What alters the envelope of a record and its keys that say how it was made. */
export type Made = Pick<RoundInput, "envelope" | "made">;

export interface GoJournal {
  /** Alters both records. */
  readonly each?: Made;
  /** Alters the first record, after `each`. */
  readonly before?: Made;
  /** Alters the envelope of the last record. */
  readonly envelope?: Json;
  /** Who made the first record. */
  readonly first?: "hand" | "run";
}

/**
 * A NO-GO for three findings on `before`, then a GO on `reviewed` that closed them all. The proof of the first was accepted,
 * the one of the second refused, and the third was proved by reading.
 */
export function goJournal(before: string, reviewed: string, { envelope = {}, first = "run", each = {}, before: early = {} }: GoJournal = {}): JournalBuilder {
  const findings = [MEDIUM, HIGH, LOW];
  const rechecks = findings.map((finding) => ({ id: finding["id"], result: "closed", evidence: "It was corrected." }));
  return new JournalBuilder({ pr: PR })
    .round({
      round: 1,
      head: before,
      review: { ...edited(cleanReview(), "files[1].result", "reported"), findings },
      envelope: { ...each.envelope, ...early.envelope },
      made: { made_by: first, replays: [replayOf(MEDIUM, before, true), replayOf(HIGH, before, false)], ...each.made, ...early.made },
    })
    .round({ round: 2, head: reviewed, review: { ...cleanReview(), rechecks, missed_low: [] }, envelope: { ...each.envelope, ...envelope }, made: { made_by: "run", ...each.made } });
}

/** One round, whose high finding the user lets pass. */
export const decidedJournal = (reviewed: string): JournalBuilder =>
  new JournalBuilder({ pr: PR })
    .round({ round: 1, head: reviewed, review: { ...edited(cleanReview(), "files[1].result", "reported"), findings: [HIGH] }, made: { made_by: "run" } })
    .decision(reviewed, { finding: { id: HIGH["id"], print: printOf(HIGH) } });

/** Three rounds on three heads, each a NO-GO for the same finding, a medium one when not given; the answers of round 2 correct it on the third head. */
export function threeRefusals(first: string, second: string, third: string, finding: Json = MEDIUM): JournalBuilder {
  const named = { id: finding["id"], print: printOf(finding) };
  const review = { ...cleanReview(), rechecks: [{ id: finding["id"], result: "open", evidence: "It was tried." }], missed_low: [] };
  const again = (round: number, head: string): RoundInput => ({ round, head, review, earlier: [{ finding, since: 1, result: "open" }] });
  return new JournalBuilder({ pr: PR })
    .round({ round: 1, head: first, review: { ...edited(cleanReview(), "files[1].result", "reported"), findings: [finding] } })
    .answers(first, second, [{ ...named, answer: "disputed", evidence: "The callers give even numbers only." }])
    .round(again(2, second))
    .answers(second, third, [{ ...named, answer: "corrected", commit: third, changed: "An odd number is tried." }])
    .round(again(3, third));
}

/** The sha256 of the review text of `main`. */
export async function textSha(repo: PullRepo): Promise<string> {
  return sha256(await readFile(repo.path("author/packages/kernel/playbooks/pull-request-review/review.md")));
}

/** Moves the files of `SPLIT_FOLDER` to two folders, half of them to each. */
async function split(repo: PullRepo, parent: string): Promise<string> {
  const [author, tree] = [repo.path("author"), repo.path("split")];
  await git(["worktree", "add", "-q", "--detach", tree, parent], author);
  for (const [folder, names] of [["docs/one", ["a", "b"]], ["docs/two", ["c", "d"]]] as const) {
    await mkdir(join(tree, folder));
    await git(["mv", ...names.map((name) => `${SPLIT_FOLDER}/${name}.md`), folder], tree);
  }
  await git(["commit", "-q", "-m", "two folders"], tree);
  return git(["rev-parse", "HEAD"], tree);
}

interface Command {
  readonly kernel?: string;
  readonly answer?: ReplayAnswer;
  readonly json?: boolean;
  readonly env?: Env;
}

export async function withKeep(fn: (repo: KeepRepo) => Promise<void>): Promise<void> {
  await withPull(async (repo) => {
    const { path } = repo;
    const author = path("author");
    const commit: KeepRepo["commit"] = async (parent, files) => {
      await git(["update-ref", "refs/heads/scratch", parent], author);
      return commitOnBranch(author, files, "scratch", "a change");
    };
    const main = await repo.push("main", MAIN_FILES);
    const joinMain: KeepRepo["joinMain"] = async (theirs, files = {}, ours = reviewed) => {
      const merged = await run("git", ["merge-tree", "--write-tree", ours, theirs], author);
      const automatic = await git(["commit-tree", merged.stdout.split("\n")[0] ?? "", "-p", ours, "-m", "the automatic merge"], author);
      const written = Object.keys(files).length === 0 ? automatic : await commit(automatic, files);
      return git(["commit-tree", `${written}^{tree}`, "-p", ours, "-p", theirs, "-m", "join main"], author);
    };
    const before = await joinMain(main, {}, repo.head);
    const reviewed: string = await commit(await split(repo, before), { [SOURCE_FILE]: source({ end: OURS_END }), [GATES_FILE]: jsonLines([...START, ...OURS]) });
    const publish: KeepRepo["publish"] = async (head, tip) => {
      await git(["push", "-q", "origin", `+${head}:refs/heads/change`, `+${head}:refs/pull/${String(PR)}/head`, `+${tip}:refs/heads/main`], author);
      await repo.pull({ headRefOid: head });
    };
    await git(["clone", "-q", path("origin.git"), path("kernel")], path(""));
    for (const folder of ["box", "home"]) await mkdir(path(folder));

    const journal: KeepRepo["journal"] = async (builder = goJournal(before, reviewed, { envelope: { merge_base: main } })) => {
      await rm(repo.kept, { recursive: true, force: true });
      await rm(path("calls.jsonl"), { force: true });
      await mkdir(repo.kept, { mode: 0o700 });
      for (const [name, bytes] of [...builder.files, ["journal.jsonl", builder.text] as const]) await writeFile(join(repo.kept, name), bytes, { mode: 0o600 });
    };
    await journal();
    const kernel = path("kernel/packages/kernel");
    const command = async (action: string, head: string, options: Command = {}): Promise<RunResult> => {
      const config: KeepConfig = {
        claude: path("no-claude"),
        env: { PATH: process.env["PATH"] ?? "", HOME: path("home"), TMPDIR: path("box") },
        calls: path("calls.jsonl"),
        runner: path("runner.pid"),
        closed: false,
        fault: null,
        remote: path("origin.git"),
        kept: repo.kept,
        kernel: options.kernel ?? kernel,
        answer: options.answer ?? "gone",
        json: options.json ?? false,
      };
      await writeFile(path("keep.json"), JSON.stringify(config));
      const cli = fileURLToPath(new URL("review-keep-cli.ts", import.meta.url));
      const env = { FX_REVIEW_RECORDS: repo.records, FX_GH_BIN: path("gh"), ...options.env };
      return run(process.execPath, [cli, path("keep.json"), action, ...about(head)], repo.root, env);
    };
    await fn({
      ...repo,
      main,
      reviewed,
      kernel,
      commit,
      joinMain,
      publish,
      journal,
      keep: (head, options) => command("keep", head, options),
      gate: (head, options) => command("gate", head, options),
      keptFiles: async () => {
        const names = (await readdir(repo.kept)).filter((name) => !/lock/.test(name)).sort();
        return Object.fromEntries(await Promise.all(names.map(async (name) => [name, await readFile(join(repo.kept, name), "latin1")] as const)));
      },
      calls: async () => {
        const text = await readFile(path("calls.jsonl"), "utf8").catch(() => "");
        return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as BoxCall);
      },
    });
  });
}

/** An environment and files of the user where a line that both sides add at one place is no conflict, in each way that git knows. */
export async function unionEverywhere(repo: KeepRepo): Promise<Env> {
  const home = repo.path("home");
  await writeFile(join(repo.root, ".git/info/attributes"), "* merge=union\n");
  await mkdir(join(home, ".config/git"), { recursive: true });
  await writeFile(join(home, ".config/git/attributes"), "* merge=union\n");
  await writeFile(join(home, ".gitconfig"), "[merge]\n\tdefault = union\n");
  return {
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "merge.default",
    GIT_CONFIG_VALUE_0: "union",
    GIT_CONFIG_PARAMETERS: "'merge.default'='union'",
  };
}

/** Folders of a kernel that is not the one of `main`, by what is wrong with each. */
export async function otherKernels(repo: KeepRepo): Promise<Readonly<Record<string, string>>> {
  const made = async (name: string, change: (clone: string) => Promise<void>): Promise<string> => {
    const clone = repo.path(name);
    await git(["clone", "-q", repo.path("kernel"), clone], repo.path(""));
    await change(clone);
    return join(clone, "packages/kernel");
  };
  const changed = (clone: string): Promise<void> => writeFile(join(clone, KERNEL_FILE), "export const half = (n: number): number => n;\n");
  return {
    "one line changed in a commit": await made("kernel-commit", async (clone) => {
      await changed(clone);
      await git(["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "commit", "-q", "-a", "-m", "another kernel"], clone);
    }),
    "one line changed and not committed": await made("kernel-changed", changed),
    "one new file": await made("kernel-new", (clone) => writeFile(join(clone, "packages/kernel/src/new.ts"), "export {};\n")),
    "outside a git checkout": await made("kernel-outside", (clone) => rm(join(clone, ".git"), { recursive: true })),
  };
}

