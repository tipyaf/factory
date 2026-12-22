import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPlaybook } from "../../../src/spec/playbook.ts";
import { parseSpecText, type Problem } from "../../../src/spec/read.ts";
import { readAgentSettings } from "../../../src/story/config.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const FILE_NAME = "designer.md";
const PLAYBOOK = join(repoRoot, "packages", "kernel", "playbooks", FILE_NAME);
const PROJECT = join(repoRoot, ".factory", "project.yaml");

/** The body of the `## <title>` section, up to the next level-2 heading. */
function section(text: string, title: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${title}`);
  expect(start, `section "${title}"`).toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

describe("REQ-032/S-5 the designer playbook and its configuration", () => {
  it("REQ-032/S-5/AC-7 the playbook passes checkPlaybook, Steps leave the gates to the kernel, Outputs and Never are complete", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    const result: unknown = checkPlaybook({ fileName: FILE_NAME, text });
    const problems = Array.isArray(result) ? (result as Problem[]) : (result as { problems: readonly Problem[] }).problems;
    expect(problems).toEqual([]);
    const read = parseSpecText(text);
    expect(read.ok).toBe(true);
    const header = read.ok ? read.file.frontMatter : {};
    expect([header["agent"], header["stage"], header["tier"], header["effort"]]).toEqual(["designer", "design", "frontier", "medium"]);

    const steps = section(text, "Steps");
    expect(steps).toContain("fx spec check .factory/requests/");
    expect(steps).toContain("the kernel runs every gate");
    expect(steps).not.toContain("fx gate");

    const outputs = section(text, "Outputs");
    for (const term of [
      "dossier/domain.md",
      "dossier/decisions.md",
      "dossier/questions.md",
      "checklists/design.yaml",
      "domain-complete",
      "questions-resolved",
      "decisions-recorded",
      "request-faithful",
      "rules-respected",
      "english",
    ]) {
      expect(outputs, term).toContain(term);
    }

    const never = section(text, "Never").replaceAll("`", "");
    for (const phrase of ["change any part of request.md", "write dossier/answers.md", "reword a question that has an answer", "create a link"]) {
      expect(never, phrase).toContain(phrase);
    }
  });

  it("REQ-032/S-5/AC-7 project.yaml gives the designer the latest Opus at medium effort", async () => {
    const result = readAgentSettings(await readFile(PROJECT, "utf8"));
    expect(result.problems).toEqual([]);
    expect(result.settings["designer"]).toEqual({ model: "opus@latest", effort: "medium" });
  });
});
