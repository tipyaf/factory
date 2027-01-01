import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDesigner } from "../../../src/loop/designer.ts";
import { checkRequestSource } from "../../../src/spec/request.ts";
import * as architect from "../../support/architect-repo.ts";
import * as designer from "../../support/designer-repo.ts";
import * as planner from "../../support/planner-repo.ts";
import { appendLine, fakeClaude, fx, git, PROJECT_FILES, STEPS, type FakeClaude } from "../../support/story-repo.ts";

const DARWIN = process.platform === "darwin";
const REQUEST = planner.REQUEST;
const PERSON = "Ada asked for this before the end of the month.";
const WRITER = "No probe: it changes numbers only, as the writer says.";

/** A `request.md` whose `Notes` hold a line of a person and a line that the kernel accepted from the spec writer. */
function withWriterLine(requestText: string): string {
  return `${requestText.trimEnd()}\n\n## Notes\n${PERSON}\n${WRITER}\n`;
}

function recordWriterLine(root: string): Promise<void> {
  return appendLine(root, STEPS, { at: "2026-12-30T10:00:00.000Z", level: "W0", target: "REQ-010", step: "spec_written", result: "pass", notes: [WRITER] });
}

/** The agent's prompt and its `request.md` hold the person's line and not the writer's; the main checkout keeps both. */
async function expectJudgedRequest(root: string, fake: FakeClaude, run: number, requestText: string): Promise<void> {
  const prompt = (await fake.prompts())[run] ?? "";
  expect(prompt).toContain(PERSON);
  expect(prompt).not.toContain(WRITER);
  const given = String((await fake.calls()).find((call) => call["read"] === REQUEST)?.["text"]);
  expect(given).toContain(PERSON);
  expect(given).not.toContain(WRITER);
  // The agents run `fx spec check` on this folder until it reports no problem.
  expect(checkRequestSource({ folder: "REQ-010", text: given, storyFiles: [] }).problems).toEqual([]);
  expect(await readFile(join(root, REQUEST), "utf8")).toBe(requestText);
}

describe("REQ-076/S-1 the agents before the spec writer read the request as the verdicts on their work do", () => {
  it("REQ-032/S-5/AC-2 the designer gets no line that the spec writer added to the request", async () => {
    const text = withWriterLine(designer.REQUEST_TEXT);
    await designer.withDesignerRepo(async ({ parent, root }) => {
      await recordWriterLine(root);
      const fake = await fakeClaude(join(parent, "fake"), [{ write: designer.AGENT_FILES, read: [REQUEST] }]);
      const result = await designer.inProcess(fake, () => runDesigner({ root, request: "REQ-010", turn: 1 }));
      if (!DARWIN) {
        designer.expectPlatformProblem(result);
        return;
      }
      expect(result.problems, designer.problemLines(result)).toEqual([]);
      await expectJudgedRequest(root, fake, 0, text);
    }, text);
  });

  it("REQ-031/S-4/AC-2 the verifier of the Need and the planner get no line that the spec writer added to the request", async () => {
    const text = withWriterLine(planner.REQUEST_TEXT);
    await planner.withPlannerRepo(async (repo) => {
      const { parent, root } = repo;
      await writeFile(join(root, ".factory", "project.yaml"), `${PROJECT_FILES[".factory/project.yaml"] ?? ""}gates:\n  verify: [breakdown]\n`);
      await git(["add", ".factory/project.yaml"], root);
      await git(["commit", "-q", "-m", "verify the breakdown"], root);
      await recordWriterLine(root);
      const passes = (ids: readonly string[]): string => ["format: 1", "items:", ...ids.flatMap((id) => [`  - id: ${id}`, "    verdict: pass"]), ""].join("\n");
      const fake = await fakeClaude(join(parent, "fake"), [
        { write: { ".fx/verdict.yaml": passes(["need-described"]) } },
        { write: planner.AGENT_FILES, read: [REQUEST] },
        { write: { ".fx/verdict.yaml": passes(["stories-sized", "mapping-faithful"]) } },
      ]);
      const result = await fx(["spec", "breakdown", "REQ-010"], root, fake.env);
      if (!DARWIN) {
        expect(result.code).toBe(1);
        expect(await fake.calls()).toEqual([]);
        return;
      }
      expect(result.code, planner.output(result)).toBe(0);
      await expectJudgedRequest(root, fake, 1, text);
      const [need = ""] = await fake.prompts();
      expect(need).toContain("need-described");
      expect(need).toContain(PERSON);
      expect(need).not.toContain(WRITER);
    }, text);
  });

  it("REQ-030/S-5/AC-2 the architect gets no line that the spec writer added to the request", async () => {
    const text = withWriterLine(architect.REQUEST_TEXT);
    await architect.withArchitectRepo(async ({ parent, root }) => {
      await recordWriterLine(root);
      const fake = await fakeClaude(join(parent, "fake"), [{ write: architect.AGENT_FILES, read: [REQUEST] }]);
      const result = await fx(["spec", "architect", "REQ-010", "--no-gate"], root, fake.env);
      if (!DARWIN) {
        expect(result.code).toBe(1);
        expect(await fake.calls()).toEqual([]);
        return;
      }
      expect(result.code, architect.output(result)).toBe(0);
      await expectJudgedRequest(root, fake, 0, text);
    }, text);
  });
});
