/** Where the literals and the comments of a test file are, read with the parser that the lint of the repository uses. */
import { extname } from "node:path";
import { parser } from "typescript-eslint";
import type { Literal } from "../packages/kernel/src/check/test-rules.ts";

const CODE = /^\.[cm]?[jt]sx?$/i;
const KINDS: Readonly<Record<string, Literal["kind"]>> = {
  String: "text",
  JSXText: "text",
  RegularExpression: "text",
  Template: "template",
};

interface Token {
  readonly type: string;
  readonly range: readonly [number, number];
}

/** The declared type of the parser leaves out the options. */
interface Parser {
  parseForESLint(source: string, options: object): { readonly ast: { readonly tokens: readonly Token[]; readonly comments: readonly Token[] } };
}

/**
 * The literals and comments of `source`, in order, or `undefined` for a file whose extension, in any case, is none of
 * JavaScript or TypeScript (`.pl`, `.vue`, none): the parser does not read it.
 * Throws when the file does not parse: nothing can then be said of its tests.
 */
export function testLiterals(source: string, path: string): readonly Literal[] | undefined {
  const extension = extname(path);
  if (!CODE.test(extension)) return undefined;
  // The extension in the path tells the parser whether `<T>x` is a type assertion or an element.
  const { ast } = (parser as unknown as Parser).parseForESLint(source, { filePath: path, range: true, tokens: true, comment: true });
  const literals: Literal[] = ast.comments.map(({ range: [start, end] }) => ({ kind: "comment", start, end }));
  for (const { type, range: [start, end] } of ast.tokens) {
    const kind = KINDS[type];
    if (kind !== undefined) literals.push({ kind, start, end });
  }
  return literals.sort((a, b) => a.start - b.start);
}
