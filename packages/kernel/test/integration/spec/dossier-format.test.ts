import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

/** The text of the level-2 section `title`, up to the next level-2 heading; undefined when absent. */
function section(text: string, title: string): string | undefined {
  const lines = text.split("\n");
  const start = lines.indexOf(`## ${title}`);
  if (start < 0) return undefined;
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return lines.slice(start + 1, end < 0 ? undefined : end).join("\n");
}

describe("REQ-032/S-1 the dossier format is documented", () => {
  it("REQ-032/S-1/AC-9 02-spec-format.md has a Dossier files section naming the files, sections and fields", async () => {
    const text = await readFile(join(repoRoot, "docs", "bootstrap", "02-spec-format.md"), "utf8");
    const dossier = section(text, "Dossier files");
    expect(dossier).toBeDefined();
    const names = [
      "domain.md",
      "decisions.md",
      "questions.md",
      "answers.md",
      "Actors",
      "Data",
      "Business rules",
      "Edge cases",
      "Permissions",
      "Volumes",
      "Decided by",
      "Cites",
      "Why",
      "Question",
      "Blocking",
      "Blocks",
      "Recommended",
      "Rules",
      "Answer",
      "Source",
      "written by the kernel",
    ];
    for (const name of names) expect(dossier, name).toContain(name);
  });
});
