import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPlaybook } from "../../../src/spec/playbook.ts";
import { parseSpecText, type Problem } from "../../../src/spec/read.ts";
import { readAgentSettings } from "../../../src/story/config.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const FILE_NAME = "architect.md";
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

describe("REQ-030/S-5 the architect playbook and its configuration", () => {
  it("REQ-030/S-5/AC-6 the playbook passes checkPlaybook, Steps leave the gates to the kernel, Outputs and Never are complete", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    const result: unknown = checkPlaybook({ fileName: FILE_NAME, text });
    const problems = Array.isArray(result) ? (result as Problem[]) : (result as { problems: readonly Problem[] }).problems;
    expect(problems).toEqual([]);
    const read = parseSpecText(text);
    expect(read.ok).toBe(true);
    const header = read.ok ? read.file.frontMatter : {};
    expect([header["agent"], header["stage"], header["tier"], header["effort"]]).toEqual(["architect", "architecture", "frontier", "high"]);

    const steps = section(text, "Steps");
    expect(steps).toContain("fx spec check .factory/requests/");
    expect(steps).toContain("the kernel runs every gate");
    expect(steps).not.toContain("fx gate");

    const outputs = section(text, "Outputs");
    for (const term of ["architecture.md", "adr/P-<n>.md", "checklists/architecture.yaml"]) expect(outputs, term).toContain(term);
    const checklist = outputs.split("\n").find((line) => line.includes("checklists/architecture.yaml"));
    expect(checklist, outputs).toBeDefined();
    for (const item of ["stories-mapped", "interfaces-defined", "files-predicted", "choices-cited"]) expect(checklist, item).toContain(item);

    const never = section(text, "Never").split("\n");
    const forbids = (name: string, test: (line: string) => boolean): void => {
      expect(never.some(test), `${name} in\n${never.join("\n")}`).toBe(true);
    };
    forbids("request.md", (line) => line.includes("request.md"));
    forbids("a story file", (line) => /\bstory file/.test(line));
    forbids("an ADR number", (line) => /\bnumber\b/.test(line) && line.includes("ADR"));
    forbids("a link", (line) => /\blink\b/.test(line));
  });

  it("REQ-030/S-5/AC-6 project.yaml gives the architect the latest Opus at high effort", async () => {
    const result = readAgentSettings(await readFile(PROJECT, "utf8"));
    expect(result.problems).toEqual([]);
    expect(result.settings["architect"]).toEqual({ model: "opus@latest", effort: "high" });
  });
});
