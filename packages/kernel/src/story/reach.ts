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
const ESLINT_MESSAGE = /^\s+(\d+):\d+\s+(?:error|warning)\s/;
const FILE_LINE = /^([^\s:()]*[./][^\s:()]*):(\d+)[ :]/;

function relative(file: string, root: string): string {
  return file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file;
}

/** The `{ file, line }` places a check output names, relative to `root`, in order, once each. Pure. */
export function locateFailures(output: string, root: string): Place[] {
  const lines = output.split("\n");
  const found = new Map<string, Place>();
  const add = (file: string, line: string): void => {
    const place = { file: relative(file, root), line: Number(line) };
    found.set(`${place.file}:${String(place.line)}`, place);
  };
  let current: string | undefined;
  lines.forEach((text, index) => {
    const compiler = COMPILER.exec(text);
    if (compiler !== null) {
      add(compiler[1] ?? "", compiler[2] ?? "");
      return;
    }
    const message = ESLINT_MESSAGE.exec(text);
    if (message !== null) {
      if (current !== undefined) add(current, message[1] ?? "");
      return;
    }
    const next = lines[index + 1] ?? "";
    current = text.trim() !== "" && !/^\s/.test(text) && ESLINT_MESSAGE.test(next) ? text.trim() : undefined;
    const fileLine = FILE_LINE.exec(text);
    if (fileLine !== null) add(fileLine[1] ?? "", fileLine[2] ?? "");
  });
  return [...found.values()];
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
  if (places.some((place) => writable.some((glob) => matchesWritable(place.file, glob)))) return "continue";
  return places.every((place) => storyTests.includes(place.file)) ? "dispute" : "defect";
}
