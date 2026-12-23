import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { databaseUrl } from "../../support/fake-secrets.ts";
import { fakeClaude, fx, git, jsonLines, MATH_FILE, MATH_GOOD, PROJECT_FILES, redDone, STEPS, TARGET, withoutTestChecks, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const STORY_BRANCH = "fx/REQ-010/S-1";
const GOOD: FakeRun = { write: { [MATH_FILE]: MATH_GOOD } };
const SUPPRESSED: FakeRun = {
  write: {
    [MATH_FILE]: [
      "export function double(n: number): number { return n * 2; }",
      "// eslint-disable-next-line",
      "export function half(n: number): number { return n / 2; }",
      "",
    ].join("\n"),
  },
};

interface Green {
  readonly code: number;
  readonly stdout: string;
  readonly prompts: string[];
}

async function green(repo: StoryRepo, runs: readonly FakeRun[]): Promise<Green> {
  await redDone(repo);
  const fake = await fakeClaude(join(repo.root, "..", "fake-green"), runs);
  const result = await fx(["story", "green", TARGET], repo.root, fake.env);
  return { code: result.code, stdout: result.stdout + result.stderr, prompts: await fake.prompts() };
}

async function subject(repo: StoryRepo): Promise<string> {
  return git(["log", "-1", "--format=%s", STORY_BRANCH], repo.root);
}

function lineWith(text: string | undefined, ...parts: readonly string[]): boolean {
  return (text ?? "").split("\n").some((line) => parts.every((part) => line.includes(part)));
}

describe("REQ-008/S-6 build checks at green", () => {
  it("REQ-008/S-6/AC-2 a forbidden pattern blocks green until removed", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [SUPPRESSED, GOOD]);
      expect(result.code, result.stdout).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[0]).not.toContain("FORBIDDEN_PATTERN");
      expect(lineWith(result.prompts[1], "FORBIDDEN_PATTERN", MATH_FILE)).toBe(true);
      expect(await subject(repo)).toBe("feat(REQ-010/S-1): green");
      expect(await git(["show", "--format=", STORY_BRANCH], repo.root)).not.toMatch(/eslint-disable/);
    });
  });

  it("REQ-008/S-6/AC-3 a failing profile rule blocks green", async () => {
    const profile = withoutTestChecks(await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"));
    const files = { ".factory/profiles/node-ts.yaml": profile.replace("rules:\n", 'rules:\n  - { id: TST-999, check: "false" }\n') };
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [GOOD]);
      expect(result.code).toBe(1);
      expect(result.prompts.length).toBeGreaterThanOrEqual(2);
      expect(result.prompts[0]).not.toContain("rule TST-999");
      expect(result.prompts[1]).toContain("rule TST-999");
      expect(await subject(repo)).toBe("test(REQ-010/S-1): red");
    }, files);
  });

  it("REQ-008/S-6/AC-3 rule SEC-001 finds a secret in a file with a space beside a name with `;`, and the record of the stuck story does not help to guess it", async () => {
    const leaked: FakeRun = { write: { [MATH_FILE]: MATH_GOOD, "packages/kernel/src/da ta.txt": `${databaseUrl("app", "hunter22")}\n`, "packages/kernel/src/z;true": "text\n" } };
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [leaked]);
      expect(result.code, result.stdout).toBe(1);
      const defect = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(defect).toMatchObject({ step: "defect", kind: "stuck", target: TARGET });
      expect(defect?.["output"]).toContain("packages/kernel/src/da ta.txt holds a secret: pattern database-url");
      expect(JSON.stringify(defect)).not.toMatch(/hunter22|scrypt:|sha256:/);
    });
  });

  it("REQ-008/S-6/AC-4 a file outside business_logic and io blocks green", async () => {
    const HELPER = "packages/kernel/src/helpers/half.ts";
    const project = (PROJECT_FILES[".factory/project.yaml"] ?? "").replace(
      "    stack_profile: profiles/node-ts.yaml\n",
      '    stack_profile: profiles/node-ts.yaml\n    business_logic: ["src/math.ts"]\n    io: ["src/index.ts"]\n',
    );
    const unclassified: FakeRun = {
      write: {
        [HELPER]: "export function half(n: number): number { return n / 2; }\n",
        [MATH_FILE]: 'export { half } from "./helpers/half.ts";\nexport function double(n: number): number { return n * 2; }\n',
      },
    };
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [unclassified]);
      expect(result.code).toBe(1);
      expect(result.prompts.length).toBeGreaterThanOrEqual(2);
      expect(result.prompts[0]).not.toContain("FILE_UNCLASSIFIED");
      expect(lineWith(result.prompts[1], "FILE_UNCLASSIFIED", HELPER)).toBe(true);
      expect(lineWith(result.prompts[1], "FILE_UNCLASSIFIED", MATH_FILE)).toBe(false);
      expect(await subject(repo)).toBe("test(REQ-010/S-1): red");
    }, { ".factory/project.yaml": project });
  });
});
