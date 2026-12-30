import { diffPath } from "./secrets.ts";

/** A forbidden-pattern problem (CODE-002): a stable code, a message, and the file and line when there is one. */
export interface ForbiddenProblem {
  readonly code: "FORBIDDEN_PATTERN" | "PATTERN_INVALID";
  readonly message: string;
  readonly path?: string;
  readonly line?: number;
}

export interface ForbiddenInput {
  readonly diff: string;
  readonly patterns: readonly string[];
  readonly testDir: string;
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function compile(patterns: readonly string[]): {
  readonly valid: readonly { readonly source: string; readonly regex: RegExp }[];
  readonly problems: readonly ForbiddenProblem[];
} {
  const valid: { source: string; regex: RegExp }[] = [];
  const problems: ForbiddenProblem[] = [];
  for (const source of patterns) {
    try {
      valid.push({ source, regex: new RegExp(source) });
    } catch {
      problems.push({ code: "PATTERN_INVALID", message: `pattern is not a valid regular expression: ${source}` });
    }
  }
  return { valid, problems };
}

function underDir(path: string, dir: string): boolean {
  const base = dir.replace(/\/+$/, "");
  return path === base || path.startsWith(`${base}/`);
}

/** Finds the lines a unified diff adds that match a forbidden pattern, outside the test folder. */
export function findForbidden(input: ForbiddenInput): readonly ForbiddenProblem[] {
  const { valid, problems } = compile(input.patterns);
  const found: ForbiddenProblem[] = [];
  let path: string | null = null;
  let oldLeft = 0;
  let newLeft = 0;
  let newLine = 0;

  for (const text of input.diff.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      const mark = text[0];
      if (mark === "+") {
        if (path !== null && !underDir(path, input.testDir)) {
          // A text in UTF-16 has a NUL between its letters.
          const added = text.slice(1).replaceAll("\0", "");
          for (const { source, regex } of valid) {
            if (regex.test(added)) {
              found.push({
                code: "FORBIDDEN_PATTERN",
                message: `added line matches forbidden pattern ${source}`,
                path,
                line: newLine,
              });
            }
          }
        }
        newLine += 1;
        newLeft -= 1;
        continue;
      }
      if (mark === "-") {
        oldLeft -= 1;
        continue;
      }
      if (mark === " ") {
        oldLeft -= 1;
        newLeft -= 1;
        newLine += 1;
        continue;
      }
      if (mark === "\\") continue;
      oldLeft = 0;
      newLeft = 0;
    }
    if (text.startsWith("diff --git ")) {
      path = null;
    } else if (text.startsWith("+++ ")) {
      const target = text.slice(4);
      path = target === "/dev/null" ? null : diffPath(target);
    } else {
      const hunk = HUNK.exec(text);
      if (hunk) {
        oldLeft = Number(hunk[1] ?? "1");
        newLine = Number(hunk[2]);
        newLeft = Number(hunk[3] ?? "1");
      }
    }
  }
  return [...problems, ...found];
}
