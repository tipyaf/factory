import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { breakdownPlan, breakdownPrompt, breakdownWritablePaths } from "../../../src/story/planner.ts";
import { hasStep, type StepRecord } from "../../../src/story/steps.ts";
import { repoTemplates } from "../../support/prompt-templates.ts";

const FRONT_MATTER = ["---", "format: 1", "id: REQ-010", "type: feature", "title: Arithmetic", "wave: W0", "components: [kernel]", "rules: [TST-001]", "---"];

/** A request text from its front matter lines and body lines. */
function text(front: readonly string[], body: readonly string[]): string {
  return [...front, ...body, ""].join("\n");
}

const NEED = ["## Need", "Numbers."];
const SCOPE = ["## Scope", "- Double a number.", "- Halve a number."];

function problemsOf(result: unknown): readonly Problem[] {
  return Array.isArray(result) ? (result as Problem[]) : (result as { readonly problems: readonly Problem[] }).problems;
}

function plan(requestText: string | undefined, existing: readonly string[] = []): readonly Problem[] {
  return problemsOf(breakdownPlan({ request: "REQ-010", requestText, existing }));
}

describe("REQ-031/S-4 the planner's plan, paths, prompt and steps", () => {
  it("REQ-031/S-4/AC-1 the run refuses a request that is absent, has breakdown or later files, or is invalid", () => {
    const valid = text(FRONT_MATTER, [...NEED, ...SCOPE, "## Stories", ""]);
    const cases: readonly [string, string | undefined, readonly string[], string, string][] = [
      ["absent", undefined, [], "BREAKDOWN_WRITE_REQUEST_MISSING", ".factory/requests/REQ-010/request.md not found"],
      [
        "a breakdown",
        valid,
        ["breakdown.md"],
        "BREAKDOWN_WRITE_EXISTS",
        "REQ-010 already has breakdown files (breakdown.md); change them by hand, then run fx spec amend",
      ],
      ["a breakdown checklist", valid, ["checklists/breakdown.yaml"], "BREAKDOWN_WRITE_EXISTS", "checklists/breakdown.yaml"],
      ["a plan", valid, ["architecture.md"], "BREAKDOWN_WRITE_LATER_EXIST", "REQ-010 already has architecture.md; the breakdown comes before them"],
      ["a story file", valid, ["stories/S-1.md"], "BREAKDOWN_WRITE_LATER_EXIST", "stories/S-1.md"],
      ["no Need line", text(FRONT_MATTER, ["## Need", "  ", ...SCOPE, "## Stories"]), [], "BREAKDOWN_WRITE_REQUEST_INVALID", "Need"],
      ["no Scope item", text(FRONT_MATTER, [...NEED, "## Scope", "Double and halve.", "## Stories"]), [], "BREAKDOWN_WRITE_REQUEST_INVALID", "Scope"],
      [
        "no components",
        text(
          FRONT_MATTER.filter((line) => !line.startsWith("components:")),
          [...NEED, ...SCOPE, "## Stories"],
        ),
        [],
        "BREAKDOWN_WRITE_REQUEST_INVALID",
        "components",
      ],
    ];
    for (const [name, requestText, existing, code, named] of cases) {
      const problems = plan(requestText, existing);
      expect(
        problems.map((item) => item.code),
        name,
      ).toEqual([code]);
      expect(problems[0]?.message, name).toContain(named);
    }
    // The check that the four writing agents share: each problem whole, and in order.
    const path = ".factory/requests/REQ-010/request.md";
    const code = "BREAKDOWN_WRITE_REQUEST_INVALID";
    expect(plan(text(FRONT_MATTER, ["## Need", "  ", "## Scope", "", "## Extra"]))).toEqual([
      { path, line: 14, code, message: "unknown section `Extra`" },
      { path, line: 10, code, message: "section `Need` has no text" },
      { path, line: 12, code, message: "section `Scope` has no text" },
    ]);
    expect(plan(valid, ["checklists/breakdown.yaml", "architecture.md"]).map((item) => item.code)).toEqual(["BREAKDOWN_WRITE_EXISTS"]);
  });

  it("REQ-031/S-4/AC-1 a request with an empty Stories section or none at all is ready", () => {
    expect(plan(text(FRONT_MATTER, [...NEED, ...SCOPE, "## Stories", ""]))).toEqual([]);
    expect(plan(text(FRONT_MATTER, [...NEED, ...SCOPE]))).toEqual([]);
  });

  it("REQ-031/S-4/AC-2 the writable paths and the prompt", () => {
    const paths = breakdownWritablePaths("REQ-010");
    expect([...paths].sort()).toEqual([".factory/requests/REQ-010/breakdown.md", ".factory/requests/REQ-010/checklists/breakdown.yaml"]);
    const requestText = text(FRONT_MATTER, [...NEED, ...SCOPE, "Request body marker 8c1e."]);
    const prompt = breakdownPrompt({
      request: "REQ-010",
      requestPath: ".factory/requests/REQ-010/request.md",
      requestText,
      components: { kernel: { path: "packages/kernel" } },
      rules: [
        { id: "TST-001", text: "Each test title starts with the full AC ID." },
        { id: "CODE-004", text: "Decisions live in pure functions." },
      ],
      writablePaths: paths,
      templates: repoTemplates(),
    });
    for (const term of [
      "Request body marker 8c1e.",
      ".factory/requests/REQ-010/request.md",
      "kernel",
      "packages/kernel",
      "TST-001",
      "Each test title starts with the full AC ID.",
      "CODE-004",
      "Decisions live in pure functions.",
      "docs/bootstrap/02-spec-format.md",
      ...paths,
      "fx spec check .factory/requests/REQ-010",
      "run no gate",
      "change no part of request.md",
    ]) {
      expect(prompt, term).toContain(term);
    }
    const lines: readonly string[] = prompt.split("\n");
    for (const [id, need] of [
      ["N-1", "Double a number."],
      ["N-2", "Halve a number."],
    ] as const) {
      expect(
        lines.some((line) => line.includes(id) && line.indexOf(need) > line.indexOf(id)),
        `${id} then ${need}`,
      ).toBe(true);
    }
    expect(prompt).not.toContain("{{");
  });

  it("REQ-031/S-4/AC-2 hasStep finds a breakdown_written record with its files and problems, and a breakdown_gated record", () => {
    const files = ["breakdown.md", "checklists/breakdown.yaml"].map((name) => `.factory/requests/REQ-010/${name}`);
    const written: StepRecord = {
      at: "2026-12-18T10:00:00.000Z",
      level: "L0",
      target: "REQ-010",
      step: "breakdown_written",
      result: "fail",
      files,
      problems: [{ path: "", line: 1, code: "BREAKDOWN_WRITE_FAILED", message: "x" }],
    };
    const gated: StepRecord = { at: "2026-12-18T10:01:00.000Z", level: "L0", target: "REQ-010", step: "breakdown_gated" };
    expect(written.files).toHaveLength(2);
    expect(hasStep([written, gated], "REQ-010", "breakdown_written")).toBe(true);
    expect(hasStep([written, gated], "REQ-010", "breakdown_gated")).toBe(true);
    expect(hasStep([gated], "REQ-010", "breakdown_written")).toBe(false);
  });
});
