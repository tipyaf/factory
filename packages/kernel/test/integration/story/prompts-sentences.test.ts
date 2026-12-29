import { readFile } from "node:fs/promises";
import type { Node } from "typescript/ast";
import { isNoSubstitutionTemplateLiteral, isStringLiteral, isTemplateHead, isTemplateMiddle, isTemplateTail } from "typescript/ast/is";
import { API } from "typescript/sync";
import { describe, expect, it } from "vitest";

const SOURCE = new URL("../../../src/story/prompts.ts", import.meta.url);

/** The string literals and the text parts of the template literals of a TypeScript source. */
function texts(source: string): string[] {
  const api = new API();
  const found: string[] = [];
  const visit = (node: Node): void => {
    if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node) || isTemplateHead(node) || isTemplateMiddle(node) || isTemplateTail(node)) {
      found.push(node.text);
    }
    node.forEachChild(visit);
  };
  try {
    visit(api.createSourceFile("/prompts.ts", source).sourceFile);
  } finally {
    api.close();
  }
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
