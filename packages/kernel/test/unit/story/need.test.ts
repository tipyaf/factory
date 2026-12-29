import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { appendNeed } from "../../../src/story/need.ts";

const ANSWER = "The user waits 3 days (see records).";
const FRONT = "---\nformat: 1\nid: REQ-010\ntype: bug\ntitle: Slow page\nwave: W3\ncomponents: [kernel]\n---\n";
const AFTER = "## Scope\n- Slow page\n\n## Stories\nNone yet.\n";

/** REQ-010 whose Need is `need`, with a blank line before the Scope. */
function request(need: string): string {
  return `${FRONT}## Need\n${need}\n\n${AFTER}`;
}

const TWO_LINES = "The page is slow.\nAda reads it each day.";

function append(text: string, answer: string): { readonly text?: string | undefined; readonly problems: readonly Problem[] } {
  return appendNeed(text, answer);
}

describe("REQ-076/S-5 the answer of a person is added to the Need", () => {
  it("REQ-076/S-5/AC-2 the answer is a new paragraph at the end of the Need, word for word and once", () => {
    const added = append(request(TWO_LINES), ANSWER);
    expect(added.problems).toEqual([]);
    expect(added.text).toBe(request(`${TWO_LINES}\n\n${ANSWER}`));

    const again = append(added.text ?? "", ANSWER);
    expect(again.problems).toEqual([]);
    expect(again.text).toBe(added.text);
  });

  it("REQ-076/S-5/AC-2 a text that could add or hide a section gives a problem and no text", () => {
    const refused = ["## Scope", "Text <!-- hidden", "Text.\n```\ncode", "Text.\n# Title", "Text.\n~~~\ncode\n```"];
    for (const answer of refused) {
      const result = append(request(TWO_LINES), answer);
      expect.soft(result.text, answer).toBeUndefined();
      expect.soft(result.problems.length, answer).toBeGreaterThan(0);
      for (const item of result.problems) expect.soft(item.code, answer).toMatch(/^[A-Z][A-Z_]+$/);
    }
  });

  it("REQ-076/S-5/AC-2 the end of the Need is found past a heading in a fence, and only a whole paragraph is the same answer", () => {
    const fenced = "The page is slow.\n```\n## Scope\n```";
    expect(append(request(fenced), ANSWER).text).toBe(request(`${fenced}\n\n${ANSWER}`));

    // The last paragraph only ends with the same words.
    const longer = `Ada said: ${ANSWER}`;
    expect(append(request(longer), ANSWER).text).toBe(request(`${longer}\n\n${ANSWER}`));

    // Signs that a replacement pattern would read, a closed fence and a blank line are kept as they are.
    const signs = "It costs $& and $1.\n\n```\ncode\n```\nMore.";
    const added = append(request(TWO_LINES), signs).text;
    expect(added).toBe(request(`${TWO_LINES}\n\n${signs}`));
    expect(append(added ?? "", signs).text).toBe(added);

    // A lone carriage return is kept, and the same answer is still found.
    const carriage = "Ada waits.\rBob too.";
    const once = append(request(TWO_LINES), carriage).text;
    expect(once).toBe(request(`${TWO_LINES}\n\n${carriage}`));
    expect(append(once ?? "", carriage).text).toBe(once);
  });
});
