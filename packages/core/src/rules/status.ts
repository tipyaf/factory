import type { Problem } from "@factory/kernel/src/spec/read.ts";
import type { Origin } from "./copy.ts";

export interface ComparedFile {
  readonly origin: Origin;
  readonly kind: string;
  readonly size: number;
  readonly sha256: string;
}

export interface ComparedCheckout {
  readonly path: string;
  readonly project: string;
  readonly mainCommit: string;
  readonly files: readonly ComparedFile[];
}

export interface LastImport {
  readonly at: string;
  readonly result: "done" | "failed";
  readonly code: string | null;
  readonly message: string | null;
}

export interface CopyState {
  readonly epoch: string;
  readonly lastImport: LastImport | null;
  readonly checkouts: readonly ComparedCheckout[];
}

export type SourcesNow = { readonly checkouts: readonly ComparedCheckout[] } | { readonly problems: readonly Problem[] };

export interface CopyStatus {
  readonly state: "current" | "stale" | "failed";
  readonly reasons: readonly Problem[];
}

/** The JSON of `core status`. */
export interface StatusReport {
  readonly state: CopyStatus["state"];
  readonly epoch: string | null;
  readonly lastImport: LastImport | null;
  readonly checkouts: readonly ReportedCheckout[];
  readonly problems: readonly Problem[];
}

/** What a checkout of the list shows now; `null` for what is not known. */
export interface ObservedCheckout {
  readonly path: string;
  readonly project: string | null;
  readonly mainCommit: string | null;
}

export interface ReportedCheckout {
  readonly path: string;
  readonly project: string | null;
  readonly importedCommit: string | null;
  readonly currentCommit: string | null;
}

function reason(code: string, message: string, path?: string): Problem {
  return path === undefined ? { code, message, line: 1 } : { code, message, line: 1, path };
}

function filesByName(files: readonly ComparedFile[]): Map<string, string> {
  return new Map(files.map(({ origin, kind, size, sha256 }) => [`${origin} ${kind}`, `${String(size)} ${sha256}`]));
}

function fileReasons(path: string, copied: readonly ComparedFile[], now: readonly ComparedFile[]): Problem[] {
  const before = filesByName(copied);
  const after = filesByName(now);
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((name) => before.get(name) !== after.get(name))
    .map((name) => reason("COPY_FILE_CHANGED", `${path}: the file ${name} is not the one the copy read`, path));
}

function checkoutReasons(copied: ComparedCheckout, now: ComparedCheckout): Problem[] {
  const { path } = copied;
  const reasons: Problem[] = [];
  if (copied.project !== now.project) reasons.push(reason("COPY_PROJECT_CHANGED", `${path}: the project is now ${now.project}`, path));
  if (copied.mainCommit !== now.mainCommit) reasons.push(reason("COPY_MAIN_MOVED", `${path}: the main branch moved to ${now.mainCommit}`, path));
  return [...reasons, ...fileReasons(path, copied.files, now.files)];
}

function differences(copied: readonly ComparedCheckout[], now: readonly ComparedCheckout[]): Problem[] {
  const current = new Map(now.map((checkout) => [checkout.path, checkout]));
  const sameList = copied.length === now.length && copied.every(({ path }) => current.has(path));
  const list = sameList ? [] : [reason("COPY_LIST_CHANGED", "the list of checkouts is not the one the copy read")];
  const each = copied.flatMap((checkout) => {
    const found = current.get(checkout.path);
    return found === undefined ? [] : checkoutReasons(checkout, found);
  });
  return [...list, ...each];
}

export function copyStatus({ copy, now }: { readonly copy: CopyState; readonly now: SourcesNow }): CopyStatus {
  const failed: Problem[] = [];
  if (copy.lastImport?.result === "failed") {
    const { code, message } = copy.lastImport;
    failed.push(reason("COPY_IMPORT_FAILED", `the last import failed: ${String(code)} ${String(message)}`));
  }
  if ("problems" in now) return { state: "failed", reasons: [...failed, ...now.problems] };
  if (failed.length > 0) return { state: "failed", reasons: failed };
  if (copy.lastImport === null) return { state: "stale", reasons: [reason("COPY_NEVER_IMPORTED", "nothing was imported yet")] };
  const reasons = differences(copy.checkouts, now.checkouts);
  return { state: reasons.length > 0 ? "stale" : "current", reasons };
}

/** A database that cannot record a refusal often gave the refusal itself: it is said once. */
export function withUnrecorded(refusal: readonly Problem[], unrecorded: readonly Problem[]): Problem[] {
  const said = (problem: Problem) => refusal.some(({ code, path }) => code === problem.code && path === problem.path);
  return [...refusal, ...unrecorded.filter((problem) => !said(problem))];
}

/** The checkouts of the copy, then those only the list has. */
export function reportedCheckouts(copied: readonly ComparedCheckout[], observed: readonly ObservedCheckout[]): ReportedCheckout[] {
  const paths = new Set([...copied, ...observed].map(({ path }) => path));
  return [...paths].map((path) => {
    const before = copied.find((checkout) => checkout.path === path);
    const now = observed.find((checkout) => checkout.path === path);
    return {
      path,
      project: now?.project ?? before?.project ?? null,
      importedCommit: before?.mainCommit ?? null,
      currentCommit: now?.mainCommit ?? null,
    };
  });
}
