import { isAbsolute, join } from "node:path";
import { matchesWritable } from "./scope.ts";

export interface Place {
  readonly file: string;
  readonly line: number;
}

export interface FailedCheck {
  readonly name: string;
  readonly places: readonly Place[];
}

export type Reach = "continue" | "dispute" | "defect";

export interface ReachInput {
  readonly failures: readonly FailedCheck[];
  /** Writable paths of the developer, each a path or a glob. */
  readonly writable: readonly string[];
  readonly testDir: string;
  /** The story's test files. */
  readonly storyTests: readonly string[];
}

const COMPILER = /^(.+?)\((\d+),\d+\): error TS\d+/;
const ESLINT_MESSAGE = /^\s+(\d+):\d+\s+(error|warning)\s/;
const FILE_LINE = /^([^\s:()]*[./][^\s:()]*):(\d+)[ :]/;

function relative(file: string, root: string): string {
  return file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file;
}

/** pnpm announces a script of a workspace run with `<folder> <script>$ <command>`, then starts each of its lines with `<folder> <script>: `. */
const PACKAGE_START = /^(.+?) (\S+)\$ /;
/** The line above the output of a script that pnpm runs alone: `> <name>@<version> <script> <absolute folder>`. */
const SCRIPT_HEADER = /^> \S*@\S* \S+ (\/.+)$/;

/** Lines printed from one folder, relative to the root; "" is the root. */
interface FolderOutput {
  readonly folder: string;
  readonly lines: string[];
}

/** The lines of an output by the script that printed them, without pnpm's prefix; the scripts of a workspace run mix their lines. Pure. */
function byScript(output: string, root: string): FolderOutput[] {
  let current: FolderOutput = { folder: "", lines: [] };
  const all = [current];
  const announced = new Map<string, FolderOutput>();
  for (const text of output.split("\n")) {
    const prefix = [...announced.keys()].find((key) => text.startsWith(key));
    if (prefix !== undefined) {
      announced.get(prefix)?.lines.push(text.slice(prefix.length));
      continue;
    }
    const start = PACKAGE_START.exec(text);
    if (start !== null) {
      const script = { folder: start[1] ?? "", lines: [] };
      announced.set(`${script.folder} ${start[2] ?? ""}: `, script);
      all.push(script);
    }
    const header = SCRIPT_HEADER.exec(text)?.[1];
    if (header !== undefined) {
      const folder = relative(header, root);
      current = { folder: isAbsolute(folder) ? "" : folder, lines: [] };
      all.push(current);
    }
    current.lines.push(text);
  }
  return all;
}

/** A file as a script names it from its folder, relative to the root; one named from the root already stays. */
function fromRoot(file: string, folder: string, root: string): string {
  if (isAbsolute(file)) return relative(file, root);
  return folder === "" || file.startsWith(`${folder}/`) ? file : join(folder, file);
}

interface FoundPlace extends Place {
  /** The line of the output that names the place. */
  readonly text: string;
  readonly warning: boolean;
}

function findPlaces(output: string, root: string): FoundPlace[] {
  const found = new Map<string, FoundPlace>();
  for (const { folder, lines } of byScript(output, root)) {
    const add = (name: string, at: string, text: string, warning = false): void => {
      const file = fromRoot(name, folder, root);
      const before = found.get(`${file}:${at}`);
      found.set(`${file}:${at}`, { file, line: Number(at), text: before?.text ?? text.trim(), warning: warning && before?.warning !== false });
    };
    let current: string | undefined;
    lines.forEach((text, index) => {
      const compiler = COMPILER.exec(text);
      if (compiler !== null) {
        add(compiler[1] ?? "", compiler[2] ?? "", text);
        return;
      }
      const message = ESLINT_MESSAGE.exec(text);
      if (message !== null) {
        if (current !== undefined) add(current, message[1] ?? "", text, message[2] === "warning");
        return;
      }
      const next = lines[index + 1] ?? "";
      current = text.trim() !== "" && !/^\s/.test(text) && ESLINT_MESSAGE.test(next) ? text.trim() : undefined;
      const fileLine = FILE_LINE.exec(text);
      if (fileLine !== null) add(fileLine[1] ?? "", fileLine[2] ?? "", text);
    });
  }
  return [...found.values()];
}

/** The `{ file, line }` places a check output names, relative to `root`, once each, in order for each script that printed them. Pure. */
export function locateFailures(output: string, root: string): Place[] {
  return findPlaces(output, root).map(({ file, line }) => ({ file, line }));
}

/** The line of a check output that names a place: a compiler or `file:line` line, or the linter's message. Pure. */
export function failureText(output: string, root: string, place: Place): string | undefined {
  return findPlaces(output, root).find((item) => item.file === place.file && item.line === place.line)?.text;
}

function isWritable(place: Place, writable: readonly string[]): boolean {
  return writable.some((glob) => matchesWritable(place.file, glob));
}

/** Whether a check output names a place in a file the developer may write; the linter's warnings, which fail no check, do not count (REQ-064/S-2). Pure. */
export function namesWritable(outputs: readonly string[], root: string, writable: readonly string[]): boolean {
  return outputs.some((output) => findPlaces(output, root).some((place) => !place.warning && isWritable(place, writable)));
}

/**
 * What to do after a developer run (REQ-015/S-5): `continue` unless every failed check is a profile rule with a place
 * and every place is out of the developer's writable paths; then `dispute` when all places are story tests, else
 * `defect`. Pure.
 */
export function reach(input: ReachInput): Reach {
  const { failures, writable, storyTests } = input;
  if (failures.length === 0) return "continue";
  if (!failures.every((check) => check.name.startsWith("rule ") && check.places.length > 0)) return "continue";
  const places = failures.flatMap((check) => check.places);
  if (places.some((place) => isWritable(place, writable))) return "continue";
  return places.every((place) => storyTests.includes(place.file)) ? "dispute" : "defect";
}
