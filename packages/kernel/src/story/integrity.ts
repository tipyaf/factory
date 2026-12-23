import { fingerprintText } from "../gate/fingerprint.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { StepRecord, TestsRecord } from "./steps.ts";

export type RedBaseline =
  | { readonly kind: "files"; readonly fingerprints: Readonly<Record<string, string>> }
  | { readonly kind: "digest"; readonly tests: TestsRecord }
  | { readonly kind: "invalid"; readonly problem: Problem };

/** One fingerprint of the test files, from the fingerprint of each by path (REQ-056/S-1). Pure. */
export function testsFingerprint(files: Readonly<Record<string, string>>): string {
  return fingerprintText(JSON.stringify(Object.keys(files).sort().map((path) => [path, files[path]])));
}

/** What the latest red commit, accepted ruling or fix round red of the target recorded of its test files, if any. Pure. */
export function redBaseline(records: readonly StepRecord[], target: string): RedBaseline | undefined {
  const latest = records.findLast(
    (record) => record.target === target && (record.step === "red" || record.step === "review_red" || (record.step === "ruling" && record.verdict === "accepted")),
  );
  return latest === undefined ? undefined : readBaseline(latest, target);
}

// The record is parsed JSON: its declared types are not proven.
function readBaseline(record: StepRecord, target: string): RedBaseline {
  const invalid = (reason: string): RedBaseline => ({ kind: "invalid", problem: problem("RED_RECORD_INVALID", `the latest red record of ${target} cannot be checked: ${reason}`, 1) });
  const { tests, fingerprints } = record as { readonly tests?: unknown; readonly fingerprints?: unknown };
  if ("tests" in record) {
    const { fingerprint, commit } = isObject(tests) ? tests : {};
    if (typeof fingerprint !== "string" || !/^sha256:[0-9a-f]{64}$/.test(fingerprint)) return invalid("its test fingerprint is malformed");
    if (typeof commit !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) return invalid("its commit is malformed");
    return { kind: "digest", tests: { fingerprint, commit } };
  }
  if (!("fingerprints" in record)) return invalid("it holds no test fingerprint");
  if (!isObject(fingerprints) || !Object.values(fingerprints).every((value) => typeof value === "string")) return invalid("its file fingerprints are malformed");
  return { kind: "files", fingerprints: fingerprints as Readonly<Record<string, string>> };
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface DigestInput {
  readonly target: string;
  readonly tests: TestsRecord;
  /** Fingerprints by path, host tests left out, of the worktree and of the recorded commit (undefined when unreadable). */
  readonly current: Readonly<Record<string, string>>;
  readonly committed: Readonly<Record<string, string>> | undefined;
}

/** None when the test files have the recorded fingerprint; else why they do not, naming the files when the commit can (REQ-056/S-1). Pure. */
export function digestProblems({ target, tests, current, committed }: DigestInput): Problem[] {
  if (testsFingerprint(current) === tests.fingerprint) return [];
  const differ = `the test files of ${target} differ from its latest red record`;
  const commit = tests.commit.slice(0, 7);
  if (committed === undefined) return [problem("RED_COMMIT_UNREADABLE", `${differ}, and the recorded commit ${commit} cannot be read, so the files cannot be named`, 1)];
  const named = compareTests(committed, current);
  if (named.length > 0) return named;
  return [problem("RED_COMMIT_MISMATCH", `${differ}, but not from the recorded commit ${commit}: the record does not describe its commit`, 1)];
}

/** Changed, deleted and added test files since the red commit (REQ-004/S-4). Pure. */
export function compareTests(recorded: Readonly<Record<string, string>>, current: Readonly<Record<string, string>>): Problem[] {
  const changed: Problem[] = [];
  const deleted: Problem[] = [];
  const added: Problem[] = [];
  for (const path of Object.keys(recorded).sort()) {
    const now = current[path];
    if (now === undefined) deleted.push({ ...problem("TEST_DELETED", `${path} was deleted after the red commit`, 1), path });
    else if (now !== recorded[path]) changed.push({ ...problem("TEST_CHANGED", `${path} changed after the red commit`, 1), path });
  }
  for (const path of Object.keys(current).sort()) {
    if (!(path in recorded)) added.push({ ...problem("TEST_ADDED", `${path} was added after the red commit`, 1), path });
  }
  return [...changed, ...deleted, ...added];
}

/** Changed, deleted and added host test files since the story branch's last commit. Pure. */
export function compareHostTests(head: Readonly<Record<string, string>>, current: Readonly<Record<string, string>>): Problem[] {
  const changed: Problem[] = [];
  const deleted: Problem[] = [];
  const added: Problem[] = [];
  for (const path of Object.keys(head).sort()) {
    const now = current[path];
    if (now === undefined) deleted.push({ ...problem("TEST_DELETED", `${path} was deleted and the deletion is not committed`, 1), path });
    else if (now !== head[path]) {
      changed.push({ ...problem("TEST_CHANGED", `${path} differs from the story branch's last commit: a host test changes only by a commit`, 1), path });
    }
  }
  for (const path of Object.keys(current).sort()) {
    if (!(path in head)) added.push({ ...problem("TEST_ADDED", `${path} was added and is not committed`, 1), path });
  }
  return [...changed, ...deleted, ...added];
}
