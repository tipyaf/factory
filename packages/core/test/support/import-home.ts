/** A temporary home with a data folder, git checkouts that hold state files, and the core command run in it. */
import { type ChildProcessByStdio, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { secretFingerprint } from "@factory/kernel/src/check/secrets.ts";
import type { Problem } from "@factory/kernel/src/spec/read.ts";

export interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ImportDocument {
  readonly added: number | null;
  readonly removed: number | null;
  readonly records: number | null;
  readonly epoch: string | null;
  readonly problems: readonly Problem[];
}

export interface StatusDocument {
  readonly state: string;
  readonly epoch: string | null;
  readonly lastImport: { readonly at: string; readonly result: string; readonly code: string | null; readonly message: string | null } | null;
  readonly checkouts: readonly { readonly path: string; readonly project: string | null; readonly importedCommit: string | null; readonly currentCommit: string | null }[];
  readonly problems: readonly Problem[];
}

export interface ExportDocument {
  readonly files: number | null;
  readonly lines: number | null;
  readonly problems: readonly Problem[];
}

export interface CompareDocument {
  readonly equal: boolean;
  readonly lines: number | null;
  readonly problems: readonly Problem[];
}

/** Two checkouts of two projects, `alpha` and `beta`, already imported. */
export interface ImportedPair {
  readonly home: string;
  readonly one: string;
  readonly two: string;
}

type Row = Readonly<Record<string, unknown>>;

const MAIN = join(import.meta.dirname, "..", "..", "src", "cli", "main.ts");
export const ALLOW_FILE = ".factory/security/secret-scan-allow.yaml";
/** A word of every record, which no output may hold. */
export const MARKER = "zebra-quartz";

/** A fresh home by its real path: the temporary folder of macOS is reached through a symbolic link. */
export function makeHome(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "core-import-")));
}

export function dataFolder(home: string): string {
  return join(home, ".local", "share", "factory");
}

/** Runs the command entry with this home. */
export async function core(home: string, args: readonly string[], env: Readonly<Record<string, string>> = {}): Promise<Run> {
  return await finished(spawn(process.execPath, [MAIN, ...args], { env: { ...process.env, ...env, HOME: home }, stdio: ["ignore", "pipe", "pipe"] }));
}

/** Runs the command entry as on a disk that fills up: a write that takes a file past `blocks` of 1024 bytes fails. */
export async function coreOnFullDisk(home: string, args: readonly string[], blocks: number): Promise<Run> {
  // The command line holds only names made here: the paths and arguments go through the environment, so the shell reads none of them.
  const passed = Object.fromEntries([process.execPath, MAIN, ...args].map((value, index) => [`PASSED_${String(index)}`, value]));
  const words = Array.from({ length: args.length + 2 }, (_, index) => `"$PASSED_${String(index)}"`);
  const script = `ulimit -f ${String(blocks)} && exec ${words.join(" ")}`;
  return await finished(spawn("bash", ["-c", script], { env: { ...process.env, ...passed, HOME: home }, stdio: ["ignore", "pipe", "pipe"] }));
}

async function finished(child: ChildProcessByStdio<null, Readable, Readable>): Promise<Run> {
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
  await once(child, "close");
  return { status: child.exitCode, stdout: Buffer.concat(stdout).toString(), stderr: Buffer.concat(stderr).toString() };
}

function parsed(run: Run): unknown {
  try {
    return JSON.parse(run.stdout);
  } catch {
    throw new Error(`stdout is not one JSON document: ${run.stdout}\n${run.stderr}`);
  }
}

export function documentOf(run: Run): ImportDocument {
  return parsed(run) as ImportDocument;
}

export function statusOf(run: Run): StatusDocument {
  return parsed(run) as StatusDocument;
}

export function exportOf(run: Run): ExportDocument {
  return parsed(run) as ExportDocument;
}

export function compareOf(run: Run): CompareDocument {
  return parsed(run) as CompareDocument;
}

/** Runs git without the settings of the user nor the `GIT_` variables of the caller. */
export function git(checkout: string, ...args: readonly string[]): string {
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  const names = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
  const env = { ...own, ...names, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  return execFileSync("git", args, { cwd: checkout, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function write(checkout: string, path: string, text: string): void {
  mkdirSync(dirname(join(checkout, path)), { recursive: true });
  writeFileSync(join(checkout, path), text);
}

export function statePath(kind: string): string {
  return `.factory/state/${kind}.jsonl`;
}

export function writeState(checkout: string, kind: string, lines: readonly string[]): void {
  write(checkout, statePath(kind), lines.map((line) => `${line}\n`).join(""));
}

export function writeProject(checkout: string, id: string, mainBranch = "main"): void {
  write(checkout, ".factory/project.yaml", `project:\n  id: ${id}\n  repositories:\n    - { url: https://example.invalid/repo, main_branch: ${mainBranch} }\n`);
}

/** One record as a line; `note` makes it unlike the others. */
export function record(note: string): string {
  return JSON.stringify({ at: "2026-12-23T10:00:00.000Z", level: "L1", target: "REQ-010/S-1", step: "red", note: `${MARKER} ${note}` });
}

/** An allow file with one entry, for this secret; its reason must have 10 characters. */
export function allowFile(secret: string, reason = "a made-up value of a test"): string {
  return `format: 1\nallow:\n  - fingerprint: "${secretFingerprint(secret)}"\n    reason: ${reason}\n    expires: 2999-01-01\n`;
}

/** Commits the working folder and returns the commit. */
export function commit(checkout: string): string {
  git(checkout, "add", "--all");
  git(checkout, "commit", "--quiet", "--no-verify", "--message", "state");
  return git(checkout, "rev-parse", "HEAD");
}

/** Commits the working folder and moves `origin/main` to it, as a push and a fetch would. */
export function commitToMain(checkout: string): string {
  const made = commit(checkout);
  git(checkout, "update-ref", "refs/remotes/origin/main", made);
  return made;
}

/** An empty repository on the branch `main`, with the project file of `project`. */
export function makeCheckout(home: string, name: string, project: string): string {
  const checkout = join(home, "work", name);
  mkdirSync(checkout, { recursive: true });
  git(checkout, "init", "--quiet", "--initial-branch=main");
  writeProject(checkout, project);
  return checkout;
}

export function writeList(folder: string, checkouts: readonly string[]): void {
  writeFileSync(join(folder, "checkouts.yaml"), `format: 1\ncheckouts:\n${checkouts.map((path) => `  - path: ${path}\n`).join("")}`, { mode: 0o600 });
}

/** Works on a database with a connection of the test. */
export function withDatabase<T>(file: string, work: (database: DatabaseSync) => T): T {
  const database = new DatabaseSync(file);
  try {
    return work(database);
  } finally {
    database.close();
  }
}

export function rowsOf(home: string, sql: string): Row[] {
  return withDatabase(join(dataFolder(home), "factory.db"), (database) => database.prepare(sql).all().map((row) => ({ ...row })));
}

/** The rows a refused import must keep. `imports` is not one: a refusal may be written there (S-4). */
export function copyOf(home: string): Readonly<Record<string, Row[]>> {
  const tables = ["projects", "checkouts", "sources", "sightings", "records", "copy"];
  return Object.fromEntries(tables.map((table) => [table, rowsOf(home, `SELECT * FROM ${table} ORDER BY rowid`)]));
}

/** What the copy holds from one checkout: its row, its sources, and its records with their sightings, without the ids of the first two. */
export function heldOf(home: string, checkout: string): Readonly<Record<string, Row[]>> {
  const from = "FROM checkouts JOIN projects ON projects.id = checkouts.project_id";
  const sources = "JOIN sources ON sources.checkout_id = checkouts.id";
  const queries = {
    checkouts: `SELECT projects.key, path, main_branch, main_commit ${from} WHERE path = ?`,
    sources: `SELECT origin, kind, size, sha256 ${from} ${sources} WHERE path = ? ORDER BY origin, kind`,
    records: `SELECT origin, line_number, records.* ${from} ${sources} JOIN sightings ON sightings.source_id = sources.id
      JOIN records ON records.id = sightings.record_id WHERE path = ? ORDER BY origin, records.kind, line_number`,
  };
  return withDatabase(join(dataFolder(home), "factory.db"), (database) =>
    Object.fromEntries(Object.entries(queries).map(([name, sql]) => [name, database.prepare(sql).all(checkout).map((row) => ({ ...row }))])),
  );
}

/** Every path below a folder with what it holds. */
export function treeOf(root: string): Readonly<Record<string, string>> {
  const held = (path: string): string => {
    const entry = lstatSync(path);
    if (entry.isSymbolicLink()) return `link ${readlinkSync(path)}`;
    return entry.isFile() ? createHash("sha256").update(readFileSync(path)).digest("hex") : "folder";
  };
  const paths = readdirSync(root, { recursive: true, encoding: "utf8" }).sort();
  return Object.fromEntries(paths.map((path) => [path, held(join(root, path))]));
}

export function importsOf(home: string): Row[] {
  return rowsOf(home, "SELECT * FROM imports ORDER BY id");
}

/** Fills a fresh home with two sound checkouts, whose records are all at main, and imports them once. */
export async function importPair(home: string): Promise<ImportedPair> {
  const [one, two] = [makeCheckout(home, "one", "alpha"), makeCheckout(home, "two", "beta")];
  for (const checkout of [one, two]) {
    writeState(checkout, "steps", [record("a"), record("b")]);
    commitToMain(checkout);
  }
  for (const command of ["migrate", "import"]) {
    if (command === "import") writeList(dataFolder(home), [one, two]);
    const run = await core(home, [command]);
    if (run.status !== 0) throw new Error(`core ${command} failed: ${run.stdout}${run.stderr}`);
  }
  return { home, one, two };
}
