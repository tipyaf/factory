import { stripVTControlCharacters } from "node:util";
import { isAlias, isScalar, parse, parseDocument, visit } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { BoxCheck } from "./box-checks.ts";
import { scopeCheck, type Scope } from "./check-scope.ts";
import { supplyKind, type SupplyKind } from "./supply-chain.ts";

export type BoxState = "error" | "failure" | "pending" | "success";

export interface BoxStatus {
  readonly state: BoxState;
  readonly context: string;
  readonly description: string;
}

export type PackageFiles = Readonly<Record<string, { readonly main: string | null; readonly head: string | null }>>;

export const BOX_CLONE = "/var/lib/factory-ci/repo";
export const BOX_WORK_PARENT = "/var/lib/factory-ci/work";
export const BOX_RESULTS = "/var/lib/factory-ci-results";

const SHA = /^[0-9a-f]{40}$/;
const TLS_VARIABLES = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR", "SSLKEYLOGFILE"];
const VARIABLE_PREFIXES = ["GIT_", "LD_", "NODE_", "OPENSSL_"];

/** The problems of the arguments, the platform and the environment of `fx box ci`, the first group that has any. */
export function boxCiProblems(args: readonly string[], platform: string, env: Readonly<Record<string, string | undefined>>): Problem[] {
  if (args.length !== 1 || !SHA.test(args[0] ?? "")) {
    return [problem("BOX_CI_USAGE", "usage: fx box ci <sha> (a full 40-character commit sha)", 1)];
  }
  if (platform !== "linux") return [problem("BOX_CI_PLATFORM", "fx box ci runs in the box (Linux)", 1)];
  const set = Object.keys(env).filter((name) => env[name] !== undefined);
  const listed = TLS_VARIABLES.filter((name) => set.includes(name));
  const others = set.filter((name) => !listed.includes(name) && VARIABLE_PREFIXES.some((prefix) => name.startsWith(prefix))).sort();
  return [...listed, ...others].map((name) => problem("BOX_CI_ENV", `${name} must not be set`, 1));
}

const ORIGIN = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(\.git)?$/;

/** The owner and repository of a github.com https origin URL, else `null`. */
export function boxRepo(url: string): { owner: string; repo: string } | null {
  const match = ORIGIN.exec(url);
  const owner = match?.[1];
  const repo = match?.[2];
  if (owner === undefined || repo === undefined || repo === "." || repo === "..") return null;
  return { owner, repo };
}

/** The token of the fetch of `url`: `null` unless `url` is the github.com address of the run's repository. */
export function fetchToken(url: string, run: { readonly owner: string; readonly repo: string }, token: string): string | null {
  const origin = boxRepo(url);
  return origin?.owner === run.owner && origin.repo === run.repo ? token : null;
}

/** The environment of one `git fetch` of `url`: no prompt, no redirect, no credential helper, and the header of `token` for `url` only. */
export function fetchEnv(url: string, token: string | null): Record<string, string> {
  const pairs: (readonly [string, string])[] = [
    ["http.followRedirects", "false"],
    [`http.${url}.followRedirects`, "false"],
    ["credential.helper", ""],
  ];
  if (token !== null) pairs.push([`http.${url}.extraHeader`, `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`]);
  const settings = pairs.flatMap(([key, value], n): [string, string][] => [[`GIT_CONFIG_KEY_${String(n)}`, key], [`GIT_CONFIG_VALUE_${String(n)}`, value]]);
  return Object.fromEntries([["GIT_TERMINAL_PROMPT", "0"], ["GIT_CONFIG_COUNT", String(pairs.length)], ...settings]);
}

export function boxCloneProblems(path: string): Problem[] {
  return path === BOX_CLONE ? [] : [problem("BOX_CI_CLONE", "run fx box ci in the runner clone", 1)];
}

/** True when one ref is `refs/remotes/origin/<b>` with `<b>` starting with one of `prefixes`. */
export function onAllowedBranch(refs: readonly string[], prefixes: readonly string[]): boolean {
  const base = "refs/remotes/origin/";
  return refs.some((ref) => ref.startsWith(base) && prefixes.some((prefix) => ref.slice(base.length).startsWith(prefix)));
}

const LOCK_TEXT = /^([1-9][0-9]*) ([0-9a-f-]{36})\n$/;

/** Who owns a lock text: its pid, `"stale"` for another boot, `"unreadable"` for any other text. */
export function lockOwner(text: string, bootId: string): { pid: number } | "stale" | "unreadable" {
  const match = LOCK_TEXT.exec(text);
  if (match?.[1] === undefined) return "unreadable";
  return match[2] === bootId ? { pid: Number(match[1]) } : "stale";
}

function lastSegment(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function workflowProblems(changed: readonly string[], code: "BOX_CI_WORKFLOWS" | "PR_WORKFLOWS"): Problem[] {
  return changed.filter((path) => path.startsWith(".github/")).map((path) => problem(code, `${path} changes a file under .github/; needs the user`, 1));
}

type Json = unknown;

function parseObject(text: string | null): Record<string, Json> | "absent" | "invalid" {
  if (text === null) return "absent";
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value === "object" && value !== null && !Array.isArray(value)) return value as Record<string, Json>;
  } catch {
    // Not JSON: the caller counts it as a change.
  }
  return "invalid";
}

function sameJson(a: Json, b: Json): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, Json>;
  const right = b as Record<string, Json>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => Object.hasOwn(right, key) && sameJson(left[key], right[key]));
}

export function scriptsProblems(packageFiles: PackageFiles): Problem[] {
  const problems: Problem[] = [];
  for (const [path, { main, head }] of Object.entries(packageFiles)) {
    const before = parseObject(main);
    const after = parseObject(head);
    if (before === "invalid" || after === "invalid") {
      problems.push(problem("BOX_CI_SCRIPTS", `${path} changes scripts`, 1));
      continue;
    }
    const left = before === "absent" ? undefined : before["scripts"];
    const right = after === "absent" ? undefined : after["scripts"];
    if (!sameJson(left, right)) problems.push(problem("BOX_CI_SCRIPTS", `${path} changes scripts`, 1));
  }
  return problems;
}

const DEPENDENCY_KEYS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
/** The files that change an install whatever their content, as `fx check supply-chain` knows them: any part of the path, any case. */
const CONFIG_KINDS: ReadonlySet<SupplyKind | undefined> = new Set(["hook", "npmrc", "otherManifest", "workspace"]);

function packageConfigChanged(files: PackageFiles[string] | undefined): boolean {
  if (files === undefined) return true;
  const before = parseObject(files.main);
  const after = parseObject(files.head);
  if (before === "invalid" || after === "invalid" || before === "absent" || after === "absent") return true;
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].some((key) => !DEPENDENCY_KEYS.includes(key) && !sameJson(before[key], after[key]));
}

export function installConfigProblems(changed: readonly string[], packageFiles: PackageFiles, mainPatches: readonly string[]): Problem[] {
  const problems: Problem[] = [];
  for (const path of changed) {
    const last = lastSegment(path);
    const folders = path.split("/").slice(0, -1);
    if (last === ".gitattributes") {
      problems.push(problem("BOX_CI_INSTALL_CONFIG", `${path} changes git attributes against main`, 1));
      continue;
    }
    const config =
      CONFIG_KINDS.has(supplyKind(path)) ||
      last.toLowerCase() === "pnpm-workspace.yaml" ||
      folders.includes("patches") ||
      mainPatches.includes(path) ||
      (last === "package.json" && packageConfigChanged(packageFiles[path]));
    if (config) problems.push(problem("BOX_CI_INSTALL_CONFIG", `${path} changes npm or pnpm config against main`, 1));
  }
  return problems;
}

/** The patch files `main` names: `pnpm.patchedDependencies` of its root `package.json`, `patchedDependencies` of its `pnpm-workspace.yaml`. */
export function mainPatchFiles(packageJson: string | null, workspaceYaml: string | null): string[] {
  const values = (named: unknown): string[] =>
    typeof named === "object" && named !== null && !Array.isArray(named)
      ? Object.values(named).filter((value): value is string => typeof value === "string").map(normalize)
      : [];
  const root = parseObject(packageJson);
  const pnpm = root === "absent" || root === "invalid" ? undefined : root["pnpm"];
  const fromPackage = typeof pnpm === "object" && pnpm !== null ? values((pnpm as Record<string, Json>)["patchedDependencies"]) : [];
  let fromWorkspace: string[] = [];
  if (workspaceYaml !== null) {
    try {
      const parsed: unknown = parse(workspaceYaml);
      if (typeof parsed === "object" && parsed !== null) fromWorkspace = values((parsed as Record<string, Json>)["patchedDependencies"]);
    } catch {
      // A file that does not parse names none.
    }
  }
  return [...fromPackage, ...fromWorkspace];
}

/** `path.posix.normalize` without leaving the pure layer: `.` and empty segments go, `..` removes the segment before it. */
function normalize(path: string): string {
  const out: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === ".." && out.length > 0 && out[out.length - 1] !== "..") out.pop();
    else out.push(segment);
  }
  return (path.startsWith("/") ? "/" : "") + out.join("/");
}

const NOT_PLAIN = "pnpm-lock.yaml: not one plain YAML document";
const LINK_REST = /^(\.|[A-Za-z0-9@._-]+(\/[A-Za-z0-9@._-]+)*)$/;

function stringProblem(text: string): string | null {
  if (text.includes("file:")) return "file: is refused";
  const at = text.indexOf("link:");
  if (at < 0) return null;
  const rest = text.slice(at + 5);
  const segments = rest.split("/");
  const climbs = rest !== "." && segments.some((segment) => segment === "." || segment === "..");
  if (at !== 0 || !LINK_REST.test(rest) || climbs) return "link: must be a relative path inside the repository";
  return null;
}

const PLAIN_SEGMENT = /^[A-Za-z0-9@._-]+$/;
const LINKED_SECTIONS = ["dependencies", "devDependencies", "optionalDependencies"];

const isFolderName = (segment: string): boolean => segment !== "." && segment !== ".." && PLAIN_SEGMENT.test(segment);

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for `link:`, one or more `..`, then plain folders, reaching from `importer` another key of `importers` without leaving the root. */
function linksImporter(version: string, importer: string, importers: Record<string, unknown>): boolean {
  if (!version.startsWith("link:")) return false;
  const folder = importer.split("/");
  const rest = version.slice(5).split("/");
  let ups = 0;
  while (rest[ups] === "..") ups++;
  const down = rest.slice(ups);
  if (ups === 0 || ups > folder.length || !folder.every(isFolderName) || !down.every(isFolderName)) return false;
  const target = [...folder.slice(0, folder.length - ups), ...down].join("/");
  return target !== "" && target !== importer && Object.hasOwn(importers, target);
}

/** The `importers` > importer > section > package maps whose `version` links to another importer, as pnpm writes a workspace link. */
function workspaceLinks(lockfile: unknown): ReadonlySet<unknown> {
  const accepted = new Set<unknown>();
  const importers = isMap(lockfile) ? lockfile["importers"] : undefined;
  if (!isMap(importers)) return accepted;
  for (const [importer, sections] of Object.entries(importers)) {
    for (const section of LINKED_SECTIONS) {
      const packages = isMap(sections) ? sections[section] : undefined;
      for (const entry of isMap(packages) ? Object.values(packages) : []) {
        const version = isMap(entry) ? entry["version"] : undefined;
        if (typeof version === "string" && linksImporter(version, importer, importers)) accepted.add(entry);
      }
    }
  }
  return accepted;
}

function walkLockfile(value: unknown, path: readonly string[], links: ReadonlySet<unknown>, problems: Problem[]): void {
  const here = path.join(".");
  if (typeof value === "string") {
    const found = stringProblem(value);
    if (found !== null) problems.push(problem("BOX_CI_LOCKFILE", `${here}: ${found}`, 1));
    return;
  }
  if (Array.isArray(value)) {
    (value as unknown[]).forEach((item, index) => {
      walkLockfile(item, [...path, String(index)], links, problems);
    });
    return;
  }
  if (typeof value !== "object" || value === null) return;
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const entry = [...path, key];
    const found = stringProblem(key) ?? (typeof item === "string" && !(key === "version" && links.has(value)) ? stringProblem(item) : null);
    if (found !== null) {
      problems.push(problem("BOX_CI_LOCKFILE", `${entry.join(".")}: ${found}`, 1));
      continue;
    }
    if (key === "resolution") {
      const keys = typeof item === "object" && item !== null && !Array.isArray(item) ? Object.keys(item) : [];
      const integrity = keys.length === 1 && keys[0] === "integrity" ? (item as Record<string, unknown>)["integrity"] : undefined;
      if (typeof integrity !== "string") problems.push(problem("BOX_CI_LOCKFILE", `${entry.join(".")}: resolution is not one registry integrity`, 1));
      continue;
    }
    if (typeof item !== "string") walkLockfile(item, entry, links, problems);
  }
}

/** The problems of the lockfile text: anything but plain YAML maps, lists and strings, a `file:`, or a `link:` leaving the repository.
 * A `link:` climbs with `..` only as an importer's dependency version that reaches another importer. */
export function lockfileProblems(text: string): Problem[] {
  const refused = [problem("BOX_CI_LOCKFILE", NOT_PLAIN, 1)];
  let value: unknown;
  try {
    const doc = parseDocument(text, { uniqueKeys: true, stringKeys: true });
    value = doc.toJS({ maxAliasCount: 0 });
    if (doc.errors.length > 0 || doc.warnings.length > 0 || doc.directives.docStart !== null) return refused;
    const found = { plain: true };
    visit(doc, {
      Node(_key, node) {
        if (isAlias(node) || (node as { anchor?: string }).anchor !== undefined || (node as { tag?: string }).tag !== undefined) found.plain = false;
      },
      Pair(_key, pair) {
        if (isScalar(pair.key) && pair.key.value === "<<") found.plain = false;
      },
    });
    if (!found.plain) return refused;
  } catch {
    return refused;
  }
  const problems: Problem[] = [];
  walkLockfile(value, [], workspaceLinks(value), problems);
  return problems;
}

const LINK_LIMIT = 40;

/** The folder segments `target` reaches from `folder`, going through the links of `links`; `null` when it leaves the tree. */
function resolveLink(folder: readonly string[], target: string, links: ReadonlyMap<string, string>): string[] | null {
  let resolved = [...folder];
  let pending = target.split("/");
  let replaced = 0;
  if (target === "" || target.startsWith("/")) return null;
  while (pending.length > 0) {
    const [segment = "", ...rest] = pending;
    pending = rest;
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (resolved.length === 0) return null;
      resolved = resolved.slice(0, -1);
      continue;
    }
    const through = links.get([...resolved, segment].join("/"));
    if (through === undefined) {
      resolved = [...resolved, segment];
      continue;
    }
    replaced++;
    if (replaced > LINK_LIMIT || through === "" || through.startsWith("/")) return null;
    pending = [...through.split("/"), ...pending];
  }
  return resolved;
}

export function treeLinkProblems(entries: readonly { path: string; target: string }[]): Problem[] {
  const links = new Map(entries.map((entry) => [entry.path, entry.target] as const));
  const problems: Problem[] = [];
  for (const { path, target } of entries) {
    const folder = path.split("/").slice(0, -1);
    if (resolveLink(folder, target, links) === null) problems.push(problem("BOX_CI_LINK", `${path} links outside the tree`, 1));
    if (lastSegment(path) === "node_modules") problems.push(problem("BOX_CI_LINK", `${path} is a link named node_modules`, 1));
  }
  return problems;
}

export function checkStatus(result: { code: number; timedOut: boolean }, check: BoxCheck): BoxStatus {
  const context = `factory-box/${check.id}`;
  if (result.timedOut) return { state: "failure", context, description: `timed out after ${String(check.timeoutMin)} min` };
  if (result.code === 0) return { state: "success", context, description: "passed" };
  if (result.code === 126) return { state: "error", context, description: "sandbox refused the check" };
  return { state: "failure", context, description: "failed" };
}

/** What a failed check leaves in the box: its last characters, and the start of its first failing lines. The commit chooses the output, so each part has a limit. */
const LOG_TAIL = 65536;
const LOG_FAILED = 100;
const LOG_LINE = 500;

/**
 * The text kept in the box for a check that did not pass (REQ-048): its exit, the lines that name a failed test, then its
 * last lines. The commit under check chooses this output, so terminal sequences and control characters are removed: a
 * person reads the file in a terminal. It stays in the box and is never posted: the repository is public.
 */
export function checkLog(check: BoxCheck, result: { code: number; timedOut: boolean; output: string }): string {
  const text = stripVTControlCharacters(result.output).replace(/(?![\n\t])[\p{Cc}\p{Cf}]/gu, "");
  const failed = [...new Set(text.split("\n").filter((line) => /^\s*(?:FAIL|×|✗)\s/u.test(line)).map((line) => line.slice(0, LOG_LINE)))];
  const cut = text.length > LOG_TAIL;
  return [
    `check ${check.id}: ${check.command}`,
    result.timedOut ? `timed out after ${String(check.timeoutMin)} min` : `exit ${String(result.code)}`,
    `--- failing lines (${String(failed.length)}${failed.length > LOG_FAILED ? `, the first ${String(LOG_FAILED)}` : ""})`,
    ...failed.slice(0, LOG_FAILED),
    cut ? "--- last lines (the start is cut)" : "--- output",
    text.slice(-LOG_TAIL),
  ].join("\n");
}

export function notNeededStatus(id: string, why: string): BoxStatus {
  return { state: "success", context: `factory-box/${id}`, description: `not needed: ${why}` };
}

/** The status of each check of `checks` that the scope does not start; none without a scope, so that every check runs. */
export function notNeededStatuses(read: { readonly scope: Scope } | { readonly problems: readonly Problem[] }, checks: readonly { readonly id: string }[]): ReadonlyMap<string, BoxStatus> {
  if ("problems" in read) return new Map();
  return new Map(
    checks.flatMap(({ id }) => {
      const { run, why } = scopeCheck(read.scope, id);
      return run ? [] : [[id, notNeededStatus(id, why)] as const];
    }),
  );
}

/** `states` are those of the checks that ran; `notNeeded` counts the others. */
export function gateStatus(states: readonly BoxState[], main: string, notNeeded = 0): BoxStatus {
  const context = "factory-box/gate";
  const failed = states.filter((state) => state !== "success").length;
  const rest = `${notNeeded > 0 ? `, ${String(notNeeded)} not needed` : ""} on main ${main.slice(0, 7)}`;
  if (failed === 0) return { state: "success", context, description: `${String(states.length)} checks passed${rest}` };
  return { state: "failure", context, description: `${String(failed)} of ${String(states.length)} checks failed${rest}` };
}

export function boxCheckOptions(work: string, check: BoxCheck, projectText: string) {
  return { root: work, timeoutMs: check.timeoutMin * 60000, hidden: ["/etc/factory-box/secrets"], noGit: true as const, projectText };
}
