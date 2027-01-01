import { scryptSync } from "node:crypto";
import { parse } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export const SECRET_ALLOW_FILE = ".factory/security/secret-scan-allow.yaml";

/** `PRIVATE KEY` header, then its header lines (`Proc-Type:`, `Version:`), then its body; each line break may be escaped, once or more. */
const PRIVATE_KEY =
  /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----(?:(?:\s|\\+[nr])+[A-Za-z][A-Za-z0-9-]{0,40}:[^\r\n\\]{0,200}(?=[\r\n\\])){0,10}(?:[A-Za-z0-9+/=\s]|\\+[nr]){40,}(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----)?/g;

/**
 * The password of a database URL written as a TypeScript expression with a quoted default, `${process.env.PW ?? "..."}`, up to
 * its last `@`. The user may be such an expression too. Each part has a bound, so that a long text cannot make the search slow.
 */
const QUOTED_DEFAULT = String.raw`(?:[^\s:@/"$]|\$(?!\{)|\$\{[^}]{0,200}\}){0,100}:[^\s"@/]{0,64}?\$\{[^}]{0,200}?(?:\?\?|\|\|)[\s(]{0,20}(?<quote>\\{0,4}["'\x60])(?:(?!\k<quote>)[^\r\n]){3,256}\k<quote>[^}]{0,200}\}[^\s"/]{0,256}`;

/** A password written as it is. It may hold a raw `/`, unless the text before it is a port: then an `@` further on is in the path. */
const PLAIN_PASSWORD = String.raw`[^\s:@/"]*:(?<password>[^\s/"]{3,}|(?!\d{1,5}[/,])[^\s"@]{3,256})`;

const DATABASE_SCHEME = String.raw`(?:(?:postgres(?:ql)?|mysql|mariadb)(?:\+\w+)?|mongodb(?:\+srv)?|rediss?):\/\/`;

export const SECRET_PATTERNS: readonly { readonly id: string; readonly regex: RegExp }[] = [
  { id: "private-key", regex: PRIVATE_KEY },
  { id: "github-token", regex: /gh[pousr]_[A-Za-z0-9]{36,255}/g },
  { id: "github-fine-grained-token", regex: /github_pat_[A-Za-z0-9_]{22,255}/g },
  { id: "anthropic-key", regex: /sk-ant-[A-Za-z0-9]+-[A-Za-z0-9_-]{32,}/g },
  { id: "google-api-key", regex: /AIza[A-Za-z0-9_-]{35}/g },
  { id: "google-oauth-secret", regex: /GOCSPX-[A-Za-z0-9_-]{28}/g },
  { id: "aws-access-key", regex: /(?:AKIA|ASIA)[A-Z2-7]{16}/g },
  { id: "npm-token", regex: /npm_[A-Za-z0-9]{36}/g },
  { id: "database-url", regex: new RegExp(`${DATABASE_SCHEME}(?:${QUOTED_DEFAULT}|${PLAIN_PASSWORD})@`, "g") },
];

export const SECRET_VARIABLES: readonly string[] = [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_ENTERPRISE_TOKEN",
  "GITHUB_ENTERPRISE_TOKEN",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
];

/** A `${...}` is a name, a path or a call, with an error message or an empty default at most: a default value (`:-`, `-`, `=`) is a password. */
const PLACEHOLDER = /^(?:\$[A-Za-z_][A-Za-z0-9_]*|\$\{[A-Za-z_][\w.()[\]]*(?::?\?[^}]*|:?[-=]|\|\|'')?\}|<[^>]*>|\{[^}]*\})$/;
const KNOWN_MINIMUM = 16;

const FINGERPRINT_SALT = "factory:secret-scan-allow:1";
const fingerprints = new Map<string, string>();

/**
 * `scrypt:<hex>` of a found secret, with `\r\n` replaced by `\n`. A slow hash, since a secret may be a short password; the
 * salt is fixed, so that an allow entry holds on every computer. It is shown by `--json` only and never goes in a record.
 */
export function secretFingerprint(secret: string): string {
  const text = secret.replace(/\r\n/g, "\n");
  const known = fingerprints.get(text);
  if (known !== undefined) return known;
  const made = `scrypt:${scryptSync(text, FINGERPRINT_SALT, 32).toString("hex")}`;
  fingerprints.set(text, made);
  return made;
}

export interface SecretRules {
  readonly known: readonly { readonly name: string; readonly value: string }[];
  readonly allowed: ReadonlySet<string>;
}

export interface SecretInput {
  /** A repository path when `file` is true, else a label. */
  readonly name: string;
  readonly file: boolean;
  /** The number of the first line of `text`. */
  readonly line: number;
  readonly text: string;
}

export interface SecretFinding {
  readonly detector: string;
  readonly kind: "pattern" | "variable";
  readonly fingerprint: string;
  readonly name: string;
  readonly file: boolean;
  readonly line: number;
}

function allowFault(message: string): Problem {
  return { ...problem("SECRET_ALLOW_INVALID", `${SECRET_ALLOW_FILE}: ${message}`, 1), path: SECRET_ALLOW_FILE };
}

function isMap(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

const ENTRY_KEYS: readonly { readonly key: string; readonly valid: (value: unknown) => boolean; readonly expected: string }[] = [
  { key: "fingerprint", valid: (value) => typeof value === "string" && /^scrypt:[0-9a-f]{64}$/.test(value), expected: "`scrypt:` and 64 lower-case hex digits; to renew an old `sha256:` entry, remove it, run `fx check secrets --json` and copy the `fingerprint` it gives" },
  { key: "reason", valid: (value) => typeof value === "string" && value.trim().length >= 10, expected: "at least 10 characters" },
  { key: "expires", valid: isDay, expected: "a real day, YYYY-MM-DD" },
];

function allowList(allowText: string, today: string, known: SecretRules["known"]): { readonly allowed: Set<string>; readonly problems: Problem[] } {
  const allowed = new Set<string>();
  const problems: Problem[] = [];
  let document: unknown;
  try {
    document = parse(allowText, { logLevel: "error" });
  } catch {
    // The parser's message quotes the file, which may hold a secret.
    return { allowed, problems: [allowFault("the file is not valid YAML")] };
  }
  if (!isMap(document)) return { allowed, problems: [allowFault("the file must hold `format` and `allow`")] };
  if (Object.keys(document).some((key) => key !== "format" && key !== "allow")) problems.push(allowFault("only the keys `format` and `allow` are known"));
  if (document["format"] !== 1) problems.push(allowFault("`format` must be 1"));
  const entries = document["allow"];
  if (!Array.isArray(entries)) return { allowed, problems: [...problems, allowFault("`allow` must be a list")] };
  entries.forEach((entry: unknown, index) => {
    const named = `entry ${String(index + 1)}`;
    if (!isMap(entry)) {
      problems.push(allowFault(`${named} must be a map`));
      return;
    }
    for (const key of Object.keys(entry).filter((item) => !ENTRY_KEYS.some((known) => known.key === item))) {
      // A secret may be written where a key goes.
      const shown = maskSecrets(key, { known, allowed: new Set() }).text;
      problems.push(allowFault(`${named}: unknown key \`${shown}\``));
    }
    for (const { key, valid, expected } of ENTRY_KEYS) {
      if (!valid(entry[key])) problems.push(allowFault(`${named}: \`${key}\` must be ${expected}`));
    }
    const { fingerprint, expires } = entry;
    if (typeof fingerprint === "string" && isDay(expires) && expires >= today) allowed.add(fingerprint);
  });
  return { allowed, problems };
}

export function secretRules(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly allowText: string | undefined;
  readonly today: string;
}): { readonly rules: SecretRules } | { readonly problems: readonly Problem[] } {
  const known = SECRET_VARIABLES.flatMap((name) => {
    const value = input.env[name] ?? "";
    if (value.length < KNOWN_MINIMUM) return [];
    return [...new Set([value, JSON.stringify(value).slice(1, -1)])].map((form) => ({ name, value: form }));
  });
  if (input.allowText === undefined) return { rules: { known, allowed: new Set() } };
  const { allowed, problems } = allowList(input.allowText, input.today, known);
  return problems.length > 0 ? { problems } : { rules: { known, allowed } };
}

/** The place of a secret in a text. */
export interface SecretMatch {
  readonly start: number;
  readonly end: number;
  readonly detector: string;
  readonly kind: SecretFinding["kind"];
}

function overlaps(a: SecretMatch, b: SecretMatch): boolean {
  return a.start < b.end && b.start < a.end;
}

export function byPosition(a: SecretMatch, b: SecretMatch): number {
  return a.start - b.start || b.end - a.end;
}

function matchOf(start: number, length: number, detector: string, kind: SecretMatch["kind"]): SecretMatch {
  return { start, end: start + length, detector, kind };
}

/** `text` without the white space and the escaped line breaks at its end. A loop: a regular expression for this is quadratic. */
function withoutEndBreaks(text: string): string {
  let end = text.length;
  for (;;) {
    if (/\s/.test(text.charAt(end - 1))) end -= 1;
    else if (/^\\[nr]$/.test(text.slice(Math.max(end - 2, 0), end))) {
      end -= 2;
      while (text.charAt(end - 1) === "\\") end -= 1;
    } else return text.slice(0, end);
  }
}

/** The slow hash is made only when there is an allow entry to compare it with. */
function isAllowed(text: string, match: SecretMatch, rules: SecretRules): boolean {
  return rules.allowed.size > 0 && rules.allowed.has(secretFingerprint(text.slice(match.start, match.end)));
}

/** Every secret of `text` that must be masked, by position. */
export function secretMatches(text: string, rules: SecretRules): SecretMatch[] {
  const values: SecretMatch[] = [];
  for (const { name, value } of rules.known) {
    for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + value.length)) values.push(matchOf(at, value.length, name, "variable"));
  }
  const known: SecretMatch[] = [];
  for (const match of values.sort(byPosition)) {
    if (!known.some((kept) => kept.start <= match.start && match.end <= kept.end)) known.push(match);
  }
  const patterns: SecretMatch[] = [];
  for (const { id, regex } of SECRET_PATTERNS) {
    for (const found of text.matchAll(regex)) {
      if (id === "database-url" && PLACEHOLDER.test(found.groups?.["password"] ?? "")) continue;
      // A key body without its footer may end in white space, which is not part of the key.
      const { length } = id === "private-key" ? withoutEndBreaks(found[0]) : found[0];
      patterns.push(matchOf(found.index, length, id, "pattern"));
    }
  }
  // A pattern match that a known value overlaps is not a finding, but its text must still be masked.
  return [...known, ...patterns.filter((match) => known.some((value) => overlaps(value, match)) || !isAllowed(text, match, rules))].sort(byPosition);
}

function reported(found: readonly SecretMatch[]): SecretMatch[] {
  const known = found.filter((match) => match.kind === "variable");
  return found.filter((match) => match.kind === "variable" || !known.some((value) => overlaps(value, match)));
}

/** The findings of `found`, the matches of the text of `input`. */
export function findingsIn(input: SecretInput, found: readonly SecretMatch[]): SecretFinding[] {
  return reported(found).map(({ start, end, detector, kind }) => ({
    detector,
    kind,
    fingerprint: secretFingerprint(input.text.slice(start, end)),
    name: input.name,
    file: input.file,
    line: input.line + input.text.slice(0, start).split("\n").length - 1,
  }));
}

export function findSecrets(inputs: readonly SecretInput[], rules: SecretRules): SecretFinding[] {
  return inputs.flatMap((input) => findingsIn(input, secretMatches(input.text, rules)));
}

/** `text` with a mask in the place of each match of `found`, which are by position. */
export function maskedText(text: string, found: readonly SecretMatch[]): string {
  const spans: { start: number; end: number; detector: string; kind: SecretMatch["kind"] }[] = [];
  for (const match of found) {
    const last = spans.at(-1);
    if (last === undefined || match.start >= last.end) {
      spans.push({ ...match });
      continue;
    }
    last.end = Math.max(last.end, match.end);
    if (last.kind === "pattern" && match.kind === "variable") {
      last.detector = match.detector;
      last.kind = match.kind;
    }
  }
  let masked = "";
  let done = 0;
  for (const span of spans) {
    masked += `${text.slice(done, span.start)}[masked:${span.detector}]`;
    done = span.end;
  }
  return masked + text.slice(done);
}

export function maskSecrets(text: string, rules: SecretRules): { readonly text: string; readonly findings: SecretFinding[] } {
  const found = secretMatches(text, rules);
  return { text: maskedText(text, found), findings: findingsIn({ name: "text", file: false, line: 1, text }, found) };
}

/** The text of `maskSecrets` alone, without the slow hash that each finding carries. */
export function withoutSecrets(text: string, rules: SecretRules): string {
  return maskedText(text, secretMatches(text, rules));
}

/** A path of a `+++` line, without git's quoting and `b/` prefix. */
export function diffPath(named: string): string {
  const bare = named.replace(/\t$/, "");
  const escapes: Readonly<Record<string, string>> = { t: "\t", n: "\n", r: "\r" };
  const unquoted = bare.startsWith('"')
    ? bare.slice(1, -1).replace(/\\([0-7]{3}|.)/g, (_, code: string) => (code.length === 3 ? String.fromCharCode(Number.parseInt(code, 8)) : (escapes[code] ?? code)))
    : bare;
  return unquoted.replace(/^b\//, "");
}

/** The added lines of a unified diff, one input per run of consecutive ones. */
export function diffInputs(diff: string): SecretInput[] {
  const inputs: SecretInput[] = [];
  let path = "";
  let oldLeft = 0;
  let newLeft = 0;
  let line = 0;
  let run: string[] = [];
  const close = (): void => {
    if (run.length > 0) inputs.push({ name: path, file: true, line: line - run.length, text: run.join("\n") });
    run = [];
  };
  for (const row of diff.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      if (row.startsWith("\\")) continue;
      if (row.startsWith("+")) {
        run.push(row.slice(1));
        line += 1;
        newLeft -= 1;
        continue;
      }
      close();
      if (row.startsWith("-")) oldLeft -= 1;
      else {
        oldLeft -= 1;
        newLeft -= 1;
        line += 1;
      }
      continue;
    }
    close();
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (hunk !== null) {
      oldLeft = Number(hunk[1] ?? 1);
      line = Number(hunk[2]);
      newLeft = Number(hunk[3] ?? 1);
    } else if (row.startsWith("+++ ")) path = diffPath(row.slice(4));
  }
  close();
  return inputs;
}

/** The lines of `work` that `tip` lacks, one input per run of consecutive ones; all of them without a `tip`. */
export function newLineInputs(name: string, work: string, tip: string | undefined): SecretInput[] {
  if (tip === undefined) return [{ name, file: true, line: 1, text: work }];
  const held = new Set(tip.split("\n"));
  const inputs: SecretInput[] = [];
  let run: string[] = [];
  const lines = work.split("\n");
  lines.forEach((text, index) => {
    const added = !held.has(text);
    if (added) run.push(text);
    if (run.length > 0 && (!added || index === lines.length - 1)) {
      inputs.push({ name, file: true, line: index + (added ? 2 : 1) - run.length, text: run.join("\n") });
      run = [];
    }
  });
  return inputs;
}

/** One problem per finding, without its fingerprint: a message may end in a committed record or a public log. */
export function secretProblems(findings: readonly SecretFinding[]): Problem[] {
  return findings.map(({ detector, kind, name, file, line }) => {
    const what = kind === "pattern" ? `pattern ${detector}` : `the value of ${detector}`;
    return { ...problem("SECRET_FOUND", `${name} holds a secret: ${what}`, line), ...(file ? { path: name } : {}) };
  });
}
