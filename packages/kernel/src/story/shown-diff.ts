import { stripVTControlCharacters } from "node:util";
import { alwaysCode } from "../check/check-scope.ts";
import { hunkLines } from "../check/review-subject.ts";
import { answeredCalls, logEvents, namePattern } from "../check/review-verdict.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

interface DiffFile {
  /** As git writes it: in quotes when it holds a character that git escapes. */
  readonly path: string;
  readonly text: string;
  readonly note: string;
}

/** The path of one file of a diff, from its header: the lines before its first hunk. */
function headerPath(header: readonly string[]): string {
  const after = (start: string): string | undefined => header.find((line) => line.startsWith(start))?.slice(start.length).replace(/\t$/, "");
  const sides = [after("+++ "), after("--- ")].find((name) => name !== undefined && name !== "/dev/null");
  const named = sides ?? after("rename to ");
  if (named !== undefined) return named.replace(/^("?)[ab]\//, "$1");
  // An empty or a binary file, or a change of mode: `a/<path> b/<path>`, twice the same path.
  const both = after("diff --git ") ?? "";
  return both.slice((both.length + 1) / 2).replace(/^("?)b\//, "$1");
}

function readFile(text: string): DiffFile {
  const lines = text.split("\n");
  const hunk = lines.findIndex((line) => line.startsWith("@@ "));
  const header = hunk === -1 ? lines : lines.slice(0, hunk);
  const body = hunk === -1 ? [] : lines.slice(hunk);
  const count = (mark: string): string => String(body.filter((line) => line.startsWith(mark)).length);
  const binary = header.some((line) => line.startsWith("Binary files "));
  const deleted = header.some((line) => line.startsWith("deleted file mode "));
  return { path: headerPath(header), text, note: `${binary ? "binary" : `+${count("+")} -${count("-")}`}${deleted ? ", deleted" : ""}` };
}

export interface ShownDiff {
  /** One line per changed file, with its lines added and removed; never cut. */
  readonly files: string;
  readonly diff: string;
  /** The files whose diff is not in `diff`; empty when all are. */
  readonly missing: readonly Pick<DiffFile, "path" | "text">[];
}

const TEST = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[^/]+$/;
const DOCUMENT = /\.(?:md|mdx|txt)$|^docs\/|^\.factory\/(?:requests|state)\//i;
const PLAIN_MODE = "100644";

/** The turn of a file when not all fit: a source of the component, any other source, then documents, records and tests. */
function turn(quoted: string, component: string | undefined): number {
  const path = quoted.replace(/^"|"$/g, "");
  // As in the review of a pull request, what the agents obey is code whatever its extension: a playbook, a rule.
  const isCode = alwaysCode({ path, oldMode: PLAIN_MODE, newMode: PLAIN_MODE }) !== undefined;
  if (TEST.test(path) || (DOCUMENT.test(path) && !isCode)) return 2;
  return component !== undefined && path.startsWith(`${component}/`) ? 0 : 1;
}

/**
 * The diff a reviewer is given. Up to `limit` characters it is whole. Over it, whole files are kept while they fit, each
 * in its `turn`, and the others are named: a file is never cut nor left out without a word.
 */
export function shownDiff(diff: string, limit: number, component: string | undefined): ShownDiff {
  // A line of a file starts with `+`, `-` or a space, so only a header starts this way. Git ends a line with `\n` alone,
  // while `^` with the flag `m` also matches after a `\r` or a U+2028 inside a line.
  const files = diff.split(/(?<=^|\n)(?=diff --git )/).filter((text) => text.startsWith("diff --git ")).map(readFile);
  const list = files.map(({ path, note }) => `- ${path}: ${note}`).join("\n");
  if (diff.length <= limit) return { files: list, diff: diff.trimEnd(), missing: [] };
  const kept: string[] = [];
  const missing: DiffFile[] = [];
  let left = limit;
  for (const file of files.toSorted((a, b) => turn(a.path, component) - turn(b.path, component))) {
    if (file.text.length > left) missing.push(file);
    else {
      kept.push(file.text);
      left -= file.text.length;
    }
  }
  return { files: list, diff: kept.join("").trimEnd(), missing };
}

/** What the display of a file is known by: pieces of its changed lines, so that a line cut by a tool counts; short lines only when it has no other. */
function changedPieces(text: string): string[] {
  const { added, removed } = hunkLines(text);
  const lines = [...added, ...removed].map((line) => stripVTControlCharacters(line.text).trim()).filter((line) => line !== "");
  const pieces = lines.flatMap((line) => line.match(/.{12,40}/gu) ?? []);
  return pieces.length > 0 ? pieces : lines;
}

/** What a command may hold beside the file that it opens: the folder of the run, and where its messages go. */
const HARMLESS = /^\s*cd \s*&&|2>&1|[12&]?>\s*\/dev\/null/g;
/** A path, a pattern of names or a second command: what the command gave back may then come from another file. */
const OTHER_FILE = /[*?;&`\n]|\$\(|\|\||[/.]\w|\w\//;
/** The first line of a file in a diff, after what a tool writes before a line, but not after the sign of a diff. */
const HEADER = /^(?:[ \t]*\S*\d[-:→|\t ][ \t]*)?diff --git /m;

/**
 * One problem that names the files left out of the prompt that the run did not read, from its event log; none when it
 * read them all. A file is read when a call that was answered without an error gave back a piece of its change, and it is
 * sure that it came from this file: the call opened no other one, or the piece is under the header of the file in a diff.
 */
export function unreadProblems(missing: ShownDiff["missing"], log: string): readonly Problem[] {
  // As in the reader of the run, a line that is not JSON is passed over.
  const events = log.split("\n").flatMap((line) => logEvents(line)?.events ?? []);
  const folders = events.flatMap((event) => (event["subtype"] === "init" && typeof event["cwd"] === "string" ? [event["cwd"]] : []));
  const calls = answeredCalls(events).map(({ asked, given }) => ({ asked: folders.reduce((text, folder) => text.replace(`cd ${folder} &&`, "cd &&"), asked.trim()), given: stripVTControlCharacters(given) }));
  const unread = missing.filter(({ path, text }) => {
    const pieces = changedPieces(text);
    const shows = (output: string): boolean => pieces.some((piece) => output.includes(piece));
    const pattern = namePattern(path, events);
    const header = text.slice(0, text.indexOf("\n") + 1);
    const read = calls.some(({ asked, given }) => {
      const beside = asked.replace(pattern, "");
      if (beside !== asked && !OTHER_FILE.test(beside.replace(HARMLESS, "")) && shows(given)) return true;
      return given.split(header).slice(1).some((part) => shows(part.split(HEADER)[0] ?? ""));
    });
    // A binary file, a change of mode or of blank lines has nothing to read.
    return pieces.length > 0 && !read;
  });
  if (unread.length === 0) return [];
  const way = "open each one with Read, or with one command that names no other file, or show its part of `.fx/story.diff` from its `diff --git` line on";
  return [problem("REVIEW_UNREAD", `no call showed a changed line of these files, which are not in the diff of the prompt: ${unread.map(({ path }) => path).join(", ")}; ${way}`, 1)];
}
