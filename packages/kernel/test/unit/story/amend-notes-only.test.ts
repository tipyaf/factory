import { describe, expect, it } from "vitest";
import { notesOnly, verifierTargets } from "../../../src/story/amend.ts";

const TEXT = [
  "---",
  "format: 1",
  "id: S-2",
  "request: REQ-010",
  "title: Square",
  "component: kernel",
  "depends_on: [S-1]",
  "rules: [TST-001]",
  "---",
  "## Behaviour",
  "Square.",
  "## Acceptance criteria",
  "### AC-1 — Squares",
  "Given a number",
  "When it is used",
  "Then it works",
  "Level: unit",
  "",
  "## Out of scope",
  "- Cubes.",
  "## Notes",
  "The square lives in square.ts.",
  "",
].join("\n");

describe("REQ-028/S-3 a change confined to Notes", () => {
  it("REQ-028/S-3/AC-1 is true for a Notes sentence, a removed Notes and other line endings", () => {
    expect(notesOnly(TEXT, TEXT.replace("The square lives in square.ts.", "The square lives in square.ts. It is exact."))).toBe(true);
    expect(notesOnly(TEXT, TEXT.replace("## Notes\nThe square lives in square.ts.\n", ""))).toBe(true);
    expect(notesOnly(TEXT, TEXT.replaceAll("\n", "\r\n"))).toBe(true);
  });

  it("REQ-028/S-3/AC-1 is false for a reworded AC, a changed depends_on, a changed Out of scope and no before", () => {
    expect(notesOnly(TEXT, TEXT.replace("### AC-1 — Squares", "### AC-1 — Squares a number"))).toBe(false);
    expect(notesOnly(TEXT, TEXT.replace("depends_on: [S-1]", "depends_on: []"))).toBe(false);
    expect(notesOnly(TEXT, TEXT.replace("- Cubes.", "- Cubes and roots."))).toBe(false);
    expect(notesOnly(TEXT, TEXT.replace("## Behaviour\nSquare.", "## Behaviour\n    Square."))).toBe(false);
    expect(notesOnly(undefined, TEXT)).toBe(false);
  });
});

const TARGETS = ["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-3"];

describe("REQ-028/S-3 the targets that get the verifier", () => {
  it("REQ-028/S-3/AC-2 keeps the unlanded targets and the landed ones with a real change", () => {
    const result = verifierTargets({
      targets: TARGETS,
      landed: ["REQ-010/S-1", "REQ-010/S-3"],
      notesOnlyChange: { "REQ-010/S-1": true, "REQ-010/S-2": false, "REQ-010/S-3": false },
    });
    expect(result).toEqual(["REQ-010/S-2", "REQ-010/S-3"]);
  });

  it("REQ-028/S-3/AC-2 returns nothing when all landed with Notes-only changes, and every target when none landed", () => {
    const allNotes = { "REQ-010/S-1": true, "REQ-010/S-2": true, "REQ-010/S-3": true };
    expect(verifierTargets({ targets: TARGETS, landed: TARGETS, notesOnlyChange: allNotes })).toEqual([]);
    expect(verifierTargets({ targets: TARGETS, landed: [], notesOnlyChange: allNotes })).toEqual(TARGETS);
  });
});
