import { fingerprintText } from "../gate/fingerprint.ts";
import { isAlias, isScalar, LineCounter, parse, parseDocument, Parser, visit } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export interface SupplyFile {
  readonly path: string;
  readonly text: string;
}

const ROOT_MANIFEST = "package.json";
const WORKSPACE = "pnpm-workspace.yaml";
const DEPENDENCY_KEYS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
const VERSION = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?`;
const EXACT = new RegExp(`^${VERSION}$`);
const ALIAS = new RegExp(String.raw`^npm:(?:@[^/@\s]+/)?[^/@\s]+@${VERSION}$`);
const PRINTED_LENGTH = 32;
const PINNED_ACTION = /^[\w.-]+\/[\w.-]+(?:\/[\w./-]+)?@[0-9a-fA-F]{40}$/;
const PINNED_IMAGE = /^docker:\/\/\S+@sha256:[0-9a-fA-F]{64}$/;
const VERSION_COMMENT = /^#.*v\d/;
const PLAIN_NAME = new RegExp(String.raw`^(?:@[A-Za-z0-9][\w.-]*/)?[A-Za-z0-9][\w.-]*(?:@${VERSION})?$`);
const HOOK = ".pnpmfile.cjs";
/** The accepted contents of the root pnpm hook file: a change of one needs a change here in the same diff. The first is that of REQ-042. */
const KNOWN_HOOKS: ReadonlySet<string> = new Set(["sha256:ccdb5d9669d87d936c833da4f7e208c2af5a276c5e1dad2c4fbcd31706bf5f54"]);
const MINIMUM_AGE = 4320;
/** The only settings accepted in each file. A new one is added here with a check of its value: a list of refused names always misses one. */
const WORKSPACE_SETTINGS = ["packages", "minimumReleaseAge", "minimumReleaseAgeExclude", "onlyBuiltDependencies"];
const MANIFEST_SETTINGS = ["overrides"];

type Values = Readonly<Record<string, unknown>>;

function asObject(value: unknown): Values | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Values) : undefined;
}

function jsonObject(text: string): Values | undefined {
  try {
    return asObject(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function at(path: string, code: string, message: string, line = 1): Problem {
  return { ...problem(code, message, line), path };
}

/** A tracked name on one line, so that it cannot forge a line of a text output. */
export function oneLine(text: string): string {
  return text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ");
}

function exact(specifier: string): boolean {
  return EXACT.test(specifier) || ALIAS.test(specifier) || specifier.startsWith("workspace:");
}

/** A specifier that is long or holds `:`, `/` or `@` can carry a credential, so it is never printed. */
function rangeMessage(name: string, specifier: unknown): string {
  const printed = typeof specifier === "string" && specifier.length <= PRINTED_LENGTH && !/[:/@]/.test(specifier);
  return `${name} ${printed ? `has ${JSON.stringify(specifier)}, which` : "has a specifier that"} is not an exact version`;
}

/** Every dependency and override of the manifests that is not an exact version. */
export function versionProblems(manifests: readonly SupplyFile[]): Problem[] {
  const problems: Problem[] = [];
  if (!manifests.some((manifest) => manifest.path === ROOT_MANIFEST)) {
    problems.push(at(ROOT_MANIFEST, "SUPPLY_FILE_INVALID", `the root ${ROOT_MANIFEST} is missing`));
  }
  for (const { path, text } of manifests) {
    const manifest = jsonObject(text);
    if (manifest === undefined) {
      problems.push(at(path, "SUPPLY_FILE_INVALID", "the file is not a JSON object"));
      continue;
    }
    const groups = [...DEPENDENCY_KEYS.map((key) => manifest[key]), asObject(manifest["pnpm"])?.["overrides"]];
    for (const group of groups) {
      for (const [name, specifier] of Object.entries(asObject(group) ?? {})) {
        if (typeof specifier !== "string" || !exact(specifier)) problems.push(at(path, "SUPPLY_VERSION_RANGE", rangeMessage(name, specifier)));
      }
    }
  }
  return problems;
}

interface Comment {
  readonly offset: number;
  readonly source: string;
}

/** The YAML comments of a token tree: a `#` inside a scalar is not one. */
function comments(token: unknown): Comment[] {
  if (typeof token !== "object" || token === null) return [];
  if ((token as { type?: unknown }).type === "comment") return [token as Comment];
  return Object.values(token).flatMap(comments);
}

/**
 * A character that is a line break, or invisible, for one YAML parser and not for another: pnpm starts a line at a lone `\r`,
 * where the parser used here goes on with the comment. U+0085 is a control character too.
 */
const AMBIGUOUS = /[^\P{Cc}\n\t\r]|\r(?!\n)|[\u2028\u2029\uFEFF]/u;

/** The refusal of a text that this check and another parser could read in two ways, before any parse. */
function ambiguousText({ path, text }: SupplyFile): Problem | undefined {
  const found = AMBIGUOUS.exec(text);
  if (found === null) return undefined;
  const code = found[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, "0");
  const line = text.slice(0, found.index).split("\n").length;
  return at(path, "SUPPLY_FILE_INVALID", `the line holds the character U+${code}, which YAML parsers read in different ways: remove it`, line);
}

function unpinnedActions({ path, text }: SupplyFile): Problem[] {
  const ambiguous = ambiguousText({ path, text });
  if (ambiguous !== undefined) return [ambiguous];
  const invalid = [at(path, "SUPPLY_FILE_INVALID", "the file is not YAML")];
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter });
  if (document.errors.length > 0) return invalid;
  const found = comments([...new Parser().parse(text)]);
  const resolved = (node: unknown): unknown => (isAlias(node) ? node.resolve(document) : node);
  const problems: Problem[] = [];
  visit(document, {
    Pair(_key, pair) {
      const key = resolved(pair.key);
      if (!isScalar(key) || key.value !== "uses") return;
      const written = (pair.value ?? pair.key) as { range?: readonly [number, number, number] };
      const [start, end] = written.range ?? [0, 0];
      const line = lineCounter.linePos(start).line;
      const node = resolved(pair.value);
      const value = isScalar(node) && typeof node.value === "string" ? node.value : "";
      if (value.startsWith("./") || PINNED_IMAGE.test(value)) return;
      const versioned = found.some((comment) => comment.offset >= end && lineCounter.linePos(comment.offset).line === line && VERSION_COMMENT.test(comment.source));
      if (PINNED_ACTION.test(value) && versioned) return;
      problems.push(at(path, "SUPPLY_USES_UNPINNED", "`uses:` is not pinned to a full commit sha with its version comment, or to an image digest", line));
    },
  });
  return problems;
}

/** Every `uses:` of the workflows and actions that is not pinned. */
export function usesProblems(files: readonly SupplyFile[]): Problem[] {
  return files.flatMap(unpinnedActions);
}

function keyLine(text: string, key: string): number {
  const found = text.split("\n").findIndex((line) => line.trimStart().replace(/^["']/, "").startsWith(key));
  return found < 0 ? 1 : found + 1;
}

function workspaceSettings(text: string): Values | undefined {
  try {
    // Merge keys are not applied: `<<` is a key like another, and it is refused.
    const value: unknown = parse(text, { logLevel: "error" });
    return value === null ? {} : asObject(value);
  } catch {
    return undefined;
  }
}

function builtProblem(built: unknown): string | undefined {
  if (!Array.isArray(built) || !built.every((item) => typeof item === "string")) return "onlyBuiltDependencies must be a list of package names";
  return built.some((item) => item.includes("*")) ? "onlyBuiltDependencies must name each package, without `*`" : undefined;
}

/** The refusal of a key that is not a known setting: `__proto__`, `<<` and `${VAR-default}`, which hide a setting, are such keys too. */
function unknownSetting(key: string, prefix: string, settings: readonly string[]): string {
  const shown = /^[A-Za-z_]+$/.test(key) ? `${prefix}${key}` : "a key that is not the plain name of a setting";
  return `${shown} is not allowed: the accepted keys are ${settings.map((name) => prefix + name).join(", ")}`;
}

/** The install settings of the workspace file and the root manifest that weaken or move the baseline. */
export function installSettingProblems(input: { readonly workspaceText: string; readonly manifestText: string }): Problem[] {
  const problems: Problem[] = [];
  const refuse = (path: string, text: string, key: string, message: string): void => {
    problems.push(at(path, "SUPPLY_SETTING", message, keyLine(text, key)));
  };
  const ambiguous = ambiguousText({ path: WORKSPACE, text: input.workspaceText });
  const workspace = workspaceSettings(input.workspaceText);
  if (ambiguous !== undefined) problems.push(ambiguous);
  else if (workspace === undefined) problems.push(at(WORKSPACE, "SUPPLY_FILE_INVALID", "the file is not a YAML mapping"));
  else {
    const inWorkspace = (key: string, message: string): void => {
      refuse(WORKSPACE, input.workspaceText, key, message);
    };
    const age = workspace["minimumReleaseAge"];
    if (typeof age !== "number" || !Number.isInteger(age) || age < MINIMUM_AGE) {
      inWorkspace("minimumReleaseAge", `minimumReleaseAge must be a whole number of at least ${String(MINIMUM_AGE)}`);
    }
    const built = builtProblem(workspace["onlyBuiltDependencies"]);
    if (built !== undefined) inWorkspace("onlyBuiltDependencies", built);
    for (const key of Object.keys(workspace).filter((name) => !WORKSPACE_SETTINGS.includes(name))) {
      inWorkspace(key, key === "overrides" ? "overrides belong in pnpm.overrides of the root package.json" : unknownSetting(key, "", WORKSPACE_SETTINGS));
    }
    // An allow-list: pnpm reads a pattern here, and `!name` is every package but that one.
    const excluded = Object.hasOwn(workspace, "minimumReleaseAgeExclude") ? workspace["minimumReleaseAgeExclude"] : [];
    if (!Array.isArray(excluded) || !excluded.every((item) => typeof item === "string" && PLAIN_NAME.test(item))) {
      inWorkspace("minimumReleaseAgeExclude", "minimumReleaseAgeExclude must be a list of plain package names, each with one exact version at most");
    }
  }
  const manifest = jsonObject(input.manifestText) ?? {};
  const pnpm = asObject(manifest["pnpm"]) ?? {};
  const inManifest = (key: string, message: string): void => {
    refuse(ROOT_MANIFEST, input.manifestText, key, message);
  };
  for (const key of Object.keys(pnpm).filter((name) => !MANIFEST_SETTINGS.includes(name))) inManifest(key, unknownSetting(key, "pnpm.", MANIFEST_SETTINGS));
  if (Object.hasOwn(manifest, "resolutions")) inManifest("resolutions", "resolutions is not allowed: overrides belong in pnpm.overrides");
  return problems;
}

/** A tracked `.npmrc` is refused as a whole: its settings are not read. */
export function npmrcProblems(paths: readonly string[]): Problem[] {
  return paths.map((path) => at(path, "SUPPLY_SETTING", "a tracked .npmrc is refused: put install settings in pnpm-workspace.yaml"));
}

/** A tracked `package.yaml` or `package.json5` is refused: pnpm reads it when there is no `package.json` beside it. */
export function otherManifestProblems(paths: readonly string[]): Problem[] {
  return paths.map((path) => at(path, "SUPPLY_FILE_INVALID", `the check reads ${ROOT_MANIFEST} only: write the manifest in that file`));
}

/** A pnpm hook file can change any setting at install time, so only the root one is accepted, with a known content. */
export function hookProblems(files: readonly SupplyFile[]): Problem[] {
  return files.filter(({ path, text }) => path !== HOOK || !KNOWN_HOOKS.has(fingerprintText(text))).map(({ path }) => at(path, "SUPPLY_SETTING", `only the root ${HOOK} is accepted, with a known content: review it, then change its hash in KNOWN_HOOKS (check/supply-chain.ts)`));
}

export type SupplyKind = "manifest" | "otherManifest" | "uses" | "workspace" | "npmrc" | "hook";

/** Which of the checks reads the tracked file at `path`, if any. */
export function supplyKind(path: string): SupplyKind | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1);
  // Node loads a hook from a folder too: `.pnpmfile.cjs/index.js`.
  if (path.split("/").some((part) => /^\.pnpmfile\./i.test(part))) return "hook";
  if (path === WORKSPACE) return "workspace";
  if (name === ROOT_MANIFEST) return "manifest";
  if (/^package\.(?:yaml|json5)$/i.test(name)) return "otherManifest";
  // A Mac opens a file whatever the case of its name.
  if (name.toLowerCase() === ".npmrc") return "npmrc";
  if (name === "action.yml" || name === "action.yaml" || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) return "uses";
  return undefined;
}
