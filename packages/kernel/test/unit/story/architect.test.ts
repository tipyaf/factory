import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { architectPlan, architectPrompt, architectWritablePaths } from "../../../src/story/architect.ts";
import { hasStep, type StepRecord } from "../../../src/story/steps.ts";
import { repoTemplates } from "../../support/prompt-templates.ts";

const FRONT_MATTER = ["---", "format: 1", "id: REQ-010", "type: feature", "title: Arithmetic", "wave: W0", "components: [kernel]", "rules: [TST-001]", "---"];

/** A request text from its front matter lines and body lines. */
function text(front: readonly string[], body: readonly string[]): string {
  return [...front, ...body, ""].join("\n");
}

const NEED = ["## Need", "Numbers."];
const SCOPE = ["## Scope", "- Double and half."];

function problemsOf(result: unknown): readonly Problem[] {
  return Array.isArray(result) ? (result as Problem[]) : (result as { readonly problems: readonly Problem[] }).problems;
}

function plan(requestText: string | undefined, existing: readonly string[] = []): readonly Problem[] {
  return problemsOf(architectPlan({ request: "REQ-010", requestText, existing }));
}

describe("REQ-030/S-5 the architect's plan, paths, prompt and steps", () => {
  it("REQ-030/S-5/AC-1 the plan refuses a request that is absent, has plan or story files, or is invalid", () => {
    const valid = text(FRONT_MATTER, [...NEED, ...SCOPE, "## Stories", ""]);
    const cases: readonly [string, string | undefined, readonly string[], string, string][] = [
      ["absent", undefined, [], "ARCH_WRITE_REQUEST_MISSING", ".factory/requests/REQ-010/request.md not found"],
      ["a plan", valid, ["architecture.md"], "ARCH_WRITE_EXISTS", "REQ-010 already has plan files (architecture.md); change them by hand, then run fx spec amend"],
      ["a proposal", valid, ["adr/P-1.md"], "ARCH_WRITE_EXISTS", "adr/P-1.md"],
      ["a story file", valid, ["stories/S-1.md"], "ARCH_WRITE_STORIES_EXIST", "REQ-010 already has stories (stories/S-1.md); the plan comes before them"],
      ["no Need line", text(FRONT_MATTER, ["## Need", "  ", ...SCOPE, "## Stories"]), [], "ARCH_WRITE_REQUEST_INVALID", "Need"],
      ["no components", text(FRONT_MATTER.filter((line) => !line.startsWith("components:")), [...NEED, ...SCOPE, "## Stories"]), [], "ARCH_WRITE_REQUEST_INVALID", "components"],
    ];
    for (const [name, requestText, existing, code, named] of cases) {
      const problems = plan(requestText, existing);
      expect(problems.map((item) => item.code), name).toEqual([code]);
      expect(problems[0]?.message, name).toContain(named);
    }
    expect(plan(valid, ["checklists/architecture.yaml", "stories/S-1.md"]).map((item) => item.code)).toEqual(["ARCH_WRITE_EXISTS"]);
  });

  it("REQ-030/S-5/AC-1 a request with an empty Stories section or none at all is ready", () => {
    expect(plan(text(FRONT_MATTER, [...NEED, ...SCOPE, "## Stories", ""]))).toEqual([]);
    expect(plan(text(FRONT_MATTER, [...NEED, ...SCOPE]))).toEqual([]);
  });

  it("REQ-030/S-5/AC-2 the writable paths and the prompt", () => {
    const paths = architectWritablePaths("REQ-010");
    expect([...paths].sort()).toEqual(
      [".factory/requests/REQ-010/architecture.md", ".factory/requests/REQ-010/adr/P-*.md", ".factory/requests/REQ-010/checklists/architecture.yaml"].sort(),
    );
    expect(paths).not.toContain(".factory/requests/REQ-010/request.md");
    const requestText = text(FRONT_MATTER, [...NEED, ...SCOPE, "Request body marker 4d2b."]);
    const prompt = architectPrompt({
      request: "REQ-010",
      requestPath: ".factory/requests/REQ-010/request.md",
      requestText,
      components: { kernel: { path: "packages/kernel", businessLogic: ["src/story/**"], io: ["src/loop/**"] } },
      rules: [
        { id: "TST-001", text: "Each test title starts with the full AC ID." },
        { id: "CODE-004", text: "Decisions live in pure functions." },
      ],
      adrs: ["ADR-0007-pipeline-order.md", "ADR-0035-monorepo-then-multi-repo.md"],
      writablePaths: paths,
      templates: repoTemplates(),
    });
    for (const term of [
      "Request body marker 4d2b.",
      ".factory/requests/REQ-010/request.md",
      "kernel",
      "src/story/**",
      "src/loop/**",
      "TST-001",
      "Each test title starts with the full AC ID.",
      "CODE-004",
      "Decisions live in pure functions.",
      "ADR-0007",
      "ADR-0035",
      "docs/bootstrap/02-spec-format.md",
      ...paths,
      "fx spec check .factory/requests/REQ-010",
      "run no gate",
      "change no part of request.md",
    ]) {
      expect(prompt, term).toContain(term);
    }
    expect(prompt).not.toContain("{{");
  });

  it("REQ-030/S-5/AC-2 hasStep finds an architect_written record with its files and problems, and an architect_gated record", () => {
    const files = ["architecture.md", "adr/P-1.md", "checklists/architecture.yaml"].map((name) => `.factory/requests/REQ-010/${name}`);
    const written: StepRecord = {
      at: "2026-12-15T10:00:00.000Z",
      level: "L0",
      target: "REQ-010",
      step: "architect_written",
      result: "fail",
      files,
      problems: [{ path: "", line: 1, code: "ARCH_WRITE_FAILED", message: "x" }],
    };
    const gated: StepRecord = { at: "2026-12-15T10:01:00.000Z", level: "L0", target: "REQ-010", step: "architect_gated" };
    expect(written.files).toHaveLength(3);
    expect(hasStep([written, gated], "REQ-010", "architect_written")).toBe(true);
    expect(hasStep([written, gated], "REQ-010", "architect_gated")).toBe(true);
    expect(hasStep([gated], "REQ-010", "architect_written")).toBe(false);
  });
});
