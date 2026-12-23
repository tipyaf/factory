import { readFile } from "node:fs/promises";
import { isMap, isScalar, LineCounter, parseDocument, visit } from "yaml";

/** A problem found in a spec file (CODE-002). `line` counts from 1 in the whole file. */
export interface Problem {
  readonly code: string;
  readonly message: string;
  readonly line: number;
  /** Set by the caller that knows which file was checked. */
  readonly path?: string;
}

export interface Heading {
  readonly level: number;
  readonly text: string;
  readonly line: number;
}

export interface SpecFile {
  readonly frontMatter: Readonly<Record<string, unknown>>;
  /** Line of each top-level front matter key. */
  readonly keyLines: Readonly<Record<string, number>>;
  /** Text after the closing `---`, with `\n` line endings. */
  readonly body: string;
  /** Line of the first body line. */
  readonly bodyLine: number;
  /** Every line of the file, `lines[0]` being line 1. */
  readonly lines: readonly string[];
  readonly headings: readonly Heading[];
}

export type ReadResult =
  | { readonly ok: true; readonly file: SpecFile }
  | { readonly ok: false; readonly problems: readonly Problem[] };

const DELIMITER = "---";
const HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*$/;
const FENCE = /^(```|~~~)/;

function failure(code: string, message: string, line: number): ReadResult {
  return { ok: false, problems: [{ code, message, line }] };
}

/** Headings of `lines` from `fromIndex`, skipping fenced code blocks. */
export function findHeadings(lines: readonly string[], fromIndex: number): Heading[] {
  const headings: Heading[] = [];
  let fence: string | undefined;
  for (let index = fromIndex; index < lines.length; index++) {
    const line = lines[index] ?? "";
    const fenceMatch = FENCE.exec(line);
    if (fenceMatch !== null) {
      const marker = fenceMatch[1];
      if (fence === undefined) fence = marker;
      else if (fence === marker) fence = undefined;
      continue;
    }
    if (fence !== undefined) continue;
    const match = HEADING.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      headings.push({ level: match[1].length, text: match[2], line: index + 1 });
    }
  }
  return headings;
}

/** Splits a spec file into front matter and body. Pure: no file system access. */
export function parseSpecText(text: string): ReadResult {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== DELIMITER) {
    return failure("FRONT_MATTER_MISSING", "the file must start with a `---` line", 1);
  }
  const closing = lines.indexOf(DELIMITER, 1);
  if (closing === -1) {
    return failure("FRONT_MATTER_UNCLOSED", "no closing `---` line after the front matter", 1);
  }
  const lineCounter = new LineCounter();
  const document = parseDocument(lines.slice(1, closing).join("\n"), { lineCounter });
  const firstError = document.errors[0];
  if (firstError !== undefined) {
    const yamlLine = firstError.linePos?.[0].line ?? 1;
    const message = firstError.message.split("\n")[0] ?? firstError.code;
    return failure("YAML_INVALID", message, yamlLine + 1);
  }
  const contents = document.contents;
  if (!isMap(contents)) {
    return failure("FRONT_MATTER_NOT_MAP", "the front matter must be a mapping of keys to values", 2);
  }
  const keyLines: Record<string, number> = {};
  for (const pair of contents.items) {
    if (isScalar(pair.key)) {
      keyLines[String(pair.key.value)] = lineCounter.linePos(pair.key.range[0]).line + 1;
    }
  }
  let frontMatter: Record<string, unknown>;
  try {
    frontMatter = document.toJS() as Record<string, unknown>;
  } catch (error) {
    // An unresolved or expanding alias is not in `document.errors`; only the conversion finds it.
    let yamlLine = 1;
    visit(document, {
      Alias(_key, node) {
        if (node.resolve(document) !== undefined) return undefined;
        yamlLine = lineCounter.linePos(node.range?.[0] ?? 0).line;
        return visit.BREAK;
      },
    });
    return failure("YAML_INVALID", error instanceof Error ? error.message : String(error), yamlLine + 1);
  }
  return {
    ok: true,
    file: {
      frontMatter,
      keyLines,
      body: lines.slice(closing + 1).join("\n"),
      bodyLine: closing + 2,
      lines,
      headings: findHeadings(lines, closing + 1),
    },
  };
}

/** Reads a spec file from disk; see {@link parseSpecText}. */
export async function readSpecFile(path: string): Promise<ReadResult> {
  return parseSpecText(await readFile(path, "utf8"));
}
