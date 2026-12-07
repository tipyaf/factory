import { isAbsolute, relative, resolve, sep } from "node:path";
import type { SpecFs } from "../spec/fs.ts";
import { findHeadings, parseSpecText, type Heading } from "../spec/read.ts";

export type AnchorResult =
  | { readonly ok: true; readonly path: string; readonly line: number }
  | { readonly ok: false; readonly code: string; readonly message: string };

const AC_ID = /^AC-\d+$/;

/** Heading text in lower case, keeping letters, digits, spaces and hyphens, spaces turned into `-`. */
export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N} -]/gu, "")
    .replace(/ /g, "-");
}

function failure(code: string, message: string): AnchorResult {
  return { ok: false, code, message };
}

/** Line of `target` in `text`: an AC heading, the front matter `id`, or a heading slug. */
function findTarget(text: string, target: string): number | undefined {
  const parsed = parseSpecText(text);
  let headings: readonly Heading[];
  if (parsed.ok) {
    if (parsed.file.frontMatter["id"] === target) return parsed.file.keyLines["id"];
    headings = parsed.file.headings;
  } else {
    headings = findHeadings(text.replace(/\r\n/g, "\n").split("\n"), 0);
  }
  if (AC_ID.test(target)) {
    const ac = headings.find((heading) => heading.level === 3 && heading.text.startsWith(`${target} — `));
    if (ac !== undefined) return ac.line;
  }
  return headings.find((heading) => slug(heading.text) === target)?.line;
}

/** Resolves `<path>#<target>`, the path being relative to `root` and required to stay inside it. */
export async function resolveAnchor(root: string, anchor: string, fs: SpecFs): Promise<AnchorResult> {
  const hash = anchor.indexOf("#");
  const filePart = hash === -1 ? anchor : anchor.slice(0, hash);
  const absolute = resolve(root, filePart);
  const local = relative(resolve(root), absolute);
  if (local === ".." || local.startsWith(".." + sep) || isAbsolute(local)) {
    return failure("ANCHOR_OUTSIDE_REPO", `\`${filePart}\` is outside the repository`);
  }
  const path = local.split(sep).join("/");
  const text = await fs.readText(absolute);
  if (text === undefined) return failure("ANCHOR_FILE_MISSING", `file not found: ${path}`);
  if (hash === -1) return { ok: true, path, line: 1 };
  const target = anchor.slice(hash + 1);
  const line = target === "" ? undefined : findTarget(text, target);
  if (line === undefined) return failure("ANCHOR_TARGET_MISSING", `\`${target}\` not found in ${path}`);
  return { ok: true, path, line };
}
