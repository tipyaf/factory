import { describe, expect, it } from "vitest";
import { securityItems } from "../../../src/gate/security-items.ts";
import { readSecurityChecklistPath } from "../../../src/spec/project.ts";
import type { Problem } from "../../../src/spec/read.ts";

type Input = Parameters<typeof securityItems>[0];

const CHECKLIST_PATH = "docs/security-checklist.md";
const CITE_FORM = "Items this request cites:";
const REASON_FORM = "No security item:";

/** `SEC-002` is in a second cell and `SEC-003` in the prose: neither is an item of the checklist. */
const CHECKLIST = [
  "# Security checklist",
  "",
  "SEC-003 is planned.",
  "",
  "| Id | Requirement |",
  "|---|---|",
  "| SEC-001 | No secret in a record, see SEC-002 |",
  "| SEC-149 | The last ordinary item |",
  "",
  "## Process",
  "",
  "| Id | Requirement |",
  "|---|---|",
  "| SEC-150 | The gate names an item |",
  "",
].join("\n");

const EMPTY_CHECKLIST = "# Security checklist\n\nSEC-001 is planned.\n\n| Id | Requirement |\n|---|---|\n";

function plan(wave: string, request = "REQ-010"): string {
  return ["format: 1", "lots:", `  - id: "${wave.slice(1)}.1"`, `    wave: ${wave}`, `    requests: [${request}]`, '    summary: "A lot"', ""].join("\n");
}

function requestText(options: { readonly wave?: string; readonly outOfScope?: string; readonly notes?: string } = {}): string {
  return [
    "---",
    "format: 1",
    "id: REQ-010",
    "type: feature",
    "title: Demo",
    `wave: ${options.wave ?? "W3"}`,
    "components: [kernel]",
    "---",
    "## Need",
    "Why.",
    "## Scope",
    "- What.",
    "## Out of scope",
    options.outOfScope ?? "- Nothing.",
    "## Stories",
    "- S-1 — First",
    "## Notes",
    "The order is free.",
    options.notes ?? "",
    "",
  ].join("\n");
}

function check(input: Partial<Input>): ReturnType<typeof securityItems> {
  return securityItems({ request: "REQ-010", requestText: requestText(), stories: 1, planText: plan("W3"), checklistPath: CHECKLIST_PATH, checklistText: CHECKLIST, ...input });
}

function codes(problems: readonly Problem[]): string[] {
  return problems.map((problem) => problem.code);
}

/** The codes of the problems of a W3 request with these notes. */
function notesCodes(notes: string): string[] {
  return codes(check({ requestText: requestText({ notes }) }).problems);
}

/** The line number, from 1, of the first line of `text` that holds `part`. */
function lineOf(text: string, part: string): number {
  return text.split("\n").findIndex((line) => line.includes(part)) + 1;
}

const NOTHING = { problems: [], warnings: [] };

describe("REQ-057/S-3 the security items of a request", () => {
  it("REQ-057/S-3/AC-1 a known cited item or a written reason gives no problem", () => {
    for (const notes of ["**Items this request cites**: SEC-001", "- **Items this request cites**: SEC-001, SEC-150.", "No security item: it changes text only.", "- **No security item**: it changes text only."]) {
      expect(check({ requestText: requestText({ notes }) }), notes).toEqual(NOTHING);
    }
  });

  it("REQ-057/S-3/AC-1 no ordinary item and no reason is refused, and so is an item the checklist does not have", () => {
    const missing = [
      requestText({ notes: "**Items this request cites**: SEC-150" }),
      requestText({ outOfScope: "**Items this request cites**: SEC-001" }),
      requestText({ notes: "SEC-001 is for a later request." }),
      requestText({ notes: "No security item: none" }),
    ];
    for (const text of missing) {
      const result = check({ requestText: text });
      expect(codes(result.problems), text).toEqual(["SECURITY_ITEM_MISSING"]);
      expect(result.problems[0]?.message).toContain(CITE_FORM);
      expect(result.problems[0]?.message).toContain(REASON_FORM);
      expect(result.problems[0]?.path).toMatch(/request\.md$/);
    }

    const text = requestText({ notes: "No security item: it changes text only.\n**Items this request cites**: SEC-001, SEC-999" });
    const { problems } = check({ requestText: text });
    expect(codes(problems)).toEqual(["SECURITY_ITEM_UNKNOWN"]);
    expect(problems[0]?.message).toContain("SEC-999");
    expect(problems[0]?.line).toBe(lineOf(text, "SEC-999"));
    expect(problems[0]?.path).toMatch(/request\.md$/);
  });

  it("REQ-057/S-3/AC-1 the limits: ten characters of reason, SEC-149 against SEC-150, the first cell of a table row", () => {
    expect(notesCodes("No security item:   123456789   ")).toEqual(["SECURITY_ITEM_MISSING"]);
    expect(notesCodes("No security item: 1234567890")).toEqual([]);
    expect(notesCodes("Items this request cites: SEC-149")).toEqual([]);
    expect(notesCodes("Items this request cites: SEC-001, SEC-002, SEC-003")).toEqual(["SECURITY_ITEM_UNKNOWN", "SECURITY_ITEM_UNKNOWN"]);
    expect(notesCodes("Items this request cites: SEC-999").sort()).toEqual(["SECURITY_ITEM_MISSING", "SECURITY_ITEM_UNKNOWN"]);
  });

  it("REQ-057/S-3/AC-2 a request outside W3 to W5 is not checked, and more than five stories only warn", () => {
    const early = requestText({ wave: "W2" });
    expect(check({ requestText: early, planText: plan("W2") })).toEqual(NOTHING);
    expect(check({ requestText: early, planText: undefined, checklistPath: undefined, checklistText: undefined })).toEqual(NOTHING);
    expect(check({ requestText: requestText({ wave: "W6" }), planText: plan("W6") })).toEqual(NOTHING);

    const cited = { requestText: requestText({ wave: "W4", notes: "Items this request cites: SEC-001" }), planText: plan("W4") };
    expect(check({ ...cited, stories: 5 })).toEqual(NOTHING);
    const six = check({ ...cited, stories: 6 });
    expect(six.problems).toEqual([]);
    expect(codes(six.warnings)).toEqual(["REQUEST_STORIES_MANY"]);
    expect(six.warnings[0]?.message).toMatch(/\b6\b/);
    expect(six.warnings[0]?.path).toMatch(/request\.md$/);
  });

  it("REQ-057/S-3/AC-2 what cannot be read is one problem alone, and a W3 request in no lot is checked", () => {
    const early = requestText({ wave: "W2" });
    const none = { checklistPath: undefined, checklistText: undefined };
    const cases: readonly (readonly [string, Partial<Input>, string, RegExp])[] = [
      ["W2, no plan, a checklist path", { requestText: early, planText: undefined }, "SECURITY_PLAN_MISSING", /^\.factory\/plan\.yaml$/],
      ["W3, no plan, no checklist path", { planText: undefined, ...none }, "SECURITY_PLAN_MISSING", /^\.factory\/plan\.yaml$/],
      ["W2, malformed plan", { requestText: early, planText: "format: 1\nlots: [\n" }, "SECURITY_PLAN_INVALID", /^\.factory\/plan\.yaml$/],
      ["W3, malformed plan, no checklist", { planText: "format: 1\nlots: text\n", ...none }, "SECURITY_PLAN_INVALID", /^\.factory\/plan\.yaml$/],
      ["W5 lot, unreadable checklist", { requestText: early, planText: plan("W5"), checklistText: undefined }, "SECURITY_CHECKLIST_MISSING", /^\.factory\/project\.yaml$/],
      ["W5 lot, no checklist path", { requestText: early, planText: plan("W5"), ...none }, "SECURITY_CHECKLIST_MISSING", /^\.factory\/project\.yaml$/],
      ["W5 lot, checklist with no item", { requestText: early, planText: plan("W5"), checklistText: EMPTY_CHECKLIST }, "SECURITY_CHECKLIST_MISSING", /^\.factory\/project\.yaml$/],
      ["wave w3", { requestText: requestText({ wave: "w3" }) }, "SECURITY_WAVE_UNKNOWN", /request\.md$/],
      ["wave W7, no plan", { requestText: requestText({ wave: "W7" }), planText: undefined, ...none }, "SECURITY_WAVE_UNKNOWN", /request\.md$/],
      ["no front matter", { requestText: "## Need\nWhy.\n" }, "SECURITY_WAVE_UNKNOWN", /request\.md$/],
      ["wave is an alias without its anchor", { requestText: requestText({ wave: "*w" }) }, "SECURITY_WAVE_UNKNOWN", /request\.md$/],
      ["W3 in no lot", { planText: plan("W3", "REQ-011") }, "SECURITY_ITEM_MISSING", /request\.md$/],
      ["W2 in a W5 lot", { requestText: early, planText: plan("W5") }, "SECURITY_ITEM_MISSING", /request\.md$/],
    ];
    for (const [name, input, code, path] of cases) {
      const { problems } = check(input);
      expect(codes(problems), name).toEqual([code]);
      expect(problems[0]?.path, name).toMatch(path);
    }

    const unresolved = { planText: plan("W3").replace('"A lot"', "*missing") };
    expect(unresolved.planText).toContain("summary: *missing");
    expect(() => check(unresolved), "an unresolved alias in the plan").not.toThrow();
    const { problems } = check(unresolved);
    expect(codes(problems)).toEqual(["SECURITY_PLAN_INVALID"]);
    expect(problems[0]?.path).toBe(".factory/plan.yaml");
  });

  it("REQ-057/S-3/AC-2 the checklist path is trimmed, and undefined when absent, empty or not a text", () => {
    expect(readSecurityChecklistPath(`format: 1\npaths:\n  security_checklist: "  ${CHECKLIST_PATH} "\n`)).toBe(CHECKLIST_PATH);
    for (const text of ["format: 1\n", "paths:\n  decisions: docs/decisions\n", 'paths:\n  security_checklist: ""\n', 'paths:\n  security_checklist: "  "\n', "paths:\n  security_checklist: 3\n", "paths: text\n"]) {
      expect(readSecurityChecklistPath(text), text).toBeUndefined();
    }
  });
});
