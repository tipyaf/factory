import { createHash } from "node:crypto";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { openCopy, type CoreDatabase } from "../db/database.ts";
import { parseStateFile, type Outcome } from "../rules/boundary.ts";
import { allowProblems, brokenPaths, buildCopy, keepCheckouts, scanProblems, type Checkout, type Content, type SourceLines } from "../rules/copy.ts";
import { emptyProblems } from "../rules/sources.ts";
import { withUnrecorded, type ObservedCheckout } from "../rules/status.ts";
import { readCheckout, readList, type ReadCheckout } from "./sources.ts";

const READINGS = 3;

export const NO_IMPORT = { added: null, removed: null, records: null, epoch: null };

interface Checked {
  readonly files: readonly SourceLines[];
  readonly problems: readonly Problem[];
}

/** Parses and scans every file of one checkout. */
function checkFiles(source: ReadCheckout, today: string): Checked {
  const { path, checkout, mainBranch, allow } = source;
  const scan = { allow, env: process.env, today };
  const faults = scanProblems({ ...scan, path: "", lines: [] });
  const problems = [...source.problems, ...allowProblems(faults, path, mainBranch ?? "main")];
  const files = source.files.map(({ origin, kind, path: filePath, bytes }): SourceLines => {
    const parsed = parseStateFile({ kind, path: filePath, bytes });
    // One by one: a spread of a long list into `push` overflows the stack.
    const found = faults.length === 0 ? scanProblems({ ...scan, path: filePath, lines: parsed.lines }) : [];
    for (const list of [parsed.problems, found]) for (const item of list) problems.push(item);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const file = { checkout: path, project: checkout?.project ?? "", origin, kind, path: filePath, size: bytes.length, sha256 };
    return { file, lines: parsed.lines };
  });
  return { files, problems };
}

export type Sources = { readonly observed: readonly ObservedCheckout[] } & (
  | { readonly content: Content }
  | {
      readonly problems: readonly Problem[];
      /** The content of the other checkouts, when there is one without a problem. */
      readonly sound?: { readonly content: Content; readonly broken: readonly string[] };
    }
);

export function readSources(folder: string): Sources {
  const list = readList(folder);
  if ("problems" in list) return { observed: [], problems: list.problems };
  const today = new Date().toISOString().slice(0, 10);
  const checkouts: Checkout[] = [];
  const observed: ObservedCheckout[] = [];
  const checked = list.paths.map((path) => {
    const source = readCheckout(path);
    const { checkout } = source;
    if (checkout !== undefined) checkouts.push(checkout);
    observed.push({ path, project: checkout?.project ?? null, mainCommit: source.mainCommit ?? null });
    const { files, problems } = checkFiles(source, today);
    const records = files.reduce((count, file) => count + file.lines.length, 0);
    return { path, files, problems: [...problems, ...emptyProblems(path, records, problems.length)] };
  });
  const problems = checked.flatMap((item) => item.problems);
  const broken = brokenPaths(checked);
  if (broken === null) return { observed, problems };
  // Nothing read from a broken checkout enters the copy.
  const content = buildCopy({
    checkouts: checkouts.filter(({ path }) => !broken.includes(path)),
    files: checked.filter((item) => item.problems.length === 0).flatMap((item) => item.files),
  });
  return problems.length > 0 ? { observed, problems, sound: { content, broken } } : { observed, content };
}

type Imported = Outcome & { readonly recorded: boolean };

function refused(problems: readonly Problem[]): Imported {
  return { values: NO_IMPORT, text: "", problems, recorded: false };
}

function importInto(database: CoreDatabase, folder: string): Imported {
  let problems: readonly Problem[] = [];
  for (let reading = 0; reading < READINGS; reading += 1) {
    // Read before the sources: an import that ends during the reading supersedes this one.
    const lastDone = database.lastDone();
    if (typeof lastDone === "object" && lastDone !== null) return refused(lastDone.problems);
    const sources = readSources(folder);
    problems = "problems" in sources ? sources.problems : [];
    const sound = "problems" in sources ? sources.sound : { content: sources.content, broken: [] };
    if (sound === undefined) return refused(problems);
    const held = database.heldContent(sound.broken);
    if ("problems" in held) return refused([...held.problems, ...problems]);
    const content = keepCheckouts(sound.content, held);
    const written = database.replaceCopy({ content, lastDone, at: new Date().toISOString(), problems });
    if ("problems" in written) return refused([...written.problems, ...problems]);
    if ("superseded" in written) continue;
    const { added, removed, epoch } = written;
    const records = content.records.length;
    const text = `added ${String(added)}, removed ${String(removed)}, records ${String(records)}, epoch ${epoch}`;
    return { values: { added, removed, records, epoch }, text, problems, recorded: true };
  }
  return refused([{ code: "IMPORT_SUPERSEDED", message: `other imports ended during ${String(READINGS)} readings`, line: 1 }, ...problems]);
}

export function runImport({ folder, home }: { readonly folder: string; readonly home: string }): Outcome {
  const opened = openCopy({ folder, home });
  if (!opened.ok) return refused(opened.problems);
  let outcome: Outcome;
  let closing: Problem[];
  try {
    const { recorded, ...imported } = importInto(opened.database, folder);
    outcome = imported;
    if (!recorded && outcome.problems.length > 0) {
      const unrecorded = opened.database.recordFailure({ at: new Date().toISOString(), problems: outcome.problems });
      outcome = { ...outcome, problems: withUnrecorded(outcome.problems, unrecorded) };
    }
  } finally {
    closing = opened.database.close();
  }
  return { ...outcome, problems: [...outcome.problems, ...closing] };
}
