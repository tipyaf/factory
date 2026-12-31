import { gitFailure, type GitResult } from "./git.ts";

/**
 * The files that git may call binary and leave out. Any other file is shown as text, whatever it holds and whatever an
 * attribute says of it: a reader of the diff must not miss a line of code. An SVG is a text that can hold a script.
 */
const BINARY = ["png", "jpg", "jpeg", "gif", "webp", "avif", "ico", "bmp", "tiff", "woff", "woff2", "ttf", "otf", "eot", "mp3", "mp4", "mov", "webm", "ogg", "wav", "pdf", "zip", "gz", "tgz", "wasm"];
const BINARY_NAME = new RegExp(`\\.(?:${BINARY.join("|")})$`, "i");

export function isBinaryName(path: string): boolean {
  return BINARY_NAME.test(path);
}

/** The pathspecs of the files of these kinds, and of every other file. */
export const BINARY_FILES: readonly string[] = BINARY.map((kind) => `:(top,icase,glob)**/*.${kind}`);
export const TEXT_FILES: readonly string[] = [":(top)", ...BINARY.map((kind) => `:(top,exclude,icase,glob)**/*.${kind}`)];

/**
 * `git diff` whose text depends on neither the settings of the machine nor the attributes that the change writes: those of
 * the commit `attributes` count. `--text` is left to the caller, for the files that are no `isBinaryName`.
 */
export function plainDiff(attributes: string, options: readonly string[]): string[] {
  return [
    `--attr-source=${attributes}`, "-c", "core.quotePath=false", "-c", "diff.suppressBlankEmpty=false", "diff", "--no-relative", "--no-color",
    "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", ...options,
  ];
}

/** What a `git diff` wrote. One that failed has shown nothing: it is an error, never an empty diff. */
export function diffText(result: GitResult): string {
  if (result.code !== 0) throw new Error(`cannot read the diff: ${gitFailure(result)}`);
  return result.stdout;
}
