import { isAbsolute } from "node:path/posix";
import { parse } from "yaml";
import type { Problem } from "../spec/read.ts";
import { sastFindingProblems, type SastFinding } from "./sast.ts";

export const SAST_BASELINE_FILE = ".factory/security/sast-baseline.yaml";

export type SastTextFinding = SastFinding & { readonly text: string };

export interface SastBaselineResult {
  readonly problems: readonly Problem[];
  readonly accepted: number;
}

interface Entry {
  readonly rule: string;
  readonly path: string;
  readonly text: string;
  readonly count: number;
  readonly reason: string;
}

const ENTRY_KEYS = ["count", "path", "reason", "rule", "text"].join();
const FILE_KEYS = ["accept", "format"].join();
const REASON_MIN = 10;

/** The lines `line` to `endLine` of `source`, each without the white space at its ends, joined by one space. */
export function sastFindingText(source: string, line: number, endLine: number): string {
  return source.split("\n").slice(line - 1, endLine).map((text) => text.trim()).join(" ");
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const hasKeys = (value: Record<string, unknown>, keys: string): boolean => Object.keys(value).sort().join() === keys;

const groupKey = ({ rule, path, text }: { readonly rule: string; readonly path: string; readonly text: string }): string => JSON.stringify([rule, path, text]);

const isRepositoryPath = (path: string): boolean => path !== "" && !isAbsolute(path) && !path.split("/").includes("..");

function entryFault(entry: unknown, ruleIds: readonly string[]): string | undefined {
  if (!isRecord(entry) || !hasKeys(entry, ENTRY_KEYS)) return "does not have exactly the keys rule, path, text, count and reason";
  const { rule, path, text, count, reason } = entry;
  if (typeof rule !== "string" || !ruleIds.includes(rule)) return "names no rule of the kernel";
  if (typeof path !== "string" || !isRepositoryPath(path)) return "has no repository path";
  if (typeof text !== "string" || text === "") return "has no text";
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1) return "has a count that is not a whole number from 1";
  if (typeof reason !== "string" || reason.trim().length < REASON_MIN) return `has a reason shorter than ${String(REASON_MIN)} characters`;
  return undefined;
}

function readBaseline(baselineText: string, ruleIds: readonly string[]): { readonly entries: ReadonlyMap<string, Entry> } | { readonly fault: string } {
  let data: unknown;
  try {
    data = parse(baselineText) as unknown;
  } catch {
    return { fault: "the file is not YAML" };
  }
  if (!isRecord(data) || !hasKeys(data, FILE_KEYS) || data["format"] !== 1 || !Array.isArray(data["accept"])) return { fault: "the file is not `format: 1` with a list `accept` and nothing else" };
  const entries = new Map<string, Entry>();
  for (const [index, item] of (data["accept"] as unknown[]).entries()) {
    const fault = entryFault(item, ruleIds);
    if (fault !== undefined) return { fault: `entry ${String(index + 1)} ${fault}` };
    const entry = item as Entry;
    if (entries.has(groupKey(entry))) return { fault: `entry ${String(index + 1)} is there twice` };
    entries.set(groupKey(entry), entry);
  }
  return { entries };
}

const baselineProblem = (code: string, message: string): Problem => ({ code, message, path: SAST_BASELINE_FILE, line: 1 });

export function applySastBaseline(input: { readonly findings: readonly SastTextFinding[]; readonly baselineText: string | undefined; readonly ruleIds: readonly string[] }): SastBaselineResult {
  const { findings, baselineText, ruleIds } = input;
  const read = baselineText === undefined ? { entries: new Map<string, Entry>() } : readBaseline(baselineText, ruleIds);
  if ("fault" in read) return { problems: [baselineProblem("SAST_BASELINE_INVALID", read.fault), ...sastFindingProblems(findings)], accepted: 0 };

  const groups = new Map<string, SastTextFinding[]>();
  for (const finding of findings) groups.set(groupKey(finding), [...(groups.get(groupKey(finding)) ?? []), finding]);

  const problems: Problem[] = sastFindingProblems(findings.filter((finding) => !read.entries.has(groupKey(finding))));
  let accepted = 0;
  for (const [key, entry] of read.entries) {
    const found = groups.get(key)?.length ?? 0;
    const named = `the entry of the rule ${entry.rule} for ${entry.path}`;
    if (found === 0) problems.push(baselineProblem("SAST_BASELINE_STALE", `${named} matches no finding`));
    else if (found !== entry.count) problems.push(baselineProblem("SAST_BASELINE_COUNT", `${named} has count ${String(entry.count)}, but ${String(found)} findings were found`));
    else accepted += found;
  }
  return { problems, accepted };
}
