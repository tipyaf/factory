import { describe, expect, it } from "vitest";
import { specWritablePaths, specWritePrompt } from "../../../src/story/spec-write.ts";
import { repoTemplates } from "../../support/prompt-templates.ts";

const CHECKLIST_PATH = "docs/security-items.md";
const SECURITY_FORMS = ["Items this request cites", "No security item:"];
const PROBE_FORM = "**Probe**: probe.md";
const NO_PROBE_FORM = "No probe:";

interface NotesInput {
  /** The families of lines the gates demand. */
  readonly demanded: { readonly security: boolean; readonly probe: boolean };
  /** `specs` is in `gates.verify`. */
  readonly judged: boolean;
  /** `paths.security_checklist` of the project. */
  readonly checklistPath: string;
}

function promptOf(security: boolean, probe: boolean, judged = true): string {
  const notes: NotesInput = { demanded: { security, probe }, judged, checklistPath: CHECKLIST_PATH };
  return specWritePrompt({
    request: "REQ-010",
    requestPath: ".factory/requests/REQ-010/request.md",
    requestText: "## Need\nNumbers.\n",
    components: { kernel: { path: "packages/kernel", businessLogic: ["src/story/**"], io: ["src/loop/**"] } },
    rules: [{ id: "TST-001", text: "Each test title starts with the full AC ID." }],
    writablePaths: specWritablePaths("REQ-010"),
    templates: repoTemplates(),
    ...notes,
  });
}

function expectForms(prompt: string, held: readonly string[], absent: readonly string[]): void {
  for (const form of held) expect(prompt, form).toContain(form);
  for (const form of absent) expect(prompt, form).not.toContain(form);
  expect(prompt).not.toContain("{{");
}

describe("REQ-076/S-2 the lines of Notes the prompt asks for", () => {
  it("REQ-076/S-2/AC-4 the prompt holds the forms of the demanded lines only", () => {
    expectForms(promptOf(false, true), [PROBE_FORM, NO_PROBE_FORM], SECURITY_FORMS);
    expectForms(promptOf(true, false), [...SECURITY_FORMS, CHECKLIST_PATH], [PROBE_FORM, NO_PROBE_FORM]);
  });

  it("REQ-076/S-2/AC-4 with nothing demanded the prompt says that Notes is not to be changed", () => {
    const prompt = promptOf(false, false);
    expectForms(prompt, [], [...SECURITY_FORMS, PROBE_FORM, NO_PROBE_FORM]);
    const said = prompt.split("\n").filter((line) => /\bNotes\b/.test(line));
    expect(said.join("\n")).toMatch(/\b(?:not|never|no)\b/i);
  });

  it("REQ-076/S-2/AC-4 with no judge the prompt holds one form of the probe line", () => {
    expectForms(promptOf(false, true, false), [PROBE_FORM], [NO_PROBE_FORM, ...SECURITY_FORMS]);
  });
});
