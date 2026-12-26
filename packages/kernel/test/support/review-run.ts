import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";
import type { Act, ClaudeConfig, SessionSeen } from "./review-claude.ts";
import type { Json } from "./review-file.ts";
import { about, GUIDE_FILE, journalLines, keptJson, prepareArgs, refusal, under, withPull, type PullRepo } from "./review-records.ts";
import type { ReplayAsked } from "./review-replay-port.ts";
import { LATER_MAIN, localPorts, type BoxCall, type Fault, type RunnerConfig } from "./review-run-cli.ts";
import { git, MAIN, PROJECT_FILES } from "./story-repo.ts";
import { repoRoot, run, type RunResult } from "./temp-workspace.ts";

/** REQ-070/S-2: `fx review run` on a pull request of four documents, with a box in a local folder and a stub of `claude`. */

export const NOTES_FILE = "docs/notes.md";
export const PLAN_FILE = "docs/plan.md";
export const EXTRA_FILE = "docs/extra.md";
export const FILES = [GUIDE_FILE, NOTES_FILE, PLAN_FILE, EXTRA_FILE];
/** The model of a review of documents, and the one of the other kind. */
export const MODEL = "claude-sonnet-5-6";
export const OTHER_MODEL = "claude-opus-5-5";
export const SETTINGS = { model: MODEL, effort: "high", minutes: 45, session_usd: 5, total_usd: 100 };

const GUARANTEE = "The documents agree on the half.";
export const GUARANTEES = [GUARANTEE, "No number is left out."];
export const triedAll = (guarantees: readonly string[]): Json => ({ guarantees: guarantees.map((guarantee) => ({ guarantee, tried: [{ input: "3", result: "the same in each" }] })) });

export const READ: Json = { read: "reviewed", result: "no_defect" };
export const REPORTED: Json = { read: "reviewed", result: "reported" };
/** A session that reads every file, finds nothing and finishes. */
export const SOUND: Act = { files: Object.fromEntries(FILES.map((path) => [path, READ])), review: triedAll(GUARANTEES), end: "finished" };

/** The high finding on the guide and the medium one on the notes, each as the first of its session. */
export function findings(): { readonly guide: Json; readonly notes: Json } {
  const [guide = {}, notes = {}] = refusal()["findings"] as Json[];
  return { guide, notes: { ...notes, id: "R1-1" } };
}

/** The end of one command. */
export interface Outcome extends RunResult {
  /** All that it printed. */
  readonly said: string;
  /** The object of `--json`. */
  readonly json: () => Json;
}

export interface RunRepo extends PullRepo {
  /** The head of the pull request, with its four documents. */
  readonly head: string;
  /** `fx review run` on `head`, the head of the pull request when it is not given; `fault` replaces the one of the repository. */
  readonly start: (options?: { readonly head?: string; readonly env?: Readonly<Record<string, string>>; readonly fault?: Fault | null }) => Promise<Outcome>;
  /** `fx review compare <args>` with the same box, the fault as in `start`. */
  readonly compare: (args: readonly string[], options?: { readonly env?: Readonly<Record<string, string>>; readonly fault?: Fault | null }) => Promise<Outcome>;
  /** The ports of `start`, for a function of the kernel that the test calls. */
  readonly ports: (fault?: Fault) => object;
  /** What each session saw, in order. */
  readonly sessions: () => Promise<SessionSeen[]>;
  /** The calls that the box got. */
  readonly calls: () => Promise<BoxCall[]>;
}

export interface RunOptions {
  readonly acts: readonly Act[];
  /** The settings of a review of documents; null leaves the section out of `origin/main`. */
  readonly settings?: Json | null;
  readonly closed?: boolean;
  readonly fault?: Fault;
}

/** The text of `.factory/project.yaml` with these settings of a review of documents, and `more` in the section `review`. */
export const projectFile = (settings: Json, more: Json = {}): string =>
  `${PROJECT_FILES[".factory/project.yaml"] ?? ""}review: ${JSON.stringify({ code: { ...SETTINGS, model: OTHER_MODEL }, documents: settings, ...more })}\n`;

/** Puts the kernel and the settings on `main`, as they are in the factory, without a dependency. */
async function kernelOnMain(repo: PullRepo, settings: Json | null): Promise<void> {
  const author = repo.path("author");
  for (const path of ["package.json", "packages/kernel/package.json", "packages/kernel/src"]) await cp(join(repoRoot, path), join(author, path), { recursive: true });
  await mkdir(join(author, ".factory"), { recursive: true });
  await writeFile(join(author, ".factory/project.yaml"), settings === null ? (PROJECT_FILES[".factory/project.yaml"] ?? "") : projectFile(settings));
  await git(["add", "-A"], author);
  await git(["commit", "-q", "-m", "the kernel"], author);
  await git(["push", "-q", "origin", "main"], author);
  await git(["fetch", "-q", "origin"], repo.root);
  // As GitHub does, the remote gives a commit that is asked by its id.
  await git(["config", "uploadpack.allowAnySHA1InWant", "true"], repo.path("origin.git"));
}

const jsonLines = async (path: string): Promise<Json[]> => {
  const text = await readFile(path, "utf8").catch(() => "");
  return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Json);
};

export async function withRun({ acts, settings = SETTINGS, closed = false, fault }: RunOptions, fn: (repo: RunRepo) => Promise<void>): Promise<void> {
  await withPull(async (repo) => {
    const { root, path } = repo;
    await kernelOnMain(repo, settings);
    const head = await repo.push("change", { [PLAN_FILE]: "# Plan\nHalve the odd numbers later.\n", [EXTRA_FILE]: "# Extra\nA half is a number too.\n" });
    for (const folder of ["box", "home"]) await mkdir(path(folder));

    // The commands of the box see their own home and temporary folder; a command by hand sees those of this machine.
    const own = Object.fromEntries(Object.entries(process.env).flatMap(([name, value]) => (value === undefined || /^(VITEST|NODE_OPTIONS$|TEST$|FX_AGENT_RUN$)/.test(name) ? [] : [[name, value]])));
    const inBox = { PATH: own["PATH"] ?? "", HOME: path("home"), TMPDIR: path("box") };
    const usual = { FX_REVIEW_RECORDS: repo.records, FX_GH_BIN: path("gh") };
    const claude: ClaudeConfig = {
      acts,
      seen: path("seen"),
      journal: join(repo.kept, "journal.jsonl"),
      pull: path("pull.json"),
      moved: await git(["rev-parse", "origin/main"], root),
      main: MAIN,
      env: { ...own, ...usual, FX_ACTOR: "user" },
      root,
      prepare: await prepareArgs(repo, head, "by-hand"),
      runner: path("runner.pid"),
    };
    await writeFile(path("claude.json"), JSON.stringify(claude));
    const program = fileURLToPath(new URL("review-claude.ts", import.meta.url));
    await writeFile(path("claude"), `#!/bin/sh\nexec "${process.execPath}" "${program}" "${path("claude.json")}" "$@"\n`, { mode: 0o755 });
    // The variables that no session may get.
    const secret = { GH_TOKEN: "planted", FX_REVIEW_RECORDS: repo.records };
    const runner: RunnerConfig = { claude: path("claude"), env: { ...inBox, ...secret }, calls: path("calls.jsonl"), runner: path("runner.pid"), closed, fault: fault ?? null, remote: path("origin.git"), kept: repo.kept };
    await writeFile(path("runner.json"), JSON.stringify(runner));

    const cli = fileURLToPath(new URL("review-run-cli.ts", import.meta.url));
    const command = async (args: readonly string[], options: { readonly env?: Readonly<Record<string, string>>; readonly fault?: Fault | null }): Promise<Outcome> => {
      if (options.fault !== undefined) await writeFile(path("runner.json"), JSON.stringify({ ...runner, fault: options.fault }));
      const result = await run(process.execPath, [cli, path("runner.json"), ...args], root, { ...usual, ...options.env });
      return { ...result, said: result.stdout + result.stderr, json: () => JSON.parse(result.stdout) as Json };
    };
    await fn({
      ...repo,
      head,
      start: (options = {}) => command(["run", ...about(options.head ?? head)], options),
      compare: (args, options = {}) => command(["compare", ...args], options),
      ports: (given) => localPorts({ ...runner, fault: given ?? null }),
      sessions: async () => {
        const names = (await readdir(path("seen")).catch(() => [])).sort((a, b) => Number.parseInt(a) - Number.parseInt(b));
        const seen: SessionSeen[] = [];
        for (const name of names) seen.push(JSON.parse(await readFile(join(path("seen"), name), "utf8")) as SessionSeen);
        return seen;
      },
      calls: async () => (await jsonLines(path("calls.jsonl"))) as unknown as BoxCall[],
    });
  });
}

/** The lines of the journal in short: the kind with the round and the attempt, and the state of an end. */
export async function journalInShort(repo: PullRepo): Promise<string[]> {
  return (await journalLines(repo)).map((line) => [line["kind"], line["round"], line["attempt"], line["state"]].filter((part) => part !== undefined).map(String).join(" "));
}

/** The record that the last line of the journal names. */
export async function lastRecord(repo: PullRepo): Promise<Json> {
  const line = (await journalLines(repo)).at(-1);
  expect(line?.["kind"]).toBe("record");
  return keptJson(repo, line?.["record"]);
}

/** Expects exit code 2 with `code`, and no record. */
export async function expectNoVerdict(repo: PullRepo, outcome: Outcome, code?: string): Promise<void> {
  expect(outcome.code, outcome.said).toBe(2);
  if (code !== undefined) expect(outcome.said).toMatch(new RegExp(`\\b${code}\\b`));
  expect(outcome.said).not.toMatch(/VERDICT|"verdict"/);
  expect((await journalLines(repo)).filter((line) => line["kind"] === "record")).toEqual([]);
}

/** Expects that the folder of the review was made in the box, and that nothing of it is left. */
export async function expectNoFolder(repo: RunRepo): Promise<void> {
  const calls = await repo.calls();
  expect(calls.length).toBeGreaterThan(0);
  const folders = [...calls.flatMap((call) => ("folder" in call ? [call.folder] : [])), ...(await repo.sessions()).map(({ folder }) => folder)];
  expect(folders.filter((folder) => existsSync(folder))).toEqual([]);
  expect(await under(repo.path("box"))).toEqual([]);
  expect((await under(repo.path(""))).filter((name) => /(^|\/)input\/bin(\/|$)/.test(name))).toEqual([]);
}

/** Every run of a proof that the box was asked, in order. */
export async function proofsAsked(repo: RunRepo): Promise<ReplayAsked[]> {
  return (await repo.calls()).flatMap((call) => ("folder" in call ? (call.replays ?? []) : []));
}

/** A `git` that fails for each call that names the branch `review-set`. */
export async function gitWithoutSet(repo: PullRepo, real: string): Promise<Readonly<Record<string, string>>> {
  await mkdir(repo.path("shim"));
  const script = ["#!/bin/sh", 'case "$*" in *review-set*) echo "fatal: the remote end hung up unexpectedly" >&2; exit 128;; esac', `exec "${real}" "$@"`, ""];
  await writeFile(repo.path("shim/git"), script.join("\n"), { mode: 0o755 });
  return { PATH: `${repo.path("shim")}${delimiter}${process.env["PATH"] ?? ""}` };
}

/** Merges the first commit of the change in `main` of the author, and gives it to the remote as `LATER_MAIN`. */
export async function mergeLater(repo: PullRepo): Promise<void> {
  const author = repo.path("author");
  const tree = await git(["merge-tree", "--write-tree", "main", "change~1"], author);
  const merge = await git(["commit-tree", tree, "-p", "main", "-p", "change~1", "-m", "merge"], author);
  await git(["push", "-q", "origin", `${merge}:${LATER_MAIN}`], author);
}

/** The check that fails, the last of the 31 checks of the head. */
export const FAILED_CHECK = "check-31: completed failure";

/** Makes the stub of `gh` answer for the checks of the head, 30 a page when no other size is asked, as GitHub does. */
export async function manyChecks(repo: PullRepo): Promise<void> {
  const checks = [...Array.from({ length: 30 }, (_, index) => `check-${String(index + 1)}: completed success`), FAILED_CHECK];
  await writeFile(repo.path("checks.json"), JSON.stringify(checks));
  const start = "const args = process.argv.slice(2);";
  const api = [
    start,
    'if (args[0] === "api" && args.join(" ").includes("check-runs")) {',
    '  const asked = (name, usual) => Number(new RegExp("\\\\b" + name + "=(\\\\d+)").exec(args.join(" "))?.[1] ?? usual);',
    '  const [size, page] = [Math.min(asked("per_page", 30), 100), asked("page", 1)];',
    '  const checks = JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "checks.json"), "utf8"));',
    '  console.log((args.includes("--paginate") ? checks : checks.slice((page - 1) * size, page * size)).join("\\n"));',
    "  process.exit(0);",
    "}",
  ].join("\n");
  const stub = await readFile(repo.path("gh"), "utf8");
  await writeFile(repo.path("gh"), stub.replace(start, () => api));
}

/** The text of a sheet of the fixed set. */
export const SHEET = '{ "format": 1, "id": "halves", "planted": true }\n';

/** Pushes a branch `review-set` that holds `SHEET` and shares no commit with `main`. Returns the id of the sheet. */
export async function pushSet(repo: PullRepo): Promise<string> {
  const author = repo.path("author");
  await writeFile(repo.path("given/sheet.json"), SHEET);
  const blob = await git(["hash-object", "-w", repo.path("given/sheet.json")], author);
  const tree = async (line: string): Promise<string> => {
    const made = await run("git", ["mktree"], author, {}, `${line}\n`);
    if (made.code !== 0) throw new Error(`git mktree failed: ${made.stderr}`);
    return made.stdout.trim();
  };
  const cases = await tree(`100644 blob ${blob}\thalves.json`);
  const commit = await git(["commit-tree", await tree(`040000 tree ${cases}\tcases`), "-m", "the set"], author);
  await git(["push", "-q", "origin", `${commit}:refs/heads/review-set`], author);
  return blob;
}

/** Removes an object of the branch `review-set` from the remote: it still names the branch, and a fetch of it fails. */
export const loseObject = (repo: PullRepo, id: string): Promise<void> => rm(repo.path(`origin.git/objects/${id.slice(0, 2)}/${id.slice(2)}`));
