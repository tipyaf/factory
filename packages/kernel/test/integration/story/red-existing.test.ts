import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, MATH_FILE, MATH_GOOD, RED_TEST, RED_TEST_FILE, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const NAME_TEST_FILE = "packages/kernel/test/unit/name.test.ts";
const NAME_TEST = ['import { expect, it } from "vitest";', 'import { name } from "../../src/index.ts";', 'it("keeps the name", () => { expect(name).toBe("kernel"); });', ""].join("\n");
const NAME_TEST_EDITED = ['import { expect, it } from "vitest";', 'import { name } from "../../src/index.ts";', 'it("renames the kernel", () => { expect(name).toBe("core"); });', ""].join("\n");

describe("REQ-006/S-8 existing tests changed at red", () => {
  it("REQ-006/S-8/AC-3 a broken existing test blocks green", async () => {
    await withStoryRepo(
      async (repo) => {
        const author = await fakeClaude(join(repo.root, "..", "fake-red"), [{ write: { [RED_TEST_FILE]: RED_TEST, [NAME_TEST_FILE]: NAME_TEST_EDITED } }]);
        for (const step of ["start", "red"]) {
          const result = await fx(["story", step, TARGET], repo.root, author.env);
          expect(result.code, result.stdout + result.stderr).toBe(0);
        }
        expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe("test(REQ-010/S-1): red");

        const developer = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
        const result = await fx(["story", "green", TARGET], repo.root, developer.env);
        const prompts = await developer.prompts();
        expect(result.code, result.stdout + result.stderr).toBe(1);
        expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe("test(REQ-010/S-1): red");
        expect((await jsonLines(repo.root, STEPS)).map((record) => record["step"])).not.toContain("green");
        expect(prompts.length).toBeGreaterThanOrEqual(2);
        expect(prompts[1]).toContain("name.test.ts");
        expect(prompts[1]).toContain("renames the kernel");
      },
      { [NAME_TEST_FILE]: NAME_TEST },
    );
  });
});
