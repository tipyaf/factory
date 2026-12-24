import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { BoxStatus } from "./box-ci.ts";
import type { KernelCheck } from "./box-checks.ts";
import { oneLine, supplyKind } from "./supply-chain.ts";

/** The most bytes the objects of one tree may hold. */
export const KERNEL_TREE_LIMIT = 268435456;

const LINK_MODE = "120000";
const SUBMODULE_MODE = "160000";

export interface TreeFile {
  readonly path: string;
  readonly mode: string;
  readonly text: string;
}

export interface TreeEntry {
  readonly path: string;
  readonly mode: string;
  readonly oid: string;
}

export interface KernelResult {
  readonly problems: Problem[];
  readonly timedOut: boolean;
}

export const isSubmodule = (entry: { readonly mode: string }): boolean => entry.mode === SUBMODULE_MODE;

/** The entries of `git ls-tree -r -z`, or `undefined` when a record cannot be read. */
export function treeEntries(output: string): TreeEntry[] | undefined {
  const entries: TreeEntry[] = [];
  for (const record of output.split("\0")) {
    if (record === "") continue;
    const match = /^(\d{6}) \w+ ([0-9a-f]{40,64})\t([\s\S]+)$/.exec(record);
    if (match === null) return undefined;
    entries.push({ mode: match[1] ?? "", oid: match[2] ?? "", path: match[3] ?? "" });
  }
  return entries;
}

/** The blobs of `git cat-file --batch`, cut by the byte sizes it gives, before any decoding; `undefined` when one is missing or cut. */
export function batchBlobs(output: Buffer, oids: readonly string[]): Map<string, Buffer> | undefined {
  const blobs = new Map<string, Buffer>();
  let at = 0;
  for (const oid of oids) {
    const end = output.indexOf(10, at);
    if (end < 0) return undefined;
    const header = /^([0-9a-f]+) blob (\d+)$/.exec(output.toString("latin1", at, end));
    if (header?.[1] !== oid) return undefined;
    const stop = end + 1 + Number(header[2]);
    if (output[stop] !== 10) return undefined;
    blobs.set(oid, output.subarray(end + 1, stop));
    at = stop + 1;
  }
  return at === output.length ? blobs : undefined;
}

/** The files whose text a supply-chain check reads, and that are not a plain file. */
export function supplyModeProblems(files: readonly TreeFile[]): Problem[] {
  return files
    .filter(({ path, mode }) => (mode === LINK_MODE || mode === SUBMODULE_MODE) && ["manifest", "uses", "workspace", "hook"].includes(supplyKind(path) ?? ""))
    .map(({ path }) => ({ ...problem("SUPPLY_FILE_INVALID", "the file is a link or a submodule, not a plain file", 1), path }));
}

/** A problem of one kernel check, on one line that names the check and the place. */
export function kernelProblem(id: string, found: Problem): Problem {
  const place = found.path === undefined ? "" : ` ${found.path}:${String(found.line)}`;
  return { ...found, message: oneLine(`${id}${place} ${found.message}`) };
}

export function gitleaksArgs(input: { readonly clone: string; readonly main: string; readonly sha: string; readonly config: string }): string[] {
  return [
    "git",
    `--log-opts=-m ${input.main}..${input.sha}`,
    "--redact",
    "--no-banner",
    "--no-color",
    "--ignore-gitleaks-allow",
    "--config",
    input.config,
    `${input.clone}/.git`,
  ];
}

/** None only for a clean, whole run; no message holds text of the log other than the number of leaks. */
export function gitleaksProblems({ code, log }: { readonly code: number; readonly log: string }): Problem[] {
  const lines = log.split("\n").map((line) => line.trimEnd());
  const leaks = lines.map((line) => /(?:^| )leaks found: (\d+)$/.exec(line)?.[1]).find((count) => count !== undefined);
  if (leaks !== undefined) return [problem("GITLEAKS_FOUND", `gitleaks found ${leaks} leaks`, 1)];
  const failed = lines.some((line) => /^(?:\S+ )?(?:ERR|FTL)\b/.test(line));
  const scanned = lines.some((line) => /(?:^| )\d+ commits scanned\.?$/.test(line));
  if (code === 0 && !failed && scanned) return [];
  return [problem("GITLEAKS_FAILED", `gitleaks did not end a clean, whole scan (code ${String(code)})`, 1)];
}

export function kernelCheckStatus(check: KernelCheck, result: KernelResult): BoxStatus {
  const context = `factory-box/${check.id}`;
  if (result.timedOut) return { state: "failure", context, description: `timed out after ${String(check.timeoutMin)} min` };
  const [first] = result.problems;
  if (first === undefined) return { state: "success", context, description: "passed" };
  return { state: "failure", context, description: `failed: ${first.code} (${String(result.problems.length)} problems)` };
}
