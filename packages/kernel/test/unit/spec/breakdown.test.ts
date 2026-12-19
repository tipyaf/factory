import { describe, expect, it } from "vitest";
import { checkBreakdown, readBreakdown, scopeNeeds } from "../../../src/spec/breakdown.ts";
import type { Problem } from "../../../src/spec/read.ts";

/** A request whose Scope holds three top-level items; its other sections hold list items too. */
const REQUEST = [
  "---",
  "format: 1",
  "id: REQ-010",
  "type: feature",
  "title: Arithmetic",
  "wave: W0",
  "components: [kernel]",
  "---",
  "## Need",
  "- Numbers are needed.",
  "## Scope",
  "- Alpha", // line 12, N-1
  "* Beta", // line 13, N-2
  "  continued on an indented line",
  "  - nested",
  "",
  "- Gamma", // line 17, N-3
  "## Out of scope",
  "- Not this.",
  "## Stories",
  "- S-1 — Double",
].join("\n");

const REQUEST_NO_SCOPE = REQUEST.replace(/## Scope\n[\s\S]*?(?=## Out of scope)/, "");

/** A valid breakdown of REQUEST. */
const BREAKDOWN = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Stories", // line 5
  "### S-1 — Double the input", // line 6
  "Component: kernel",
  "Depends on: none", // line 8
  "Needs: N-1",
  "",
  "### S-2 — Halve the input", // line 11
  "Component: kernel", // line 12
  "Depends on: S-1", // line 13
  "Needs: N-1, N-2", // line 14
  "",
  "### S-3 — Square the input", // line 16
  "Component: kernel",
  "Depends on: none",
  "Needs: N-3", // line 19
  "",
].join("\n");

const STORIES_LINE = 5;
const COMPONENTS = new Set(["kernel"]);

function check(text: string, requestText = REQUEST): Problem[] {
  return checkBreakdown({ folder: "REQ-010", text, requestText, componentIds: COMPONENTS });
}

/** The file line of the first line of `text` equal to `line`. */
function lineOf(text: string, line: string): number {
  const index = text.split("\n").indexOf(line);
  if (index < 0) throw new Error(`no line ${line}`);
  return index + 1;
}

/** Replaces one whole line of `text`, which must hold it. */
function swap(text: string, from: string, to: string): string {
  const lines = text.split("\n");
  const index = lines.indexOf(from);
  if (index < 0) throw new Error(`no line ${from}`);
  lines[index] = to;
  return lines.join("\n");
}

/** Replaces the line at file line `line` (1-based) by `to`, or removes it when `to` is undefined. */
function atLine(text: string, line: number, to?: string): string {
  const lines = text.split("\n");
  lines.splice(line - 1, 1, ...(to === undefined ? [] : [to]));
  return lines.join("\n");
}

/** The breakdown without the block of S-3. */
const WITHOUT_S3 = BREAKDOWN.split("### S-3")[0] ?? "";

function stories(count: number): string {
  const blocks = Array.from({ length: count }, (_, index) =>
    [`### S-${String(index + 1)} — Story ${String(index + 1)}`, "Component: kernel", "Depends on: none", "Needs: N-1, N-2, N-3", ""].join("\n"),
  );
  return ["---", "format: 1", "request: REQ-010", "---", "## Stories", ...blocks].join("\n");
}

describe("REQ-031/S-1 the needs of a request", () => {
  it("REQ-031/S-1/AC-1 the top-level items of Scope are numbered with their lines", () => {
    expect(scopeNeeds(REQUEST)).toEqual([
      { id: "N-1", text: "Alpha", line: 12 },
      { id: "N-2", text: "Beta", line: 13 },
      { id: "N-3", text: "Gamma", line: 17 },
    ]);
  });

  it("REQ-031/S-1/AC-1 a request with no Scope section has no need", () => {
    expect(REQUEST_NO_SCOPE).not.toContain("## Scope");
    expect(scopeNeeds(REQUEST_NO_SCOPE)).toEqual([]);
  });
});

describe("REQ-031/S-1 the breakdown checker and reader", () => {
  it("REQ-031/S-1/AC-2 a valid breakdown has no problem and the reader returns its stories", () => {
    expect(check(BREAKDOWN)).toEqual([]);
    expect(readBreakdown(BREAKDOWN).stories).toEqual([
      { id: "S-1", title: "Double the input", component: "kernel", dependsOn: [], needs: ["N-1"], line: 6 },
      { id: "S-2", title: "Halve the input", component: "kernel", dependsOn: ["S-1"], needs: ["N-1", "N-2"], line: 11 },
      { id: "S-3", title: "Square the input", component: "kernel", dependsOn: [], needs: ["N-3"], line: 16 },
    ]);
  });

  it("REQ-031/S-1/AC-3 the front matter, the sections and the story headings are checked", () => {
    const risks = `${BREAKDOWN}## Risks\nNone.\n`;
    const twoStories = swap(WITHOUT_S3, "### S-2 — Halve the input", "### S-3 — Halve the input");
    const cases: { name: string; text: string; code: string; line: number; alone?: boolean }[] = [
      { name: "request mismatch", text: swap(BREAKDOWN, "request: REQ-010", "request: REQ-011"), code: "REQUEST_MISMATCH", line: 3 },
      { name: "unknown key", text: swap(BREAKDOWN, "request: REQ-010", "request: REQ-010\nstatus: draft"), code: "UNKNOWN_KEY", line: 4 },
      { name: "no Stories section", text: "---\nformat: 1\nrequest: REQ-010\n---\nNo stories here.\n", code: "SECTION_MISSING", line: 5, alone: true },
      { name: "empty Stories section", text: "---\nformat: 1\nrequest: REQ-010\n---\n## Stories\n\n", code: "SECTION_EMPTY", line: STORIES_LINE, alone: true },
      { name: "unknown section", text: risks, code: "SECTION_UNKNOWN", line: lineOf(risks, "## Risks") },
      { name: "heading of another form", text: swap(BREAKDOWN, "### S-3 — Square the input", "### Story one"), code: "BREAKDOWN_STORY_HEADING", line: 16 },
      { name: "blank title", text: swap(BREAKDOWN, "### S-3 — Square the input", "### S-3 —"), code: "BREAKDOWN_STORY_HEADING", line: 16 },
      { name: "numbering gap", text: twoStories, code: "BREAKDOWN_STORY_NUMBERING", line: lineOf(twoStories, "### S-3 — Halve the input") },
      { name: "nine stories", text: stories(9), code: "BREAKDOWN_STORY_COUNT", line: STORIES_LINE },
      { name: "no story", text: "---\nformat: 1\nrequest: REQ-010\n---\n## Stories\nThe stories follow.\n", code: "BREAKDOWN_STORY_COUNT", line: STORIES_LINE },
    ];
    for (const item of cases) {
      const problems = check(item.text);
      for (const found of problems) expect(found.path, item.name).toBe("breakdown.md");
      const summary = problems.map((found) => `${String(found.line)} ${found.code}`);
      if (item.alone === true) expect(summary, item.name).toEqual([`${String(item.line)} ${item.code}`]);
      else expect(summary, item.name).toContain(`${String(item.line)} ${item.code}`);
    }
    expect(check(stories(8))).toEqual([]);
    expect(check(BREAKDOWN)).toEqual([]);
  });

  it("REQ-031/S-1/AC-4 the fields of each story and the dependency graph are checked", () => {
    const cases: { name: string; text: string; code: string; line?: number; field?: string }[] = [
      { name: "no Component line", text: atLine(BREAKDOWN, 12), code: "BREAKDOWN_STORY_FIELD", line: 11, field: "Component" },
      { name: "Component with no value", text: atLine(BREAKDOWN, 12, "Component:"), code: "BREAKDOWN_STORY_FIELD", line: 12, field: "Component" },
      { name: "two Component lines", text: atLine(BREAKDOWN, 12, "Component: kernel\nComponent: kernel"), code: "BREAKDOWN_STORY_FIELD", line: 13, field: "Component" },
      { name: "unknown component", text: atLine(BREAKDOWN, 12, "Component: web"), code: "COMPONENT_UNKNOWN", line: 12 },
      { name: "unknown dependency", text: atLine(BREAKDOWN, 13, "Depends on: S-9"), code: "DEPENDENCY_UNKNOWN", line: 13 },
      { name: "cycle of two", text: atLine(BREAKDOWN, 8, "Depends on: S-2"), code: "DEPENDENCY_CYCLE", line: 13 },
      { name: "story depending on itself", text: atLine(BREAKDOWN, 8, "Depends on: S-1"), code: "DEPENDENCY_CYCLE", line: 8 },
      { name: "no Needs line", text: atLine(BREAKDOWN, 14), code: "BREAKDOWN_STORY_FIELD", line: 11, field: "Needs" },
      { name: "need listed twice", text: atLine(BREAKDOWN, 14, "Needs: N-1, N-1, N-2"), code: "BREAKDOWN_STORY_FIELD", field: "Needs" },
      { name: "no Depends on line", text: atLine(BREAKDOWN, 13), code: "BREAKDOWN_STORY_FIELD", line: 11, field: "Depends on" },
    ];
    for (const item of cases) {
      const problems = check(item.text);
      const matching = problems.filter(
        (found) =>
          found.code === item.code &&
          (item.line === undefined || found.line === item.line) &&
          (item.field === undefined || found.message.includes(item.field)),
      );
      expect(matching.length, `${item.name}: ${JSON.stringify(problems)}`).toBeGreaterThan(0);
    }
    const cycles = check(atLine(BREAKDOWN, 8, "Depends on: S-2")).filter((found) => found.code === "DEPENDENCY_CYCLE");
    expect(cycles.map((found) => found.line)).toEqual([13]);
  });

  it("REQ-031/S-1/AC-5 every need is mapped to a story and every story to a need", () => {
    const allNeeds = BREAKDOWN.replaceAll(/^Needs: .*$/gm, "Needs: N-1, N-2, N-3");
    const noItems = REQUEST.replace(/- Alpha\n\* Beta\n {2}continued on an indented line\n {2}- nested\n\n- Gamma\n/, "Nothing listed yet.\n");
    const cases: { name: string; text: string; requestText?: string; expected: string[] }[] = [
      { name: "unknown need", text: atLine(BREAKDOWN, 19, "Needs: N-9"), expected: ["19 BREAKDOWN_NEED_UNKNOWN", `${String(STORIES_LINE)} BREAKDOWN_NEED_UNCOVERED`] },
      { name: "need of another form", text: atLine(BREAKDOWN, 19, "Needs: three"), expected: ["19 BREAKDOWN_NEED_UNKNOWN", `${String(STORIES_LINE)} BREAKDOWN_NEED_UNCOVERED`] },
      { name: "S-3 removed", text: WITHOUT_S3, expected: [`${String(STORIES_LINE)} BREAKDOWN_NEED_UNCOVERED`] },
      { name: "every story lists every need", text: allNeeds, expected: [] },
      { name: "no need in the request", text: BREAKDOWN, requestText: noItems, expected: [`${String(STORIES_LINE)} BREAKDOWN_NO_SCOPE`] },
    ];
    expect(scopeNeeds(noItems)).toEqual([]);
    for (const item of cases) {
      const problems = check(item.text, item.requestText);
      expect(problems.map((found) => `${String(found.line)} ${found.code}`).sort(), item.name).toEqual([...item.expected].sort());
      for (const found of problems) {
        expect(found.path, item.name).toBe("breakdown.md");
        if (found.code === "BREAKDOWN_NEED_UNCOVERED") expect(found.message, item.name).toContain("N-3");
      }
    }
    const uncovered = check(WITHOUT_S3).find((found) => found.code === "BREAKDOWN_NEED_UNCOVERED");
    expect(uncovered?.message).toContain("Gamma");
    const noScope = check(BREAKDOWN, noItems).find((found) => found.code === "BREAKDOWN_NO_SCOPE");
    expect(noScope?.message).toContain("no list item in Scope");

    const head = "Gamma is a long need whose first sixty characters stay okay "; // 60 characters
    const tail = "and these thirty go away TAILX"; // 30 characters
    expect(head).toHaveLength(60);
    expect(tail).toHaveLength(30);
    const long = check(WITHOUT_S3, REQUEST.replace("- Gamma", `- ${head}${tail}`)).find((found) => found.code === "BREAKDOWN_NEED_UNCOVERED");
    expect(long?.message).toContain("N-3");
    expect(long?.message).toContain(head.trimEnd());
    expect(long?.message).not.toContain("TAILX");
    expect(long?.message).not.toContain("and these");
  });

  it("REQ-031/S-1/AC-5 a Needs field that names no need is a problem", () => {
    const allNeeds = BREAKDOWN.replaceAll(/^Needs: .*$/gm, "Needs: N-1, N-2, N-3");
    for (const needs of ["Needs: none", "Needs: ,"]) {
      const problems = check(atLine(allNeeds, 19, needs));
      const atField = problems.filter(
        (found) => found.line === 19 && (found.code === "BREAKDOWN_NEED_UNKNOWN" || found.code === "BREAKDOWN_STORY_FIELD"),
      );
      expect(atField.length, `${needs}: ${JSON.stringify(problems)}`).toBeGreaterThan(0);
    }
  });

  it("REQ-031/S-1/AC-5 the cut of an uncovered need's text keeps whole characters", () => {
    const emoji = "\u{1F600}";
    const head = `${"x".repeat(59)}${emoji}`; // 60 characters, 61 code units
    const uncovered = check(WITHOUT_S3, REQUEST.replace("- Gamma", `- ${head} tail`)).find((found) => found.code === "BREAKDOWN_NEED_UNCOVERED");
    const message = uncovered?.message ?? "";
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(message), message).toBe(false);
    expect(message).toContain(head);
    expect(message).not.toContain("tail");
  });

  it("REQ-031/S-1/AC-3 a zero-padded story number is not a story heading of the form S-<n>", () => {
    const text = swap(BREAKDOWN, "### S-1 — Double the input", "### S-01 — Double the input");
    const problems = check(text);
    const atHeading = problems.filter(
      (found) => found.line === 6 && (found.code === "BREAKDOWN_STORY_HEADING" || found.code === "BREAKDOWN_STORY_NUMBERING"),
    );
    expect(atHeading.length, JSON.stringify(problems)).toBeGreaterThan(0);
  });

  it("REQ-031/S-1/AC-3 a second Stories section is not silently ignored", () => {
    const text = `${BREAKDOWN}## Stories\n### S-4 — Cube the input\nComponent: web\nDepends on: S-7\n`;
    const second = text.split("\n").lastIndexOf("## Stories") + 1;
    const problems = check(text);
    for (const found of problems) expect(found.path).toBe("breakdown.md");
    expect(
      problems.filter((found) => found.line >= second),
      JSON.stringify(problems),
    ).not.toEqual([]);
  });

  it("REQ-031/S-1/AC-2 the reader returns the stories of a body whose front matter is not valid YAML", () => {
    const text = swap(BREAKDOWN, "request: REQ-010", "request: [REQ-010");
    expect(readBreakdown(text).stories).toEqual([
      { id: "S-1", title: "Double the input", component: "kernel", dependsOn: [], needs: ["N-1"], line: 6 },
      { id: "S-2", title: "Halve the input", component: "kernel", dependsOn: ["S-1"], needs: ["N-1", "N-2"], line: 11 },
      { id: "S-3", title: "Square the input", component: "kernel", dependsOn: [], needs: ["N-3"], line: 16 },
    ]);
  });
});
