import { chmod, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, REQ, STORY } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  DARWIN,
  expectCleanedUp,
  expectFailRecord,
  expectNothingCopied,
  expectPlatformRefusal,
  output,
  REQUEST,
  REQUEST_TEXT,
  requestChecklist,
  withSpecRepo,
} from "../../support/spec-write-repo.ts";

const HUMAN_STORY = "HUMAN STORY\n";
const HUMAN_CHECKLIST = "HUMAN CHECKLIST\n";
const SPECS = `${REQ}/checklists/specs.yaml`;

describe("REQ-028/S-5 the copy never overwrites nor half-writes the main checkout", () => {
  it("REQ-028/S-5/AC-1 a story or a checklist a human writes in the main checkout during the run is kept and nothing is copied", async () => {
    await withSpecRepo(async (repo) => {
      const append = { [join(repo.root, STORY)]: HUMAN_STORY, [join(repo.root, SPECS)]: HUMAN_CHECKLIST };
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES, append }]);
      const result = await fx(["spec", "write", "REQ-010"], repo.root, fake.env);
      if (!DARWIN) {
        await expectPlatformRefusal(repo, result, fake, 1);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(1);
      expect(printed).toContain("SPEC_WRITE_EXISTS");
      expect(printed).toContain("stories/S-1.md");
      expect(await readdir(join(repo.root, REQ, "stories"))).toEqual(["S-1.md"]);
      expect(await readdir(join(repo.root, REQ, "checklists"))).toEqual(["specs.yaml"]);
      expect(await readFile(join(repo.root, STORY), "utf8")).toBe(HUMAN_STORY);
      expect(await readFile(join(repo.root, SPECS), "utf8")).toBe(HUMAN_CHECKLIST);
      expect(await readFile(join(repo.root, REQUEST), "utf8")).toBe(REQUEST_TEXT);
      expect(await expectFailRecord(repo.root, 1, printed)).toContain("SPEC_WRITE_EXISTS");
      await expectCleanedUp(repo);
    });
  }, 120_000);

  it("REQ-028/S-5/AC-4 a copy that fails midway leaves the main checkout as the human left it", async () => {
    await withSpecRepo(async (repo) => {
      const stories = join(repo.root, REQ, "stories");
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }]);
      await chmod(stories, 0o555);
      const result = await fx(["spec", "write", "REQ-010", "--json"], repo.root, fake.env).finally(() => chmod(stories, 0o755));
      if (!DARWIN) {
        await expectPlatformRefusal(repo, result, fake, 1);
        return;
      }
      expect(result.code, output(result)).toBe(1);
      const document = JSON.parse(result.stdout) as Record<string, unknown>;
      expect(document["written"]).toEqual([]);
      await expectNothingCopied(repo.root);
      await expectFailRecord(repo.root, 1, output(result));
      await expectCleanedUp(repo);
    });
  }, 120_000);

  it("REQ-028/S-5/AC-4 a checklist whose name is not specs.yaml nor specs-S-<n>.yaml is refused and nothing is copied", async () => {
    await withSpecRepo(async (repo) => {
      const odd = `${REQ}/checklists/specs-S-x.yaml`;
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: { ...AGENT_FILES, [odd]: requestChecklist() } }]);
      const result = await fx(["spec", "write", "REQ-010"], repo.root, fake.env);
      if (!DARWIN) {
        await expectPlatformRefusal(repo, result, fake, 1);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(1);
      expect(printed).toContain("SPEC_WRITE_INVALID");
      expect(printed).toContain("checklists/specs-S-x.yaml");
      await expectNothingCopied(repo.root);
      // The run and its two correction rounds (REQ-076/S-3), each refused.
      expect(await fake.prompts()).toHaveLength(3);
      await expectFailRecord(repo.root, 3, printed);
      await expectCleanedUp(repo);
    });
  }, 120_000);
});
