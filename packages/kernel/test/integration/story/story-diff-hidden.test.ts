import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { changeDiff } from "../../../src/loop/review-inputs.ts";
import type { StoryContext } from "../../../src/loop/story-context.ts";
import { storyDiff } from "../../../src/loop/story-tests.ts";
import { fakeClaude, fx, git, MATH_FILE, MATH_GOOD, redDone, STEPS, jsonLines, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const CODE = "const a = 1;\n\n// @ts-ignore\nconst b = 2;\n";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1, 0x41, 0x42]);

async function withTempDir(fn: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "fx-diff-"));
  try {
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** A repository whose branch `story` is one commit ahead of `base`, with its two diffs: of a story, and of a pull request. */
async function diffsOf(root: string, change: Readonly<Record<string, string | Buffer>>, options: { readonly config?: readonly (readonly [string, string])[]; readonly before?: Readonly<Record<string, string>> } = {}): Promise<{ story: string; pull: string }> {
  const put = async (files: Readonly<Record<string, string | Buffer>>): Promise<void> => {
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
    }
    await git(["add", "--all"], root);
    await git(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "c"], root);
  };
  await git(["init", "-q", "-b", "base"], root);
  await put({ "src/a.ts": "const a = 1;\n\nconst b = 2;\n", ...options.before });
  await git(["switch", "-q", "-c", "story"], root);
  for (const [name, value] of options.config ?? []) await git(["config", name, value], root);
  await put(change);
  const context = { names: { integrationBranch: "base" } } as unknown as StoryContext;
  return { story: await storyDiff(context, root), pull: await changeDiff(root, "base", "story", Object.keys(change)) };
}

describe("REQ-039/S-3 no file of the story is hidden from its checks", () => {
  it.each([
    { name: "a NUL byte", change: { "src/a.ts": `${CODE}// \0\n` } },
    { name: "an attribute of the story", change: { "src/a.ts": CODE, "src/.gitattributes": "*.ts -diff\n" } },
    { name: "an attribute that was there before", change: { "src/a.ts": CODE }, before: { ".gitattributes": "*.ts binary\n" } },
    // The exception, named in the CHANGELOG: git stores this file in other characters, which are what the diff of a pull request
    // shows, while a checkout gives the code back. The diff of a story reads the file of the worktree.
    { name: "an encoding of the story", change: { "src/a.ts": `${CODE}\n`, "src/.gitattributes": "*.ts working-tree-encoding=UTF-16LE\n" }, pullShows: false },
    { name: "the settings of the machine", change: { "src/a.ts": CODE }, config: [["color.ui", "always"], ["diff.noprefix", "true"], ["diff.suppressBlankEmpty", "true"], ["core.quotePath", "true"]] as const },
  ])("REQ-039/S-3/AC-1 $name does not hide a line", async ({ change, before, config, pullShows = true }) => {
    await withTempDir(async (root) => {
      const { story, pull } = await diffsOf(root, change, { ...(before === undefined ? {} : { before }), ...(config === undefined ? {} : { config }) });
      for (const [diff, shows] of [[story, true], [pull, pullShows]] as const) {
        expect(diff).toMatch(/^\+\+\+ b\/src\/a\.ts$/m);
        expect(/^\+\/\/ @ts-ignore$/m.test(diff)).toBe(shows);
      }
    });
  });

  it("REQ-039/S-3/AC-1 an image is named and its bytes are left out; a text with the name of an image is shown", async () => {
    await withTempDir(async (root) => {
      for (const diff of Object.values(await diffsOf(root, { "src/logo.PNG": PNG, "src/fake.png": CODE, "src/a.ts": CODE }))) {
        expect(diff).toContain("Binary files /dev/null and b/src/logo.PNG differ");
        expect(diff).toContain("+++ b/src/fake.png");
        expect(diff).toContain("+++ b/src/a.ts");
        expect(diff).not.toContain("\0");
      }
    });
  });

  it("REQ-039/S-3/AC-1 a diff that git cannot make is refused", async () => {
    await withTempDir(async (root) => {
      await git(["init", "-q", "-b", "other"], root);
      await expect(storyDiff({ names: { integrationBranch: "base" } } as unknown as StoryContext, root)).rejects.toThrow("cannot read the diff");
    });
  });

  it("REQ-039/S-3/AC-1 a forbidden line after a NUL byte fails green", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const developer = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: `${MATH_GOOD}// \0\n// @ts-ignore\n` } }]);
      const green = await fx(["story", "green", TARGET], repo.root, developer.env);
      expect(green.code, green.stdout + green.stderr).toBe(1);
      const last = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(last).toMatchObject({ step: "defect", kind: "stuck" });
      expect(JSON.stringify(last?.["problems"])).toContain("forbidden patterns fails");
    });
  });
});
