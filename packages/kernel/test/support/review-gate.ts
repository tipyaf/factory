import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pushCases, setFiles } from "./review-compare.ts";
import { cleanReview, reviewEnvelope, reviewRecord, schemaText, type Json } from "./review-file.ts";
import { chained, HIGH, JournalBuilder, linesOf, MEDIUM, sha256 } from "./review-journal.ts";
import { DUE, goJournal, printOf, SOURCE_FILE, textSha, withKeep, type KeepRepo, type Made } from "./review-keep.ts";
import { GUIDE_FILE, PR, type Env } from "./review-records.ts";
import { projectFile, SETTINGS } from "./review-run.ts";
import { git } from "./story-repo.ts";

/** REQ-069/S-2: a clone whose `origin/main` has a threshold, and the records of a measure and of a pull request. */

export const PROJECT = ".factory/project.yaml";
/** Invented numbers: the threshold of the factory is the decision of a person. */
export const GATE = { decision: "an invented threshold", min_found: 0.6, max_false: 1 };
/** The same model and effort for both kinds, with `more` in the section `review`. */
export const settingsText = (more: Json = {}): string => projectFile(SETTINGS, { code: SETTINGS, ...more });

const COMMIT = "c4".repeat(20);
const defect = (id: string, severity: string, file: string): Json => ({
  ...{ id, first_seen: "first_review", class: "wrong-logic", severity, text: `The defect ${id}.`, corrected_by: COMMIT },
  where: [{ file, from: 1, to: 2 }],
});
const realCase = (id: string, defects: readonly Json[]): Json => ({
  ...{ format: 1, id, planted: false, pr: PR, main: "b2".repeat(20), head: "a1".repeat(20), title: id, description: "An invented case." },
  defects,
});
const [CODE_CASE, TEXT_CASE] = ["code-case", "text-case"];
/** Two of the three defects are found, those of the code: under the threshold for documents alone, above it for all. */
const CASES = [
  realCase(CODE_CASE, [defect("d-1", "high", SOURCE_FILE), defect("d-2", "medium", SOURCE_FILE)]),
  realCase(TEXT_CASE, [defect("d-1", "medium", GUIDE_FILE)]),
];
const FOUND = [{ item: HIGH, defect: "d-1" }, { item: MEDIUM, defect: "d-2" }];

const trial = (name: string, kind: string, findings: readonly Json[]): Json => {
  const open = findings.map((finding) => ({ finding, since: 1, result: "new" }));
  const record = reviewRecord({ envelope: reviewEnvelope({ review_kind: kind }), review: { ...cleanReview(), findings }, open, made_by: "run", model: SETTINGS.model });
  return { format: 1, run: 1, version: 0, case: name, try: 1, outcome: { record, stopped: null, stopped_by: null, sessions: [], cost_usd: 0.5, problems: [] } };
};

export interface GateRepo extends KeepRepo {
  /** The tip of `main`, which has the threshold. */
  readonly tip: string;
  /** What the records of the measured review have. */
  readonly measured: Made;
  /** The folder of the comparison `id`. */
  readonly folder: (id: string) => string;
  /** Writes a finished comparison, whose defects of code are found or not. */
  readonly compared: (id: string, found: boolean, changes?: Json) => Promise<void>;
  /** Puts back the records and `origin/main` as `withGate` made them. */
  readonly reset: () => Promise<void>;
}

/** The comparison of `withGate`, which reaches the threshold, and the id of a newer one. */
export const FIRST = "20261226T100000Z-0a0a0a0a";
export const SECOND = "20261227T100000Z-0b0b0b0b";

/** Gives the clone the tip of `main`, the head of the pull request and the set, and leaves no trace of the fetch. */
export async function fetched(repo: KeepRepo): Promise<void> {
  await git(["fetch", "-q", "origin", "+refs/heads/main:refs/remotes/origin/main", `refs/pull/${String(PR)}/head`], repo.root);
  await rm(join(repo.root, ".git/FETCH_HEAD"), { force: true });
}

/** `origin/main` has the threshold; one finished comparison reaches it, and the reviewed head has a GO of the measured review. */
export async function withGate(fn: (repo: GateRepo) => Promise<void>): Promise<void> {
  await withKeep(async (repo) => {
    const { path, records, reviewed } = repo;
    const tip = await repo.commit(repo.main, { [PROJECT]: settingsText({ gate: GATE }) });
    await repo.publish(reviewed, tip);
    const set = await pushCases(repo, setFiles(CASES));
    await git(["fetch", "-q", "origin", "+refs/heads/review-set:refs/remotes/origin/review-set"], repo.root);
    await fetched(repo);

    const { model, effort } = SETTINGS;
    const version = { text_sha256: await textSha(repo), schema_sha256: sha256(schemaText()), model, effort, mode: "one" };
    const measured: Made = { envelope: { ...version, merge_base: repo.main }, made: { made_by: "run", model } };
    // `gatePrint` sorts the keys.
    const print = sha256(JSON.stringify({ decision: GATE.decision, max_false: GATE.max_false, min_found: GATE.min_found }));
    const folder = (id: string): string => join(records, "comparisons", id);
    const compared: GateRepo["compared"] = async (id, found, changes = {}) => {
      const names = CASES.map((item) => String(item["id"]));
      const day = `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}`;
      const comparison = {
        ...{ format: 1, id, started_at: `${day}T10:00:00.000Z`, main: tip, gate_sha256: print, set_commit: set },
        ...{ set_cases: names, cases: names, runs: 1, versions: [{ text: tip, ...version }], ...changes },
      };
      const given = found ? FOUND : [];
      const labels = given.map(({ item, defect: name }) => ({ case: CODE_CASE, print: printOf(item), label: { defect: name }, reason: "It was read beside the sheet." }));
      const files: Readonly<Record<string, Json>> = {
        "comparison.json": comparison,
        "labels.json": { format: 1, by: "Ada", at: `${day}T12:00:00.000Z`, labels },
        [`runs/1-0-${CODE_CASE}-1.json`]: trial(CODE_CASE, "code", given.map(({ item }) => item)),
        [`runs/1-0-${TEXT_CASE}-1.json`]: trial(TEXT_CASE, "documents", []),
      };
      await mkdir(join(folder(id), "runs"), { recursive: true, mode: 0o700 });
      for (const [name, value] of Object.entries(files)) await writeFile(join(folder(id), name), JSON.stringify(value), { mode: 0o600 });
    };
    await compared(FIRST, true);
    const [first] = linesOf(await readFile(join(repo.kept, "journal.jsonl"), "utf8"));
    await repo.journal(goJournal(String(first?.["head"]), reviewed, { each: measured }));
    await cp(records, path("sound"), { recursive: true });

    const reset = async (): Promise<void> => {
      // The folder itself stays: its rights are checked.
      for (const name of await readdir(records)) await rm(join(records, name), { recursive: true });
      for (const name of await readdir(path("sound"))) await cp(join(path("sound"), name), join(records, name), { recursive: true });
      await git(["update-ref", "refs/remotes/origin/main", tip], repo.root);
    };
    await fn({ ...repo, tip, measured, folder, compared, reset });
  });
}

/** One round of a change of documents that finds nothing. */
export const documentsJournal = (head: string, { envelope, made = {} }: Made): JournalBuilder =>
  new JournalBuilder({ pr: PR }).round({ round: 1, head, review: cleanReview(), envelope: { ...envelope, review_kind: "documents" }, made });

/** Writes by hand an entry that keeps the GO for `head`, with the due proof gone and `more` keys. */
export async function keptByHand(repo: GateRepo, head: string, main: string, more: Json = {}): Promise<void> {
  const report = "a report by hand\n";
  await writeFile(join(repo.kept, "kept-by-hand.txt"), report, { mode: 0o600 });
  const gone = { result: "gone", exit: 0, seconds: 0.1, output: "" };
  const entry = {
    ...{ format: 1, at: "2026-12-26T10:00:00.000Z", kind: "kept", from: repo.reviewed, head, main, joined: [] },
    replays: [{ id: DUE, print: printOf(MEDIUM), head, purpose: "correction", on_head: gone, on_other: null, accepted: true }],
    ...{ report: { name: "kept-by-hand.txt", sha256: sha256(report) }, ...more },
  };
  const journal = join(repo.kept, "journal.jsonl");
  await writeFile(journal, chained([...linesOf(await readFile(journal, "utf8")), entry]));
}

/** Every file and folder of the records with its bytes, every ref of the clone, and whether something was fetched. */
export async function everything(repo: KeepRepo): Promise<Json> {
  const entries = await readdir(repo.records, { recursive: true, withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const file = join(entry.parentPath, entry.name);
      return [file, entry.isFile() ? await readFile(file, "latin1") : null] as const;
    }),
  );
  const refs = await git(["for-each-ref", "--format=%(refname) %(objectname)"], repo.root);
  return { files: Object.fromEntries(files), refs, head: await git(["rev-parse", "HEAD"], repo.root), fetched: existsSync(join(repo.root, ".git/FETCH_HEAD")) };
}

/** A `gh` that writes down each of its calls, and those calls. */
export async function watchedGh(repo: KeepRepo): Promise<{ readonly env: Env; readonly asked: () => Promise<string> }> {
  const [bin, log] = [repo.path("watched-gh"), repo.path("gh.log")];
  await writeFile(bin, `#!/bin/sh\necho "$*" >> "${log}"\nexit 1\n`, { mode: 0o755 });
  return { env: { FX_GH_BIN: bin }, asked: () => readFile(log, "utf8").catch(() => "") };
}
