import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ANSWERS, ANSWERS_TEXT, DOMAIN, dossierFiles } from "../../support/design-dossier.ts";
import { REQUEST_TEXT, withDesignerRepo } from "../../support/designer-repo.ts";
import { fx, jsonLines, REQ, STORY, withStoryRepo } from "../../support/story-repo.ts";

const AMENDMENTS = ".factory/state/amendments.jsonl";
/** The request's own specs checklist, which an amendment of a request with stories gates (REQ-028/S-4). */
const REQUEST_CHECKLIST = [
  "format: 1",
  "stage: specs",
  "target: REQ-010",
  "items:",
  ...["need-described", "scope-covered", "stories-gated", "rules-listed"].flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${REQ}/request.md#stories`]),
  "",
].join("\n");
const NEXT = "next: fx design validate REQ-010";

function outputLines(stdout: string): string[] {
  return stdout.split("\n").filter((line) => line.trim() !== "");
}

/** Runs `fx spec amend REQ-010` with `reason` (and `--json` first when `json`) and expects it accepted. */
async function amend(root: string, reason: string, json = false): Promise<string> {
  const result = await fx([...(json ? ["--json"] : []), "spec", "amend", "REQ-010", "--reason", reason], root);
  expect(result.code, `${reason}: ${result.stdout}${result.stderr}`).toBe(0);
  return result.stdout;
}

async function lastAmendment(root: string): Promise<Record<string, unknown>> {
  return (await jsonLines(root, AMENDMENTS)).at(-1) ?? {};
}

describe("REQ-032/S-6 fx spec amend re-gates a stale dossier and says what is left to the person", () => {
  it("REQ-032/S-6/AC-5 a dossier edited by hand is re-gated, recorded with design true and sent back to the person's validation", async () => {
    await withDesignerRepo(
      async (repo) => {
        await amend(repo.root, "dossier written by hand");
        await appendFile(join(repo.root, DOMAIN), "Extra note.\n");

        const stdout = await amend(repo.root, "dossier edited by hand");
        const lines = outputLines(stdout);
        expect(lines).toContain("gate design REQ-010: pass");
        expect(lines).toContain("amended REQ-010: 1 files, re-gated design");
        expect(lines.at(-1)).toBe(NEXT);
        const amendment = await lastAmendment(repo.root);
        expect(amendment["target"]).toBe("REQ-010");
        expect(amendment["design"]).toBe(true);
        expect(amendment["regated"]).toEqual([]);

        await appendFile(join(repo.root, DOMAIN), "Another note.\n");
        const json = await amend(repo.root, "dossier edited again", true);
        const document = JSON.parse(json) as Record<string, unknown>;
        expect(document["design"]).toBe(true);
      },
      REQUEST_TEXT,
      dossierFiles(),
    );
  }, 300_000);

  it("REQ-032/S-6/AC-5 an answers.md created after the gate re-gates the dossier, and a story edit alone prints no design line", async () => {
    await withDesignerRepo(
      async (repo) => {
        await amend(repo.root, "dossier written by hand");
        await writeFile(join(repo.root, ANSWERS), ANSWERS_TEXT);

        const lines = outputLines(await amend(repo.root, "answer written by hand"));
        expect(lines).toContain("gate design REQ-010: pass");
        expect(lines).toContain("amended REQ-010: 1 files, re-gated design");
        expect(lines.at(-1)).toBe(NEXT);
      },
      REQUEST_TEXT,
      dossierFiles(false),
    );

    await withStoryRepo(async (repo) => {
      const path = join(repo.root, STORY);
      await writeFile(path, `${await readFile(path, "utf8")}## Notes\nA note written by hand.\n`);

      const stdout = await amend(repo.root, "story notes edited by hand");
      expect(stdout).toContain("amended REQ-010:");
      expect(stdout).not.toContain("gate design");
      expect(stdout).not.toContain("next:");
      expect(await lastAmendment(repo.root)).not.toHaveProperty("design");
    }, { [`${REQ}/checklists/specs.yaml`]: REQUEST_CHECKLIST });
  }, 300_000);
});
