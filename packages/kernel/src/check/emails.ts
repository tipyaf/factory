import { basename, dirname } from "node:path";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { diffInputs } from "./secrets.ts";

const MASK = "***@***";

// Constants with no file of exceptions: the box runs the kernel of `main`, so a change of the list comes from `main`.
const ACCEPTED_ADDRESSES: ReadonlySet<string> = new Set(["noreply@github.com", "noreply@anthropic.com", "support@github.com", "git@github.com"]);
const ACCEPTED_DOMAINS: ReadonlySet<string> = new Set(["users.noreply.github.com", "example.com", "example.org", "example.net", "localhost"]);
const ACCEPTED_ENDINGS: readonly string[] = [".example.com", ".example.org", ".example.net", ".example", ".test", ".invalid", ".localhost", ".service"];

const LOCAL_CHARACTER = /^[A-Za-z0-9._%+-]$/;
const DOMAIN = /(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/y;
const PACKAGE_VERSION = /^\d+\.\d+\./;

interface Span {
  readonly start: number;
  readonly end: number;
  readonly address: string;
}

/** Read from each `@` outwards: one expression over the whole text is quadratic on a long line. */
function spans(text: string): Span[] {
  const found: Span[] = [];
  let done = 0;
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    let start = at;
    while (start > done && LOCAL_CHARACTER.test(text.charAt(start - 1))) start -= 1;
    DOMAIN.lastIndex = at + 1;
    const domain = DOMAIN.exec(text)?.[0];
    if (start === at || domain === undefined) continue;
    done = at + 1 + domain.length;
    if (!PACKAGE_VERSION.test(domain)) found.push({ start, end: done, address: text.slice(start, done) });
  }
  return found;
}

export function addressesIn(text: string): { readonly address: string; readonly line: number }[] {
  let line = 1;
  let done = 0;
  return spans(text).map(({ start, address }) => {
    line += text.slice(done, start).split("\n").length - 1;
    done = start;
    return { address, line };
  });
}

export function isAcceptedAddress(address: string): boolean {
  const whole = address.toLowerCase();
  const domain = whole.slice(whole.lastIndexOf("@") + 1);
  return ACCEPTED_ADDRESSES.has(whole) || ACCEPTED_DOMAINS.has(domain) || ACCEPTED_ENDINGS.some((ending) => domain.endsWith(ending));
}

export function isAcceptedIdentity(email: string | undefined): boolean {
  if (email === undefined) return false;
  const at = email.indexOf("@");
  return at > 0 && at === email.lastIndexOf("@") && isAcceptedAddress(email);
}

export function maskAddresses(text: string): string {
  let masked = "";
  let done = 0;
  for (const { start, end, address } of spans(text)) {
    if (isAcceptedAddress(address)) continue;
    masked += text.slice(done, start) + MASK;
    done = end;
  }
  return masked + text.slice(done);
}

export type Who = "author" | "committer";

/** `commit` is a short sha, or `staged`. */
export function identityProblems(commit: string, who: Who, email: string | undefined): Problem[] {
  if (isAcceptedIdentity(email)) return [];
  const message = `${commit}: the ${who} address ${MASK} is not an accepted address; correct it with \`git config user.email "<id>+<name>@users.noreply.github.com"\` and \`git commit --amend --reset-author\``;
  return [problem("EMAIL_IDENTITY", message, 1)];
}

/** The problems of the identities git would give the next commit; an unreadable one is `undefined`. */
export function nextIdentityProblems(emails: Readonly<Record<Who, string | undefined>>): Problem[] {
  return (["author", "committer"] as const)
    .filter((who) => !isAcceptedIdentity(emails[who]))
    .map((who) => {
      const message = `the ${who} address of git is private or missing; correct it with \`git config user.email "<id>+<name>@users.noreply.github.com"\` (and remove any \`${who}.email\` setting)`;
      return problem("EMAIL_IDENTITY", message, 1);
    });
}

/** `rev-parse` answers `^<sha>` for an excluded revision, which names no commit to scan. */
export function isCommitSha(answer: string): boolean {
  return /^[0-9a-f]+$/.test(answer);
}

/** Whether git walks from a commit to the parents its object names; a shallow boundary or a graft does not. */
export function followsObject(raw: string, walked: readonly string[]): boolean {
  const blank = raw.indexOf("\n\n");
  const header = blank < 0 ? raw : raw.slice(0, blank);
  const named = header.split("\n").filter((row) => row.startsWith("parent ")).map((row) => row.slice("parent ".length));
  return named.join(" ") === walked.join(" ");
}

export function scanFailed(what: string, code: number): Problem {
  return problem("EMAIL_SCAN_FAILED", `${what} could not be read: git ended with code ${String(code)}`, 1);
}

/** One problem per line of `text` that holds a refused address; `place` names a line, without quoting it. */
function textProblems(text: string, place: (line: number) => string): Problem[] {
  const lines = new Set(addressesIn(text).filter(({ address }) => !isAcceptedAddress(address)).map(({ line }) => line));
  return [...lines].map((line) => problem("EMAIL_FOUND", `${place(line)} holds ${MASK}`, line));
}

export interface AddedLine {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

function linesOfDiff(diff: string): AddedLine[] {
  return diffInputs(diff).flatMap((input) => input.text.split("\n").map((text, index) => ({ path: input.name, line: input.line + index, text })));
}

/** The lines that every diff adds: of a merge, one diff per parent, so that what a parent holds is not judged. */
export function addedByEvery(diffs: readonly string[]): AddedLine[] {
  const [first = [], ...others] = diffs.map(linesOfDiff);
  const key = ({ path, line }: AddedLine): string => `${path}\0${String(line)}`;
  const held = others.map((lines) => new Set(lines.map(key)));
  return first.filter((added) => held.every((keys) => keys.has(key(added))));
}

export function lineProblems(commit: string, lines: readonly AddedLine[]): Problem[] {
  return lines.flatMap(({ path, line, text }) => {
    const shown = maskAddresses(path);
    return textProblems(text, () => `${commit}: ${shown}:${String(line)}`).map((item) => ({ ...item, path: shown, line }));
  });
}

interface Signature {
  readonly name: string;
  readonly email: string | undefined;
}

/** `Name <address>`, then whatever follows: of a commit header or of `git var`. */
export function signature(text: string): Signature {
  const open = text.lastIndexOf("<");
  const close = text.lastIndexOf(">");
  if (open < 0 || close < open) return { name: text, email: undefined };
  return { name: text.slice(0, open).trim(), email: text.slice(open + 1, close) };
}

/** The problems of the identities, names and message of a raw commit object. */
export function commitProblems(commit: string, raw: string): Problem[] {
  const blank = raw.indexOf("\n\n");
  const headers = (blank < 0 ? raw : raw.slice(0, blank)).split("\n");
  const problems = (["author", "committer"] as const).flatMap((who) => {
    const { name, email } = signature(headers.find((row) => row.startsWith(`${who} `))?.slice(who.length + 1) ?? "");
    return [...identityProblems(commit, who, email), ...textProblems(name, () => `${commit}: ${who} name`)];
  });
  const message = blank < 0 ? "" : raw.slice(blank + 2);
  return [...problems, ...textProblems(message, (line) => `${commit}: commit message line ${String(line)}`)];
}

/** Only a linked worktree has its own git folder; a common folder not named `.git` does not say where the main checkout is. */
export function mainCheckoutFolder(root: string, gitDir: string, commonDir: string): string {
  return gitDir !== commonDir && basename(commonDir) === ".git" ? dirname(commonDir) : root;
}
