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
  /** One line per file whose diff is not in `diff`; empty when all are. */
  readonly missing: string;
}

const LAST = [
  // The documents and the records of the factory.
  /\.(?:md|mdx|txt)$/i, /^docs\//, /^\.factory\//,
  // The tests of any package.
  /(?:^|\/)(?:tests?|__tests__)\//, /\.(?:test|spec)\.[^/]+$/,
];

/** The turn of a file when not all fit: a source of the component, any other source, then documents, records and tests. */
function turn(path: string, component: string | undefined): number {
  const name = path.replace(/^"|"$/g, "");
  if (LAST.some((pattern) => pattern.test(name))) return 2;
  return component !== undefined && name.startsWith(`${component}/`) ? 0 : 1;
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
  if (diff.length <= limit) return { files: list, diff: diff.trimEnd(), missing: "" };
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
  return { files: list, diff: kept.join("").trimEnd(), missing: missing.map(({ path }) => `- ${path}`).join("\n") };
}
