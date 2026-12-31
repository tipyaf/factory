import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, NODE_RUNNER, PNPM_RUNNER, RED_TEST_FILE, STEPS, TARGET, withoutTestChecks, withStoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const PROFILE = ".factory/profiles/node-ts.yaml";

/** `pnpm` gives the commands it starts the name of the project, `demo`, in this variable. */
const PACKAGE_NAME = 'Reflect.get(globalThis, "process").env.PNPM_PACKAGE_NAME';

/** The red test of the story, whose two tests fail only when `matcher` does not hold for the name `pnpm` gives. */
function redTest(matcher: string): string {
  return [
    'import { expect, it } from "vitest";',
    `it("REQ-010/S-1/AC-1 doubles", () => { expect(${PACKAGE_NAME}).${matcher}; });`,
    `it("REQ-010/S-1/AC-2 halves", () => { expect(${PACKAGE_NAME}).${matcher}; });`,
    "",
  ].join("\n");
}

/** Runs `fx story red` on a project whose runners start with `runner`; the red is recorded only when both tests of `test` fail. */
async function expectRed(runner: string, test: string): Promise<void> {
  const profile = withoutTestChecks(await readFile(join(repoRoot, PROFILE), "utf8"), runner);
  expect(profile).toContain(`unit:        { command: "${runner} {files}" }`);
  await withStoryRepo(async (repo) => {
    const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: test } }]);
    for (const step of ["start", "red"]) {
      const result = await fx(["story", step, TARGET], repo.root, fake.env);
      expect(result.code, `${step}: ${result.stdout}${result.stderr}`).toBe(0);
    }
    expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "red", target: TARGET });
    expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe("test(REQ-010/S-1): red");
  }, { [PROFILE]: profile });
}

describe("REQ-081/S-4 the runner command of a story", () => {
  it("REQ-081/S-4/AC-2 a runner that is not pnpm runs the story's tests, and the shared fixtures use it", async () => {
    expect(withoutTestChecks(await readFile(join(repoRoot, PROFILE), "utf8"))).not.toContain("pnpm vitest run");
    await expectRed(NODE_RUNNER, redTest('toBe("demo")'));
  });

  it("REQ-081/S-4/AC-3 the profile's own command runs the story's tests through pnpm", async () => {
    await expectRed(PNPM_RUNNER, redTest('not.toBe("demo")'));
  });
});
