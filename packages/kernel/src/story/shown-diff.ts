import { stripVTControlCharacters } from "node:util";
import { alwaysCode } from "../check/check-scope.ts";
import { hunkLines } from "../check/review-subject.ts";
import { answeredCalls, logEvents } from "../check/review-verdict.ts";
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
/** The test runs obey this list. `src/loop/review.ts` has the same path; an import from there would make a cycle. */
const MACOS_LIST = "scripts/macos-integration-tests.txt";

/** The turn of a file when not all fit: a source of the component, any other source, then documents, records and tests. */
function turn(quoted: string, component: string | undefined): number {
  const path = quoted.replace(/^"|"$/g, "");
  // As in the review of a pull request, what the agents obey is code whatever its extension: a playbook, a rule.
  const isCode = path === MACOS_LIST || alwaysCode({ path, oldMode: PLAIN_MODE, newMode: PLAIN_MODE }) !== undefined;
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

/** The text as a tool gives it back: without colour codes, and with the line ends of git. */
function plain(text: string): string {
  return stripVTControlCharacters(text).replaceAll("\r\n", "\n");
}

const LEAST = 12;

/** What the display of a file is known by: pieces of its changed lines, so that a line cut by a tool counts; short lines only when it has no other. */
function changedPieces(text: string): { readonly added: readonly string[]; readonly all: readonly string[] } {
  const { added, removed } = hunkLines(plain(text));
  const lines = (side: typeof added): string[] => side.map((line) => line.text.trim()).filter((line) => line !== "");
  const [now, before] = [lines(added), lines(removed)];
  const long = [...now, ...before].some((line) => line.length >= LEAST);
  const pieces = (side: string[]): string[] => (long ? side.flatMap((line) => line.match(new RegExp(`.{${String(LEAST)},40}`, "gu")) ?? []) : side);
  return { added: pieces(now), all: [...pieces(now), ...pieces(before)] };
}

/** The commands that only display the file named after them. A closed list: what is not in it never counts. */
const DISPLAY = /^(?:cat(?: -n)?|nl|(?:head|tail)(?: -(?:\d+|[nc] ?\d+))?|sed -n (?:'[\d,;$p]+'|"[\d,;p]+"|[\d,p]+))$/;

/** The ways to write a name as one word that the shell neither splits nor expands. */
function asWord(name: string): string[] {
  return [...(/^[\w@%+:,./-]+$/.test(name) ? [name] : []), ...(name.includes("'") ? [] : [`'${name}'`]), ...(/["$`\\]/.test(name) ? [] : [`"${name}"`])];
}

/** Whether a call opened one of these names of a file, and nothing else, so that all it gave back is from this file. */
function opensOnly({ tool, input, asked }: ReturnType<typeof answeredCalls>[number], names: readonly string[], folders: readonly string[]): boolean {
  if (tool === "Read") return names.includes(asked);
  // The other modes of a search give names and numbers, no line.
  if (tool === "Grep") return names.includes(asked) && input["output_mode"] === "content";
  const command = asked.trim();
  const start = folders.flatMap(asWord).map((folder) => `cd ${folder} && `).find((text) => command.startsWith(text)) ?? "";
  const display = command.slice(start.length).replace(/ 2>(?:&1| ?\/dev\/null)$/, "");
  return names.flatMap(asWord).some((name) => display.endsWith(` ${name}`) && DISPLAY.test(display.slice(0, -name.length - 1)));
}

/** What a tool writes before a line: a number, maybe after the name of the file, then a mark. The sign of a diff is none of it. */
const NUMBER = /^([^\n]{0,300}?)\d{1,9}([-:→|][ \t]*|[ \t]+)$/;

/** The start that `output`, from a header of the diff on, has in common with the part of this file: another file ends it at its first line. */
function commonStart(output: string, before: string, part: string): string {
  const [, name, mark] = NUMBER.exec(before) ?? [];
  // `grep` marks a hit with `:` and the lines around it with `-`.
  const either = (text: string): string => text.trimStart().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[-:]/g, "[-:]");
  const number = name === undefined || mark === undefined ? undefined : new RegExp(`^[ \\t]*${either(name)}\\d+${mark.trimStart() === "" ? mark : either(mark)}`);
  const shown = number === undefined ? output : output.split("\n").map((line, index) => (index === 0 ? line : line.replace(number, ""))).join("\n");
  let end = 0;
  while (end < part.length && shown[end] === part[end]) end += 1;
  return part.slice(0, end);
}

/** The changed lines of this file that an output shows in a row from its `diff --git` line on. */
function shownPart(output: string, text: string): string {
  const part = plain(text);
  const header = part.slice(0, part.indexOf("\n") + 1);
  const starts = output.split(header).slice(0, -1);
  let at = 0;
  return starts
    .flatMap((skipped) => {
      at += skipped.length;
      const before = output.slice(output.lastIndexOf("\n", at - 1) + 1, at);
      const shown = before === "" || NUMBER.test(before) ? commonStart(output.slice(at), before, part) : "";
      at += header.length;
      const hunk = shown.indexOf("\n@@ ");
      return hunk === -1 ? [] : shown.slice(hunk).split("\n").filter((line) => /^[+-]/.test(line));
    })
    .join("\n");
}

const PART = "show its part of `.fx/story.diff`, whole lines in a row from its `diff --git` line on";
const OPEN =
  "open the file with Read, with Grep in the mode `content` on this path alone, or with a command that is only `cat`, `cat -n`, `nl`, `head`, `tail` (these two with at most one of `-<number>`, `-n <number>`, `-c <number>`) or `sed -n '<line numbers>p'`, then this path, in quotes when it holds a blank or a special character; `cd <folder of the run> && ` may stand before it, `2>/dev/null` or `2>&1` after it, and nothing else";

/** The ways to read these files that `unreadProblems` accepts, each with its files: the worktree shows no removed line. */
export function waysToRead(missing: ShownDiff["missing"]): readonly { readonly way: string; readonly paths: readonly string[] }[] {
  // A path that git writes in quotes is not the name that a call holds.
  const canOpen = ({ path, text }: ShownDiff["missing"][number]): boolean => !path.startsWith('"') && changedPieces(text).added.length > 0;
  const paths = (open: boolean): string[] => missing.filter((file) => canOpen(file) === open).map(({ path }) => path);
  return [
    { way: `${OPEN}; or ${PART}`, paths: paths(true) },
    { way: `${PART}; opening the file itself does not count`, paths: paths(false) },
  ].filter((item) => item.paths.length > 0);
}

/**
 * One problem that names the files left out of the prompt that the run did not read, from its event log; none when it
 * read them all. A file is read when a call that was answered without an error gave back a piece of its change, and it is
 * sure that it came from this file: the call did nothing but display it, or the piece is in its part of the diff.
 */
export function unreadProblems(missing: ShownDiff["missing"], log: string): readonly Problem[] {
  // As in the reader of the run, a line that is not JSON is passed over.
  const events = log.split("\n").flatMap((line) => logEvents(line)?.events ?? []);
  const folders = events.flatMap((event) => (event["subtype"] === "init" && typeof event["cwd"] === "string" ? [event["cwd"]] : []));
  const calls = answeredCalls(events).map((call) => ({ ...call, given: plain(call.given) }));
  const unread = missing.filter(({ path, text }) => {
    const pieces = changedPieces(text).all;
    const shows = (output: string): boolean => pieces.some((piece) => output.includes(piece));
    const names = [path, `./${path}`, ...folders.map((folder) => `${folder}/${path}`)];
    const read = calls.some((call) => (shows(call.given) && opensOnly(call, names, folders)) || shows(shownPart(call.given, text)));
    // A binary file, a change of mode or of blank lines has nothing to read.
    return pieces.length > 0 && !read;
  });
  if (unread.length === 0) return [];
  return [problem("REVIEW_UNREAD", `the log of the run does not prove that these files, which are not in the diff of the prompt, were read; what proves it: ${waysToRead(unread).map((item) => `${item.paths.join(", ")}: ${item.way}`).join("; ")}`, 1)];
}
