import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { StepRecord } from "./steps.ts";

/** Fingerprints of the test files at the latest red commit, accepted ruling or fix round red of the target, if any. */
export function redFingerprints(records: readonly StepRecord[], target: string): Readonly<Record<string, string>> | undefined {
  return records.findLast(
    (record) => record.target === target && (record.step === "red" || record.step === "review_red" || (record.step === "ruling" && record.verdict === "accepted")),
  )?.fingerprints;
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
