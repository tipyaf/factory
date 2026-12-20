const DISABLED_TEST =
  /\b(?:it|test|describe|suite)\.(?:only|skip|todo|skipIf|runIf)\b|\b(?:xit|xdescribe|fit|fdescribe)\(/;

/** Replaces the text of string literals by spaces; newlines and code are kept. */
function maskStrings(source: string): string {
  const out: string[] = [];
  const braces: number[] = [];
  let i = 0;
  let inTemplate = false;
  const blank = (ch: string): string => (ch === "\n" ? "\n" : " ");

  while (i < source.length) {
    const ch = source[i] ?? "";
    const next = source[i + 1] ?? "";
    if (inTemplate) {
      if (ch === "\\") {
        out.push(blank(ch), blank(next));
        i += 2;
      } else if (ch === "`") {
        out.push(" ");
        inTemplate = false;
        i += 1;
      } else if (ch === "$" && next === "{") {
        out.push("  ");
        braces.push(0);
        inTemplate = false;
        i += 2;
      } else {
        out.push(blank(ch));
        i += 1;
      }
    } else if (ch === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      const stop = end === -1 ? source.length : end;
      out.push(source.slice(i, stop));
      i = stop;
    } else if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      out.push(source.slice(i, stop));
      i = stop;
    } else if (ch === "'" || ch === '"') {
      out.push(" ");
      i += 1;
      while (i < source.length) {
        const c = source[i] ?? "";
        if (c === "\\") {
          const crlf = source[i + 1] === "\r" && source[i + 2] === "\n";
          out.push(blank(c), blank(source[i + 1] ?? ""));
          if (crlf) out.push("\n");
          i += crlf ? 3 : 2;
        } else if (c === "\n") {
          break;
        } else {
          out.push(" ");
          i += 1;
          if (c === ch) break;
        }
      }
    } else if (ch === "`") {
      out.push(" ");
      inTemplate = true;
      i += 1;
    } else {
      if (ch === "{" && braces.length > 0) {
        braces[braces.length - 1] = (braces[braces.length - 1] ?? 0) + 1;
      } else if (ch === "}" && braces.length > 0) {
        const depth = braces[braces.length - 1] ?? 0;
        if (depth === 0) {
          braces.pop();
          inTemplate = true;
          out.push(" ");
          i += 1;
          continue;
        }
        braces[braces.length - 1] = depth - 1;
      }
      out.push(ch);
      i += 1;
    }
  }
  return out.join("");
}

/** The folder agents cannot write: a platform block there runs on a platform we run. */
const HOST_TEST_FOLDER = "packages/kernel/test/integration/host/";
const CHAINED_ON_NEXT_LINE = /^\s*\.(?:only|skip|todo|skipIf|runIf)\b/;
const PLATFORM_BLOCK = /\b(?:it|test|describe)\.(?:runIf|skipIf)\(process\.platform (?:===|!==) (?:"(?:darwin|linux)"|'(?:darwin|linux)')\)/g;

/** The masked line with the platform blocks of the raw line blanked, so that only other disabled tests remain. */
function withoutPlatformBlocks(raw: string, masked: string): string {
  if (raw.length !== masked.length) return masked;
  let out = masked;
  for (const match of raw.matchAll(PLATFORM_BLOCK)) {
    const after = raw.slice(match.index + match[0].length);
    if (!after.startsWith("(") && after.trim() !== "") continue;
    out = out.slice(0, match.index) + " ".repeat(match[0].length) + out.slice(match.index + match[0].length);
  }
  return out;
}

/**
 * Line numbers (from 1) of disabled tests in code outside string literals. In a test under `host/`, a `runIf` or
 * `skipIf` whose whole argument is a darwin or linux platform test is not reported.
 */
export function disabledTestLines(source: string, path?: string): readonly number[] {
  const lines: number[] = [];
  const host = path?.startsWith(HOST_TEST_FOLDER) === true;
  const raw = source.split("\n");
  maskStrings(source)
    .split("\n")
    .forEach((line, index) => {
      const checked = host ? withoutPlatformBlocks(raw[index] ?? "", line) : line;
      if (DISABLED_TEST.test(checked) || (host && CHAINED_ON_NEXT_LINE.test(checked))) lines.push(index + 1);
    });
  return lines;
}
