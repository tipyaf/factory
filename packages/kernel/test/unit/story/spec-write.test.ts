import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { protectedChanges, specWritablePaths, specWritePlan, specWritePrompt } from "../../../src/story/spec-write.ts";
import { hasStep, type StepRecord } from "../../../src/story/steps.ts";
import { repoTemplates } from "../../support/prompt-templates.ts";

const FRONT_MATTER = ["---", "format: 1", "id: REQ-010", "type: feature", "title: Arithmetic", "wave: W0", "components: [kernel]", "rules: [TST-001]", "---"];

/** A request text from its front matter lines and body lines. */
function text(front: readonly string[], body: readonly string[]): string {
  return [...front, ...body, ""].join("\n");
}

const NEED = ["## Need", "Numbers."];
const SCOPE = ["## Scope", "- Double and half."];
const OUT = ["## Out of scope", "- Roots."];
const NOTES = ["## Notes", "Integers only."];
const STORIES = ["## Stories", "- S-1 — Double and half"];

function problemsOf(result: unknown): readonly Problem[] {
  return Array.isArray(result) ? (result as Problem[]) : (result as { readonly problems: readonly Problem[] }).problems;
}

function plan(requestText: string | undefined, existing: readonly string[] = []): readonly Problem[] {
  return problemsOf(specWritePlan({ request: "REQ-010", requestText, existing }));
}

describe("REQ-028/S-5 the spec writer's plan, prompt and protected parts", () => {
  it("REQ-028/S-5/AC-1 the plan refuses a request that is absent, has spec files or is invalid", () => {
    const valid = text(FRONT_MATTER, [...NEED, ...SCOPE, "## Stories", ""]);
    const cases: readonly [string, string | undefined, readonly string[], string, string][] = [
      ["absent", undefined, [], "SPEC_WRITE_REQUEST_MISSING", ".factory/requests/REQ-010/request.md not found"],
      ["a story file", valid, ["stories/S-1.md"], "SPEC_WRITE_EXISTS", "stories/S-1.md"],
      ["a request checklist", valid, ["checklists/specs.yaml"], "SPEC_WRITE_EXISTS", "checklists/specs.yaml"],
      ["no Need line", text(FRONT_MATTER, ["## Need", "  ", ...SCOPE, "## Stories"]), [], "SPEC_WRITE_REQUEST_INVALID", "Need"],
      ["no components", text(FRONT_MATTER.filter((line) => !line.startsWith("components:")), [...NEED, ...SCOPE, "## Stories"]), [], "SPEC_WRITE_REQUEST_INVALID", "components"],
    ];
    for (const [name, requestText, existing, code, named] of cases) {
      const problems = plan(requestText, existing);
      expect(problems.map((item) => item.code), name).toEqual([code]);
      expect(problems[0]?.message, name).toContain(named);
    }
    expect(plan(valid, ["stories/S-1.md"])[0]?.message).toContain("fx spec amend");
  });

  it("REQ-028/S-5/AC-1 a request with an empty Stories section or none at all is ready", () => {
    expect(plan(text(FRONT_MATTER, [...NEED, ...SCOPE, "## Stories", ""]))).toEqual([]);
    expect(plan(text(FRONT_MATTER, [...NEED, ...SCOPE]))).toEqual([]);
    expect(plan(text(FRONT_MATTER, [...NEED, ...SCOPE, ...OUT, ...NOTES]))).toEqual([]);
  });

  it("REQ-028/S-5/AC-2 the writable paths and the prompt", () => {
    const paths = specWritablePaths("REQ-010");
    expect([...paths].sort()).toEqual(
      [
        ".factory/requests/REQ-010/request.md",
        ".factory/requests/REQ-010/stories/*.md",
        ".factory/requests/REQ-010/checklists/specs-S-*.yaml",
        ".factory/requests/REQ-010/checklists/specs.yaml",
      ].sort(),
    );
    const requestText = text(FRONT_MATTER, [...NEED, ...SCOPE, "Request body marker 7c1e."]);
    const prompt = specWritePrompt({
      request: "REQ-010",
      requestPath: ".factory/requests/REQ-010/request.md",
      requestText,
      components: { kernel: { path: "packages/kernel", businessLogic: ["src/story/**"], io: ["src/loop/**"] } },
      rules: [
        { id: "TST-001", text: "Each test title starts with the full AC ID." },
        { id: "CODE-004", text: "Decisions live in pure functions." },
      ],
      writablePaths: paths,
      templates: repoTemplates(),
    });
    for (const term of [
      "Request body marker 7c1e.",
      ".factory/requests/REQ-010/request.md",
      "kernel",
      "src/story/**",
      "src/loop/**",
      "TST-001",
      "Each test title starts with the full AC ID.",
      "CODE-004",
      "Decisions live in pure functions.",
      "docs/bootstrap/02-spec-format.md",
      ...paths,
      "fx spec check .factory/requests/REQ-010",
      "run no gate",
      "## Stories section only",
    ]) {
      expect(prompt, term).toContain(term);
    }
    expect(prompt).not.toContain("{{");
  });

  it("REQ-028/S-5/AC-2 protectedChanges names the parts other than Stories that changed", () => {
    const body = [...NEED, ...SCOPE, ...OUT, ...NOTES, ...STORIES];
    const before = text(FRONT_MATTER, body);
    const withoutStories = text(FRONT_MATTER, [...NEED, ...SCOPE, ...OUT, ...NOTES]);
    const cases: readonly [string, string, string | undefined, readonly string[]][] = [
      ["a Stories sentence", before, text(FRONT_MATTER, [...body, "A sentence added."]), []],
      ["Stories added", withoutStories, before, []],
      ["CRLF", before, before.replaceAll("\n", "\r\n"), []],
      ["Need reworded", before, before.replace("Numbers.", "Integers."), ["Need"]],
      ["rules changed", before, before.replace("rules: [TST-001]", "rules: [TST-001, CODE-004]"), ["front matter"]],
      ["Scope and Out of scope", before, before.replace("- Double and half.", "- Triple.").replace("- Roots.", "- Logs."), ["Scope", "Out of scope"]],
      ["Notes removed", before, text(FRONT_MATTER, [...NEED, ...SCOPE, ...OUT, ...STORIES]), ["Notes"]],
      ["a line before the first section", before, text(FRONT_MATTER, ["An intro line.", ...body]), ["outside sections"]],
      ["a level-1 block after Scope", before, text(FRONT_MATTER, [...NEED, ...SCOPE, "# Heading", "Hidden text.", ...OUT, ...NOTES, ...STORIES]), ["outside sections"]],
      ["empty", before, "", ["request.md"]],
      ["deleted", before, undefined, ["request.md"]],
    ];
    for (const [name, from, to, parts] of cases) {
      expect(protectedChanges(from, to), name).toEqual(parts);
    }
  });

  it("REQ-028/S-5/AC-2 hasStep finds a spec_written record with its files and problems", () => {
    const files = ["request.md", "stories/S-1.md", "stories/S-2.md", "checklists/specs-S-1.yaml", "checklists/specs-S-2.yaml", "checklists/specs.yaml"].map(
      (name) => `.factory/requests/REQ-010/${name}`,
    );
    const written: StepRecord = {
      at: "2026-12-15T10:00:00.000Z",
      level: "L0",
      target: "REQ-010",
      step: "spec_written",
      result: "fail",
      files,
      problems: [{ path: "", line: 1, code: "SPEC_WRITE_FAILED", message: "x" }],
    };
    const gated: StepRecord = { at: "2026-12-15T10:01:00.000Z", level: "L0", target: "REQ-010", step: "spec_gated" };
    expect(written.files).toHaveLength(6);
    expect(hasStep([written, gated], "REQ-010", "spec_written")).toBe(true);
    expect(hasStep([written, gated], "REQ-010", "spec_gated")).toBe(true);
    expect(hasStep([gated], "REQ-010", "spec_written")).toBe(false);
  });
});
