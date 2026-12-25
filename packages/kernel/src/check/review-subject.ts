import { problem } from "../spec/common.ts";
import { findHeadings, type Problem } from "../spec/read.ts";
import type { Change, ScopeFile } from "./check-scope.ts";
import type { ChangedLine, ChangedLines } from "./review-verdict.ts";
import type { Envelope, Review, ReviewFile } from "./review-shape.ts";

const STATE_RECORD = /^\.factory\/state\/[^/]+\.jsonl$/;
const STORY_FILE = /^\.factory\/requests\/(REQ-\d+)\/stories\/(S-\d+)\.md$/;
const CRITERION = /^(AC-\d+)\b/;
const VARIABLE = /\{\{([^{}]*)\}\}/g;

export interface Versions {
  readonly base: string | undefined;
  readonly head: string | undefined;
}

/** The kind and the change of each changed file; what the table of the scope does not name is code. */
export function reviewFiles(changes: readonly Change[], scope: readonly ScopeFile[]): ReviewFile[] {
  const kinds = new Map(scope.map((file) => [file.path, file.kind]));
  return changes.map(({ path, oldMode, newMode }) => {
    const plain = [oldMode, newMode].every((mode) => mode === undefined || mode === "100644");
    const scoped = kinds.get(path) ?? "code";
    const kind = STATE_RECORD.test(path) && plain ? "record" : scoped === "code" ? "code" : "document";
    return { path, kind, change: oldMode === undefined ? "added" : newMode === undefined ? "deleted" : "modified" };
  });
}

/** The text of each criterion of a story, by `AC-<n>`. */
function criteria(text: string | undefined): Map<string, string> {
  const lines = (text ?? "").split(/\r?\n/);
  const headings = findHeadings(lines, 0);
  const found = new Map<string, string>();
  let inside = false;
  headings.forEach((heading, index) => {
    if (heading.level <= 2) inside = heading.text === "Acceptance criteria";
    const name = CRITERION.exec(heading.text)?.[1];
    if (!inside || heading.level !== 3 || name === undefined) return;
    const next = headings.slice(index + 1).find((later) => later.level <= 3);
    const block = lines.slice(heading.line - 1, next === undefined ? lines.length : next.line - 1).join("\n");
    found.set(name, `${found.get(name) ?? ""}${block.trimEnd()}\n`);
  });
  return found;
}

/** The criteria whose text the change moves, then the test files it adds or modifies, within the files to cover. */
export function testTargets({ stories, files }: { readonly stories: ReadonlyMap<string, Versions>; readonly files: readonly ReviewFile[] }): string[] {
  const covered = files.filter((file) => file.kind !== "record");
  const changed = covered.flatMap(({ path }) => {
    const [, request, story] = STORY_FILE.exec(path) ?? [];
    const versions = stories.get(path);
    if (request === undefined || story === undefined || versions === undefined) return [];
    const before = criteria(versions.base);
    return [...criteria(versions.head)].filter(([name, text]) => before.get(name) !== text).map(([name]) => `${request}/${story}/${name}`);
  });
  const tests = covered
    .filter((file) => file.path.slice(file.path.lastIndexOf("/") + 1).includes(".test.") && file.change !== "deleted")
    .map((file) => file.path);
  return [...changed, ...tests];
}

export const isStory = (path: string): boolean => STORY_FILE.test(path);

/** The review text with its variables replaced; `REVIEW_TEXT` for a name that is none of them. */
export function renderPrompt(text: string, envelope: Envelope): { readonly prompt: string } | { readonly problems: readonly Problem[] } {
  const values: Readonly<Record<string, string>> = {
    PR: envelope.pr === null ? "trial" : String(envelope.pr),
    ROUND: String(envelope.round),
    HEAD: envelope.head,
    BASE: envelope.merge_base,
    KIND: envelope.review_kind,
    FILES: String(envelope.files_to_cover.length),
    MINUTES: envelope.limit_minutes === null ? "no limit" : String(envelope.limit_minutes),
  };
  const unknown = [...text.matchAll(VARIABLE)].map((match) => match[1] ?? "").filter((name) => !Object.hasOwn(values, name));
  if (unknown.length > 0) {
    return { problems: [...new Set(unknown)].map((name) => problem("REVIEW_TEXT", `the review text has the unknown variable {{${name}}}`, 1)) };
  }
  return { prompt: text.replace(VARIABLE, (_whole, name: string) => values[name] ?? "") };
}

/** An incomplete review to start from: nothing in it that a reviewer could leave in place. */
export function startReview(filesToCover: readonly string[], round: number): Review {
  return {
    ...(round > 1 ? { rechecks: [], missed_low: [] } : {}),
    format: 1,
    summary: "",
    guarantees: [],
    files: filesToCover.map((path) => ({ path, read: "not_reviewed", why: "not read yet" })),
    findings: [],
    test_proofs: [],
    claims: [],
    not_verified: [],
  };
}

/** The lines that the unified diff of one file adds and removes, with their numbers. */
export function hunkLines(diff: string): ChangedLines {
  const added: ChangedLine[] = [];
  const removed: ChangedLine[] = [];
  let [before, after] = [0, 0];
  let inside = false;
  for (const line of diff.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk !== null) {
      [before, after] = [Number(hunk[1]), Number(hunk[2])];
      inside = true;
    } else if (line.startsWith("diff --git ")) inside = false;
    else if (!inside) continue;
    else if (line.startsWith("+")) added.push({ line: after++, text: line.slice(1) });
    else if (line.startsWith("-")) removed.push({ line: before++, text: line.slice(1) });
    else if (line === "" || line.startsWith(" ")) [before, after] = [before + 1, after + 1];
  }
  return { added, removed };
}

/** The files whose text `examine` asks for, each once. */
export function namedTexts(review: Review): { readonly version: "head" | "base"; readonly file: string }[] {
  const places = [
    ...review.findings.flatMap((finding) => finding.where),
    ...(review.rechecks ?? []).flatMap(({ where }) => (where === undefined ? [] : [where])),
    ...(review.missed_low ?? []).map(({ where }) => where),
    ...review.claims.flatMap((claim) => (claim.evidence !== undefined && "file" in claim.evidence ? [claim.evidence] : [])),
  ];
  const named = [
    ...places.map(({ file, version = "head" }) => ({ version, file })),
    ...review.test_proofs.flatMap((proof) => ("test" in proof.caught_by ? [{ version: "head" as const, file: proof.caught_by.test }] : [])),
  ];
  return [...new Map(named.map((item) => [`${item.version}\0${item.file}`, item])).values()];
}

/** The lines of a file as a place counts them; a binary file has none. */
export function textLines(text: string): string[] {
  if (text === "" || text.includes("\0")) return [];
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  if (lines.at(-1) === "") lines.pop();
  return lines;
}
