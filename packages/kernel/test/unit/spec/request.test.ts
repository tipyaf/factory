import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { checkRequestSource } from "../../../src/spec/request.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const BASE = [
  "---", // 1
  "format: 1", // 2
  "id: REQ-002", // 3
  "type: feature", // 4
  "title: Demo request", // 5
  "wave: W0", // 6
  "components: [kernel]", // 7
  "---", // 8
  "## Need", // 9
  "Why it exists.", // 10
  "", // 11
  "## Scope", // 12
  "- Something.", // 13
  "", // 14
  "## Stories", // 15
  "- S-1 — First story", // 16
  "- S-2 — Second story", // 17
];

function replace(lines: readonly string[], from: string, to: string): string[] {
  return lines.map((line) => (line === from ? to : line));
}

function check(lines: readonly string[], storyFiles: readonly string[] = ["S-1.md", "S-2.md"]): readonly Problem[] {
  return checkRequestSource({ folder: "REQ-002", text: lines.join("\n"), storyFiles }).problems;
}

function brief(problems: readonly Problem[]): string[] {
  return problems.map((problem) => `${String(problem.line)} ${problem.code} ${problem.message}`);
}

describe("REQ-002/S-2 check request files", () => {
  it("REQ-002/S-2/AC-1 the delivered REQ-001 request has no problems", () => {
    const folder = join(repoRoot, ".factory", "requests", "REQ-001");
    const problems = checkRequestSource({
      folder: "REQ-001",
      text: readFileSync(join(folder, "request.md"), "utf8"),
      storyFiles: readdirSync(join(folder, "stories")),
    }).problems;
    expect(problems).toEqual([]);
  });

  it("REQ-002/S-2/AC-1 a minimal valid request has no problems", () => {
    const lines = [
      ...BASE.slice(0, 7),
      "rules: [TST-001]",
      ...BASE.slice(7, 15),
      "Each story - in order.",
      "* S-1 — First story",
      ...BASE.slice(16),
      "- S-12 — Twelfth story",
      "",
      "## Out of scope",
      "- Nothing.",
      "",
      "## Notes",
      "More.",
    ];
    const result = checkRequestSource({ folder: "REQ-002", text: lines.join("\n"), storyFiles: ["S-1.md", "S-2.md", "S-12.md", "notes.txt"] });
    expect(result.problems).toEqual([]);
    expect(result.summary).toEqual({ rules: [{ id: "TST-001", line: 8 }], components: [{ id: "kernel", line: 7 }] });
  });

  it("REQ-002/S-2/AC-2 unsupported format version", () => {
    expect(brief(check(replace(BASE, "format: 1", "format: 2")))).toEqual(["2 FORMAT_UNSUPPORTED format 2 is not supported; use 1"]);
    expect(brief(check(replace(BASE, "format: 1", 'format: "1"')))).toEqual([
      '2 FORMAT_UNSUPPORTED format "1" is not supported; use 1',
    ]);
  });

  it("REQ-002/S-2/AC-3 missing and unknown keys", () => {
    const problems = check(replace(BASE, "wave: W0", "owner: someone"));
    expect(brief(problems)).toEqual(["1 KEY_MISSING missing key `wave`", "6 UNKNOWN_KEY unknown key `owner`"]);
  });

  it("REQ-002/S-2/AC-3 every required key is checked", () => {
    for (const key of ["format", "id", "type", "title", "wave", "components"]) {
      const lines = BASE.filter((line) => !line.startsWith(`${key}:`));
      expect(brief(check(lines)), key).toEqual([`1 KEY_MISSING missing key \`${key}\``]);
    }
  });

  it("REQ-002/S-2/AC-4 ID must match its folder", () => {
    expect(brief(check(replace(BASE, "id: REQ-002", "id: REQ-009")))).toEqual([
      "3 ID_MISMATCH `id` is REQ-009 but the folder is REQ-002",
    ]);
  });

  it("REQ-002/S-2/AC-4 an ID must be REQ- and at least three digits", () => {
    for (const id of ["REQ-02", "XREQ-002", "REQ-002x", "42", "req-002"]) {
      expect(brief(check(replace(BASE, "id: REQ-002", `id: ${id}`))), id).toEqual([
        "3 ID_INVALID `id` must be `REQ-` followed by at least three digits",
      ]);
    }
    const result = checkRequestSource({ folder: "REQ-1234", text: replace(BASE, "id: REQ-002", "id: REQ-1234").join("\n"), storyFiles: ["S-1.md", "S-2.md"] });
    expect(result.problems).toEqual([]);
  });

  it("REQ-002/S-2/AC-5 sections in order", () => {
    const lines = [...BASE.slice(0, 11), ...BASE.slice(14), "", ...BASE.slice(11, 13)];
    // Need at 9, Stories at 12, Scope at 16.
    expect(brief(check(lines))).toEqual(["12 SECTION_ORDER section `Stories` must come after `Scope`"]);
  });

  it("REQ-002/S-2/AC-5 missing and unknown sections", () => {
    const lines = [...BASE.slice(0, 8), "## Design", "Notes.", ...BASE.slice(11)];
    expect(brief(check(lines))).toEqual(["9 SECTION_UNKNOWN unknown section `Design`", "9 SECTION_MISSING missing section `Need`"]);
  });

  it("REQ-002/S-2/AC-6 story list matches story files", () => {
    expect(brief(check(BASE, ["S-1.md", "S-3.md"]))).toEqual([
      "17 STORY_LIST_MISMATCH S-2 is listed but has no file",
      "15 STORY_LIST_MISMATCH S-3 has a file but is not listed",
    ]);
  });

  it("REQ-002/S-2/AC-7 invalid values", () => {
    let lines = replace(BASE, "type: feature", "type: chore");
    lines = replace(lines, "title: Demo request", 'title: "  "');
    lines = replace(lines, "components: [kernel]", "components: kernel");
    expect(brief(check(lines))).toEqual([
      "4 VALUE_INVALID `type` must be new_app, feature, bug, improvement, consultation",
      "5 VALUE_INVALID `title` must be a non-empty text",
      "7 VALUE_INVALID `components` must be a list of component names",
    ]);
    lines = replace(BASE, "wave: W0", "wave: 3");
    lines = [...lines.slice(0, 7), 'rules: ["TST-001", ""]', ...lines.slice(7)];
    expect(brief(check(lines))).toEqual([
      "6 VALUE_INVALID `wave` must be a non-empty text",
      "8 VALUE_INVALID `rules` must be a list of rule IDs",
    ]);
  });

  it("REQ-002/S-2/AC-8 malformed story item", () => {
    const item = "a story item must read `S-<n> — <title>`";
    expect(brief(check(replace(BASE, "- S-2 — Second story", "- S-2 Second")))).toEqual([
      `17 VALUE_INVALID ${item}`,
      "15 STORY_LIST_MISMATCH S-2 has a file but is not listed",
    ]);
    const lines = [...BASE, "- S-2x — Bad", "- S-3 — ", "- S-1 — Again"];
    expect(brief(check(lines))).toEqual([`18 VALUE_INVALID ${item}`, `19 VALUE_INVALID ${item}`, "20 VALUE_INVALID S-1 is listed twice"]);
  });
});

describe("REQ-066/S-1 the key `screens`", () => {
  /** The codes for a request of `type` that holds the line `screens: <value>`. */
  function codes(type: string, value: string): string[] {
    const lines = replace(BASE, "type: feature", `type: ${type}`);
    return check([...lines.slice(0, 7), `screens: ${value}`, ...lines.slice(7)]).map((problem) => problem.code);
  }

  it("REQ-066/S-1/AC-4 a bug takes `unchanged` and `changed`", () => {
    expect(codes("bug", "unchanged")).toEqual([]);
    expect(codes("bug", "changed")).toEqual([]);
  });

  it("REQ-066/S-1/AC-4 another type and another value are invalid values, not an unknown key", () => {
    expect(codes("feature", "changed")).toEqual(["VALUE_INVALID"]);
    expect(codes("bug", "maybe")).toEqual(["VALUE_INVALID"]);
  });
});
