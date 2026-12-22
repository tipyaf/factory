import { describe, expect, it } from "vitest";
import { requestSections } from "../../../src/spec/request-sections.ts";

const LINES = [
  "---",
  "format: 1",
  "id: REQ-010",
  "type: feature",
  "title: Demo",
  "wave: W0",
  "components: [kernel]",
  "---",
  "## Need",
  "First paragraph.",
  "Still the first.",
  "",
  "Second paragraph.",
  "",
  "### Sub",
  "Sub text.",
  "",
  "```text",
  "## Fake",
  "```",
  "",
  "## Scope   ",
  "- What.",
  "",
  "## Notes",
  "Last note.",
  "Last line.",
  "",
];

const TEXT = LINES.join("\n");
const CRLF_TEXT = LINES.join("\r\n");

const NEED = ["First paragraph.", "Still the first.", "", "Second paragraph.", "", "### Sub", "Sub text.", "", "```text", "## Fake", "```"].join("\n");
const NOTES = "Last note.\nLast line.";

describe("REQ-050/S-4 the text of a cited request section", () => {
  it("REQ-050/S-4/AC-2 a section holds its paragraphs, ### blocks and fenced blocks up to the next ## heading", () => {
    const [need, notes, gone] = requestSections(TEXT, ["Need", "Notes", "Gone"]);
    expect(need).toBe(NEED);
    expect(need).not.toContain("## Need");
    expect(need).not.toContain("## Scope");
    expect(notes).toBe(NOTES);
    expect(gone).toBeUndefined();
  });

  it("REQ-050/S-4/AC-2 a heading with trailing spaces is found, and \\r\\n line ends give the same texts", () => {
    expect(requestSections(TEXT, ["Scope"])).toEqual(["- What."]);
    expect(requestSections(CRLF_TEXT, ["Need", "Scope", "Notes", "Gone"])).toEqual([NEED, "- What.", NOTES, undefined]);
  });
});
