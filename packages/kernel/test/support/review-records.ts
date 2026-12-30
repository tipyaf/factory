import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { commitOnBranch } from "./integration-commit.ts";
import { schemaText, SCHEMA_PATH, sessionLog, type Json } from "./review-file.ts";
import { fx, git } from "./story-repo.ts";
import type { RunResult } from "./temp-workspace.ts";

/** REQ-068/S-2: a pull request of two documents on a remote, a stub of `gh` and a folder for the records. */

export const PR = 7;
export const GUIDE_FILE = "docs/guide.md";
const NOTES_FILE = "docs/notes.md";
export const REASON = "The next request rewrites this document.";
export const TITLE = "Halve every number";
const GUIDE_LINE = "Halve every number, whole or not.";
const NOTES_LINE = "Halve an even number and no other.";
const GUIDE_FIX = "Halve every number that is even.";
const NOTES_FIX = "Halve an even number, or an odd one.";

/** A code file of the base, that no change of these tests touches by itself. */
export const CODE_FILE = "src/whole.ts";
export const CODE_TEXT = "export const whole = 1;\n";

const BASE_FILES: Readonly<Record<string, string>> = {
  ".factory/check-scope.yaml": "format: 1\ndocuments:\n  - path: docs/\nchecks:\n  - ids: [lint]\n    starts: code\n",
  "packages/kernel/playbooks/pull-request-review/review.md": "Review {{PR}}, round {{ROUND}}, {{HEAD}} on {{BASE}}, kind {{KIND}}, {{FILES}} files.\n",
  [SCHEMA_PATH]: schemaText(),
  [GUIDE_FILE]: "# Guide\nHalve a number.\n",
  [NOTES_FILE]: "# Notes\nHalve it one day.\n",
  [CODE_FILE]: CODE_TEXT,
};

export type Env = Readonly<Record<string, string>>;

export interface PullRepo {
  /** The clone where `fx` runs. It holds the commits that it fetched, and no others. */
  readonly root: string;
  /** The folder of the records, and the one of the pull request in it. */
  readonly records: string;
  readonly kept: string;
  readonly path: (name: string) => string;
  /** The head of round 1. */
  readonly head: string;
  /** Alters what `gh` says of the pull request. */
  readonly pull: (changes: Json) => Promise<void>;
  /** Commits on a branch of the remote; a commit of `change` is the new head of the pull request. */
  readonly push: (branch: "main" | "change", files: Readonly<Record<string, string>>) => Promise<string>;
  /** `fx review <args>` with the folder of the records, the stub of `gh` and the actor `user`. */
  readonly review: (args: readonly string[], env?: Env) => Promise<RunResult>;
  /** The same with `--json`: the object that it prints, when its exit code is 0. */
  readonly answered: (args: readonly string[]) => Promise<Json>;
}

const sha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** A `gh` that knows `pr view` only, and prints what `pull.json` holds. */
async function stubGh(bin: string, state: string): Promise<void> {
  const script = [
    `#!${process.execPath}`,
    'const args = process.argv.slice(2);',
    'if (args[0] !== "pr" || args[1] !== "view" || !args.includes("--json")) { console.error("unknown: gh " + args.join(" ")); process.exit(1); }',
    `process.stdout.write(require("node:fs").readFileSync(${JSON.stringify(state)}, "utf8"));`,
    "",
  ].join("\n");
  await writeFile(bin, script, { mode: 0o755 });
}

export async function withPull(fn: (repo: PullRepo) => Promise<void>): Promise<void> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "fx-records-")));
  const path = (name: string): string => join(parent, name);
  const [author, root, remote, records] = [path("author"), path("demo"), path("origin.git"), path("records")];
  try {
    for (const [file, text] of Object.entries(BASE_FILES)) {
      await mkdir(dirname(join(author, file)), { recursive: true });
      await writeFile(join(author, file), text);
    }
    await git(["init", "-q", "-b", "main"], author);
    for (const [name, value] of [["user.name", "Ada"], ["user.email", "ada@example.com"]] as const) await git(["config", name, value], author);
    await git(["add", "-A"], author);
    await git(["commit", "-q", "-m", "base"], author);
    await git(["init", "-q", "--bare", "-b", "main", remote], parent);
    await git(["remote", "add", "origin", remote], author);
    await git(["push", "-q", "origin", "main"], author);
    await git(["clone", "-q", remote, root], parent);
    await git(["branch", "change"], author);
    await mkdir(records, { mode: 0o700 });
    for (const folder of ["given", "prepared", "session", "logs"]) await mkdir(path(folder));
    await writeFile(path("given/facts.json"), JSON.stringify({ format: 1, facts: [{ name: "checks", command: "gh pr checks", at: "2026-12-24T10:00:00Z", value: "all green" }] }));
    await stubGh(path("gh"), path("pull.json"));

    let view: Json = {
      number: PR,
      title: TITLE,
      body: "The author promises that nothing can break.",
      baseRefName: "main",
      headRefName: "change",
      state: "OPEN",
      isDraft: false,
      isCrossRepository: false,
      headRepositoryOwner: { login: "ada" },
      headRepository: { name: "demo" },
      url: `https://github.com/ada/demo/pull/${String(PR)}`,
    };
    const pull = async (changes: Json): Promise<void> => {
      view = { ...view, ...changes };
      await writeFile(path("pull.json"), `${JSON.stringify(view)}\n`);
    };
    const push: PullRepo["push"] = async (branch, files) => {
      const commit = await commitOnBranch(author, files, branch, `a commit of ${branch}`);
      await git(["push", "-q", "origin", branch, ...(branch === "change" ? [`change:refs/pull/${String(PR)}/head`] : [])], author);
      if (branch === "change") await pull({ headRefOid: commit });
      return commit;
    };
    const head = await push("change", { [GUIDE_FILE]: `# Guide\n${GUIDE_LINE}\n`, [NOTES_FILE]: `# Notes\n${NOTES_LINE}\n` });
    const usual = { FX_REVIEW_RECORDS: records, FX_GH_BIN: path("gh") };
    const review: PullRepo["review"] = (args, env = {}) => fx(["review", ...args], root, { ...usual, ...env });
    const answered: PullRepo["answered"] = async (args) => {
      const result = await fx(["--json", "review", ...args], root, usual);
      if (result.code !== 0) throw new Error(`review ${args.join(" ")} exits with ${String(result.code)}: ${said(result)}`);
      return JSON.parse(result.stdout) as Json;
    };
    await fn({ root, records, kept: join(records, `pr-${String(PR)}`), path, head, pull, push, review, answered });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

/** Corrects both documents; returns the new head. */
export const correct = (repo: PullRepo): Promise<string> => repo.push("change", { [GUIDE_FILE]: `# Guide\n${GUIDE_FIX}\n`, [NOTES_FILE]: `# Notes\n${NOTES_FIX}\n` });

export const about = (head: string): string[] => ["--pr", String(PR), "--head", head];
export const outOf = (repo: PullRepo, name: string): string => repo.path(`prepared/${name}/input`);

/** The arguments of `prepare` for a new folder `name`. */
export async function prepareArgs(repo: PullRepo, head: string, name: string): Promise<string[]> {
  await mkdir(repo.path(`prepared/${name}`), { recursive: true });
  return ["prepare", ...about(head), "--facts", repo.path("given/facts.json"), "--out", outOf(repo, name)];
}

const reviewOf = (result: string, changes: Json): Json => ({
  format: 1,
  summary: "Two documents speak of the half.",
  guarantees: [{ guarantee: "The documents agree.", tried: [{ input: "the word half", result: "the same in each" }] }],
  files: [GUIDE_FILE, NOTES_FILE].map((path) => ({ path, read: "reviewed", result })),
  findings: [],
  test_proofs: [],
  claims: [],
  not_verified: [],
  ...changes,
});

const finding = (id: string, severity: string, file: string, quote: string): Json => ({
  id,
  severity,
  class: "false-statement",
  title: `The text of ${file} is not true`,
  where: [{ file, line: 2, quote }],
  problem: "The source does something else.",
  proof: { read: "The source halves the even numbers only." },
  expected: "The text says what the source does.",
  closed_when: "Both say the same.",
  status: "confirmed",
});

/** Round 1: the high `R1-1` on the guide and the medium `R1-2` on the notes, each proved by reading. */
export const refusal = (): Json => reviewOf("reported", { findings: [finding("R1-1", "high", GUIDE_FILE, GUIDE_LINE), finding("R1-2", "medium", NOTES_FILE, NOTES_LINE)] });
/** Round 1 without a finding. */
export const nothingFound = (): Json => reviewOf("no_defect", {});
/** Round 2: both findings are closed by the corrected lines. */
export const closing = (): Json => {
  const closed = (id: string, file: string, quote: string): Json => ({ id, result: "closed", evidence: "The line says it.", where: { file, line: 2, quote } });
  return reviewOf("no_defect", { rechecks: [closed("R1-1", GUIDE_FILE, GUIDE_FIX), closed("R1-2", NOTES_FILE, NOTES_FIX)], missed_low: [] });
};

/** The arguments of `check` for `review`, with a finished log that displayed the whole diff of the folder `name`. */
export async function checkArgs(repo: PullRepo, head: string, name: string, review: Json): Promise<string[]> {
  const [file, log] = [repo.path("session/review.json"), repo.path("logs/session.jsonl")];
  await writeFile(file, JSON.stringify(review));
  await writeFile(log, sessionLog([{ command: "cat ../input/change.diff", output: await readFile(join(outOf(repo, name), "change.diff"), "utf8") }]));
  return ["check", ...about(head), "--review", file, "--log", log];
}

/** Every line of the journal; none when there is no journal. */
export async function journalLines(repo: PullRepo): Promise<Json[]> {
  const text = await readFile(join(repo.kept, "journal.jsonl"), "utf8").catch(() => "");
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Json);
}

export async function keptJson(repo: PullRepo, file: unknown): Promise<Json> {
  return JSON.parse(await readFile(join(repo.kept, String((file as Json)["name"])), "utf8")) as Json;
}

/** Why the chain of the journal is not sound: a `seq`, a `previous` or the sha256 of a kept file. */
export async function chainFaults(repo: PullRepo): Promise<string[]> {
  const text = await readFile(join(repo.kept, "journal.jsonl"), "utf8");
  const faults: string[] = text.endsWith("\n") ? [] : ["the last line has no end"];
  let previous: string | null = null;
  for (const [index, line] of text.trimEnd().split("\n").entries()) {
    const place = `line ${String(index + 1)}`;
    const entry = JSON.parse(line) as Json;
    if (entry["seq"] !== index + 1) faults.push(`${place}: seq`);
    if (entry["previous"] !== previous) faults.push(`${place}: previous`);
    previous = sha256(line);
    const files = Object.values(entry).flat().filter((value): value is Json => typeof value === "object" && value !== null && "sha256" in value);
    for (const file of files) {
      const bytes = await readFile(join(repo.kept, String(file["name"])));
      if (sha256(bytes) !== file["sha256"]) faults.push(`${place}: ${String(file["name"])}`);
    }
  }
  return faults;
}

/** The fingerprint of each open finding, by id, as `status` prints it. */
export async function printsOf(repo: PullRepo): Promise<ReadonlyMap<string, string>> {
  const { stdout } = await repo.review(["status", "--pr", String(PR)]);
  const prints = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    const [id] = /\bR\d+-\d+\b/.exec(line) ?? [];
    const [print] = /\b[0-9a-f]{64}\b/.exec(line) ?? [];
    if (id !== undefined && print !== undefined) prints.set(id, print);
  }
  return prints;
}

/** Every file and folder under `folder`, sorted. */
export const under = async (folder: string): Promise<string[]> => (await readdir(folder, { recursive: true })).sort();

export const said = ({ stdout, stderr }: RunResult): string => stdout + stderr;
