import { readFile } from "node:fs/promises";
import ts from "typescript6";
import { describe, expect, it } from "vitest";

const SOURCE = new URL("../../../src/story/prompts.ts", import.meta.url);

/** The string literals and the text parts of the template literals of a TypeScript source. */
function texts(source: string): string[] {
  const file = ts.createSourceFile("prompts.ts", source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      found.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function words(text: string): number {
  return text.match(/[A-Za-z]+/g)?.length ?? 0;
}

describe("REQ-021/S-2 prompts.ts keeps no sentence", () => {
  it("REQ-021/S-2/AC-3 no string literal or template text of prompts.ts has more than three words", async () => {
    const sample = texts('const a = "Review the work of story";\nconst b = `Story ${a} is about to stop on a`;\nconst c = "a b c";\n');
    expect(sample.filter((text) => words(text) > 3)).toEqual(["Review the work of story", " is about to stop on a"]);
    const found = texts(await readFile(SOURCE, "utf8"));
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((text) => words(text) > 3)).toEqual([]);
  });
});
