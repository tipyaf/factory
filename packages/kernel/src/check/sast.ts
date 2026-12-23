import { isAbsolute } from "node:path/posix";
import { parse } from "yaml";
import type { Problem } from "../spec/read.ts";

export interface SastRule {
  readonly id: string;
  readonly canary: {
    readonly files: readonly { readonly name: string; readonly text: () => string }[];
    readonly found: readonly string[];
  };
}

export interface SastRuleSet {
  readonly rules: readonly SastRule[];
}

export interface SastFinding {
  readonly rule: string;
  readonly path: string;
  readonly line: number;
  readonly endLine: number;
}

export interface SastReport {
  readonly findings: readonly SastFinding[];
  readonly scanned: readonly string[];
  readonly skippedRules: readonly string[];
  readonly warnings: readonly string[];
}

export type SastPin = { readonly version: string; readonly sha256: string } | { readonly problem: Problem };

export const SAST_TIME_LIMIT_MS = 300_000;

export const SAST_DEPTH_WARNING =
  /^SemgrepWarning:\n rule (?:[^\s:]*\.)?([a-z][a-z0-9-]*): the interfile search stopped at depth 3 with calls beyond it, so a longer chain of calls from a source to a sink is not followed; --interfile-depth raises the depth, --interfile-depth=-1 removes the limit$/;

const TARGET = /\.(?:[jt]sx?|[mc][jt]s)$/i;
const RULE_ID = /^[a-z][a-z0-9-]*$/;
const CANARY_NAME = /^[^/\\\0]+\.(?:tsx?|mts|cts)$/;
const DIGEST = /^[0-9a-f]{64}$/;
const MESSAGE_LIMIT = 200;

const sast = (code: string, message: string, path?: string, line = 1): Problem => ({ code, message, line, ...(path === undefined ? {} : { path }) });

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const sortedSet = (values: readonly string[]): string[] => [...new Set(values)].sort();

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((value, index) => value === b[index]);

function json(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export function sastPin(manifestText: string, platform: string, arch: string): SastPin {
  const invalid = (what: string): SastPin => ({ problem: sast("SAST_PIN_INVALID", `the kernel's package.json ${what}`) });
  const manifest = json(manifestText);
  if (!isRecord(manifest)) return invalid("is not a JSON object");
  const fx = isRecord(manifest["fx"]) ? manifest["fx"] : {};
  const version = fx["opengrepVersion"];
  const digests = fx["opengrepSha256"];
  if (typeof version !== "string" || version === "") return invalid("has no text fx.opengrepVersion");
  if (!isRecord(digests)) return invalid("has no map fx.opengrepSha256");
  if (!Object.values(digests).every((digest) => typeof digest === "string" && DIGEST.test(digest))) return invalid("has a digest in fx.opengrepSha256 that is not 64 lower-case hex digits");
  const key = `${platform}-${arch}`;
  const sha256 = digests[key];
  if (typeof sha256 !== "string") return { problem: sast("SAST_PLATFORM", `no Opengrep is pinned for ${key}: no run on it was measured`) };
  return { version, sha256 };
}

export function sastTargets(paths: readonly string[]): string[] {
  return sortedSet(paths.filter((path) => TARGET.test(path)));
}

export function sastArgs(rulesFile: string): string[] {
  return ["scan", "--json", "--quiet", "--enable-interfile", "--interfile-dedup-by=source-sink", "--disable-nosem", "--max-target-bytes=0", "--timeout=30", "--jobs=4", `--config=${rulesFile}`, "."];
}

function ruleIdsOfText(text: string): unknown[] | undefined {
  let data: unknown;
  try {
    data = parse(text) as unknown;
  } catch {
    return undefined;
  }
  if (!isRecord(data) || !Array.isArray(data["rules"])) return undefined;
  return data["rules"].map((rule: unknown) => (isRecord(rule) ? rule["id"] : undefined));
}

function setFault(set: SastRuleSet): string | undefined {
  if (set.rules.length === 0) return "the kernel's rule set has no rule";
  const ids = set.rules.map((rule) => rule.id);
  const names = set.rules.flatMap((rule) => rule.canary.files.map((file) => file.name));
  if (!ids.every((id) => RULE_ID.test(id))) return "a rule of the set has a malformed id";
  if (!names.every((name) => CANARY_NAME.test(name)) || new Set(names).size !== names.length) return "a canary file name of the set is not a plain TypeScript file name used once";
  if (set.rules.some((rule) => rule.canary.found.length === 0 || rule.canary.found.some((name) => !rule.canary.files.some((file) => file.name === name)))) return "a rule of the set does not name its canary files to find";
  return undefined;
}

function rulesFault(rulesText: string | undefined, set: SastRuleSet): string | undefined {
  const fault = setFault(set);
  if (fault !== undefined) return fault;
  if (rulesText === undefined) return "the rules file cannot be read";
  const ids = ruleIdsOfText(rulesText);
  if (ids === undefined) return "the rules file is not YAML with a list `rules`";
  if (new Set(ids).size !== ids.length || new Set(set.rules.map((rule) => rule.id)).size !== set.rules.length) return "a rule id is there twice";
  const expected = new Set<unknown>(set.rules.map((rule) => rule.id));
  if (ids.length !== expected.size || !ids.every((id) => expected.has(id))) return "the rules file and the kernel's rule set do not have the same ids";
  return undefined;
}

export function sastRuleProblems(rulesText: string | undefined, set: SastRuleSet): Problem[] {
  const fault = rulesFault(rulesText, set);
  return fault === undefined ? [] : [sast("SAST_RULES_INVALID", fault)];
}

function readFinding(result: unknown): SastFinding | undefined {
  if (!isRecord(result)) return undefined;
  const { check_id: check, path, start, end } = result;
  if (typeof check !== "string" || typeof path !== "string" || !isRecord(start) || !isRecord(end)) return undefined;
  const line = start["line"];
  const endLine = end["line"];
  if (!Number.isInteger(line) || !Number.isInteger(endLine)) return undefined;
  return { rule: check.slice(check.lastIndexOf(".") + 1), path, line: line as number, endLine: endLine as number };
}

export function readSastReport(stdout: string, stderr: string): { readonly report: SastReport } | { readonly problem: Problem } {
  const invalid = (what: string): { problem: Problem } => ({ problem: sast("SAST_REPORT_INVALID", `the report of Opengrep ${what}`) });
  const data = json(stdout);
  if (!isRecord(data)) return invalid("is not a JSON object");
  const { results, errors, skipped_rules: skipped, paths } = data;
  const scanned = isRecord(paths) ? paths["scanned"] : undefined;
  if (!Array.isArray(results) || !Array.isArray(errors) || !Array.isArray(skipped) || !Array.isArray(scanned)) return invalid("lacks a list: results, errors, skipped_rules or paths.scanned");
  if (!scanned.every((path): path is string => typeof path === "string")) return invalid("has a scanned path that is not a text");
  const messages = errors.map((error: unknown) => (isRecord(error) ? error["message"] : undefined));
  if (!messages.every((message): message is string => typeof message === "string")) return invalid("has an error without a text message");
  const findings = results.map(readFinding);
  if (!findings.every((finding): finding is SastFinding => finding !== undefined)) return invalid("has a result without a rule, a path or whole lines");
  return {
    report: {
      findings,
      scanned: scanned.map((path) => path.replace(/^\.\//, "")),
      skippedRules: skipped.map((rule: unknown) => (typeof rule === "string" ? rule : JSON.stringify(rule))),
      warnings: [...messages, ...stderr.split("\n").filter((line) => line.trim() !== "")],
    },
  };
}

export function sastScanProblems(requested: readonly string[], report: SastReport, ruleIds: readonly string[]): Problem[] {
  const incomplete = (message: string, path?: string, line?: number): Problem => sast("SAST_SCAN_INCOMPLETE", message, path, line);
  const wanted = new Set(requested);
  const scanned = new Set(report.scanned);
  const known = new Set(ruleIds);
  const unknownWarnings = report.warnings.filter((warning) => !known.has(SAST_DEPTH_WARNING.exec(warning)?.[1] ?? ""));
  return [
    ...requested.filter((path) => !scanned.has(path)).map((path) => incomplete("the file was not scanned", path)),
    ...report.scanned.filter((path) => !wanted.has(path)).map((path) => incomplete("a file that was not requested was scanned", path)),
    ...report.skippedRules.map((rule) => incomplete(`a rule was skipped: ${rule}`)),
    ...report.findings.filter((finding) => !known.has(finding.rule) || !wanted.has(finding.path)).map((finding) => incomplete(`a finding of an unknown rule or file: ${finding.rule}`, finding.path, finding.line)),
    ...unknownWarnings.map((warning) => incomplete((warning.split("\n").find((line) => line !== "SemgrepWarning:") ?? "").slice(0, MESSAGE_LIMIT))),
  ];
}

export function sastCanaryProblems(set: SastRuleSet, findings: readonly SastFinding[]): Problem[] {
  return set.rules.flatMap((rule) =>
    rule.canary.found
      .filter((name) => !findings.some((finding) => finding.rule === rule.id && finding.path === name))
      .map((name) => sast("SAST_CANARY_MISSED", `the rule ${rule.id} did not report its canary ${name}`)),
  );
}

export function sastFindingProblems(findings: readonly SastFinding[]): Problem[] {
  return findings.map((finding) => sast("SAST_FINDING", `found by the rule ${finding.rule}`, finding.path, finding.line));
}

export function sastListFailed(message: string, path?: string): Problem {
  return sast("SAST_LIST_FAILED", message, path);
}

/** The targets of NUL-separated lists of files; `file` is the list given to the run, `git` the one git made, absent when git cannot list. */
export function sastList(file: string | undefined, git: string | undefined): { readonly targets: readonly string[] } | { readonly problem: Problem } {
  const [first, second] = [file, git].flatMap((text) => (text === undefined ? [] : [sortedSet(text.split("\0").filter((path) => path !== ""))]));
  if (first === undefined) return { problem: sastListFailed("the list of tracked files cannot be read") };
  if (second !== undefined && !sameList(first, second)) return { problem: sastListFailed("the given list of files is not the one git lists") };
  const outside = first.find((path) => isAbsolute(path) || path.split("/").includes(".."));
  if (outside !== undefined) return { problem: sastListFailed("a listed path leaves the project", outside) };
  const targets = sastTargets(first);
  if (targets.length === 0) return { problem: sastListFailed("the list holds no file to scan") };
  return { targets };
}
