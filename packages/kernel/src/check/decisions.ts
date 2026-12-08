import { matchesGlob } from "node:path";
import type { Problem } from "../spec/read.ts";

/** True when `path` is under `<componentPath>/` and the rest matches one of `globs`. Pure. */
export function isUnderGlobs(path: string, componentPath: string, globs: readonly string[]): boolean {
  const prefix = `${componentPath}/`;
  if (!path.startsWith(prefix)) return false;
  const rest = path.slice(prefix.length);
  return globs.some((glob) => matchesGlob(rest, glob));
}

export interface ClassifyInput {
  readonly changed: readonly string[];
  readonly componentPath: string;
  readonly businessLogic: readonly string[];
  readonly io: readonly string[];
}

/** Reports each changed source file of a component that is neither decision nor I/O (CODE-004). Pure. */
export function classifySources(input: ClassifyInput): Problem[] {
  const { changed, componentPath, businessLogic, io } = input;
  if (businessLogic.length === 0 && io.length === 0) return [];
  const problems: Problem[] = [];
  for (const file of changed) {
    if (!file.startsWith(`${componentPath}/src/`)) continue;
    if (isUnderGlobs(file, componentPath, businessLogic) || isUnderGlobs(file, componentPath, io)) continue;
    problems.push({
      code: "FILE_UNCLASSIFIED",
      message: `\`${file}\` is neither a decision (business_logic) nor I/O (io) file of its component`,
      line: 1,
      path: file,
    });
  }
  return problems;
}
