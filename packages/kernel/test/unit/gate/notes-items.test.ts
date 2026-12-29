import { describe, expect, it } from "vitest";
import { noteItems, requestAsJudged } from "../../../src/gate/notes-items.ts";
import { newRequestText } from "../../../src/story/request-new.ts";

const SECURITY_LINE = "No security item: it changes one page only.";
const PROBE_LINE = "No probe: it changes one page only.";
const PERSON = "Ada asked for this before the end of the month.";
const NOTHING_WRITTEN = { written: false, lines: [] };
const WRITTEN = { written: true, lines: [SECURITY_LINE, PROBE_LINE] };
const THREE_STORIES = "- S-1 — Read the page\n- S-2 — Change the page\n- S-3 — Show the page";

const NEW_REQUEST = newRequestText("REQ-010", {
  type: "feature",
  title: "One page",
  wave: "W3",
  components: ["kernel"],
  // A line of the Need that reads as a recorded one: only a line of `Notes` is ever left out.
  need: `Readers miss the page.\n${PROBE_LINE}`,
});

function withNotes(...lines: readonly string[]): string {
  return `${NEW_REQUEST}\n## Notes\n${lines.join("\n")}\n`;
}

function items(text: string, checklist: boolean): readonly string[] {
  const found: readonly string[] = noteItems(text, checklist);
  return found;
}

function judged(text: string, accepted: { readonly written: boolean; readonly lines: readonly string[] }): string {
  const result: string = requestAsJudged(text, accepted);
  return result;
}

describe("REQ-076/S-1 the items the lines of Notes ask of the verifier", () => {
  it("REQ-076/S-1/AC-1 a security line and a `No probe:` line each ask for their item, in this order", () => {
    expect(items(withNotes("**Items this request cites**: SEC-001", "**Probe**: probe.md"), true)).toEqual(["security-line-true"]);
    expect(items(withNotes(SECURITY_LINE, `- ${PROBE_LINE}`), true)).toEqual(["security-line-true", "probe-line-true"]);
    expect(items(withNotes(`- ${PROBE_LINE}`, SECURITY_LINE), true)).toEqual(["security-line-true", "probe-line-true"]);
  });

  it("REQ-076/S-1/AC-1 no line at the start of a line of Notes asks for nothing, and no checklist asks for no security item", () => {
    // The Need of this request holds a `No probe:` line, and the note names both forms inside a sentence.
    expect(items(withNotes(PERSON, `The writer adds "${SECURITY_LINE}" or "${PROBE_LINE}"`), true)).toEqual([]);
    expect(items(NEW_REQUEST, true)).toEqual([]);
    expect(items(withNotes(SECURITY_LINE, `- ${PROBE_LINE}`), false)).toEqual(["probe-line-true"]);
  });
});

describe("REQ-076/S-1 the request the breakdown and plan verdicts read", () => {
  it("REQ-076/S-1/AC-4 the text before and after a writer's run is the same", () => {
    expect(NEW_REQUEST).toContain("## Stories\nNone yet.\n");
    const before = withNotes(PERSON);
    const after = withNotes(PERSON, SECURITY_LINE, PROBE_LINE).replace("None yet.", THREE_STORIES);
    const first = judged(before, NOTHING_WRITTEN);
    expect(judged(after, WRITTEN)).toBe(first);
    expect(first).toContain(PERSON);
    expect(first).toContain(`Readers miss the page.\n${PROBE_LINE}`);
    expect(first).toContain("## Scope\n- One page");

    const bare = NEW_REQUEST.replace("\n## Stories\nNone yet.\n", "");
    expect(bare).not.toContain("## Stories");
    const filled = `${bare}\n## Stories\n${THREE_STORIES}\n\n## Notes\n${SECURITY_LINE}\n${PROBE_LINE}\n`;
    const second = judged(bare, NOTHING_WRITTEN);
    expect(judged(filled, WRITTEN)).toBe(second);
    expect(second).toContain("## Scope\n- One page");

    // A writer puts `Stories` between two sections, whether or not a blank line parts them.
    const head = "---\nformat: 1\nid: REQ-010\n---\n## Need\nN\n\n## Scope\n- One page\n";
    const tail = "## Out of scope\n- Two pages\n";
    for (const gap of ["\n", ""]) {
      const between = `${head}\n## Stories\n${THREE_STORIES}\n\n${tail}`;
      expect(judged(between, WRITTEN), `gap ${JSON.stringify(gap)}`).toBe(judged(`${head}${gap}${tail}`, NOTHING_WRITTEN));
    }
  });

  it("REQ-076/S-1/AC-4 a line a person wrote is never left out", () => {
    const own = "No probe: Ada looked at the page and saw no need for one.";
    const after = withNotes(PERSON, own, SECURITY_LINE, PROBE_LINE).replace("None yet.", THREE_STORIES);
    const text = judged(after, WRITTEN);
    expect(text).toContain(`## Notes\n${PERSON}\n${own}`);
    expect(text).not.toContain(SECURITY_LINE);
    expect(text).toBe(judged(withNotes(PERSON, own), NOTHING_WRITTEN));

    // Nothing recorded: the same lines and the same list of stories are a person's.
    const person = judged(after, NOTHING_WRITTEN);
    for (const line of [PERSON, own, SECURITY_LINE, PROBE_LINE, THREE_STORIES]) expect(person).toContain(line);
  });
});
