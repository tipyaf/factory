import { access, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writingGit } from "../../support/failing-git.ts";
import { sessionLog } from "../../support/review-file.ts";
import { appendLine, CUT, fakeClaude, fx, git, greenDone, jsonLines, MATH_FILE, MATH_GOOD, PROJECT_FILES, redDone, STEPS, STORY, TARGET, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";

const REVIEW_FILE = ".fx/review.yaml";
const DIFF_FILE = ".fx/story.diff";

const REVIEW = [
  "format: 1",
  "findings:",
  "  - title: Half of an odd number is wrong",
  "    severity: high",
  "    criterion: REQ-010/S-1/AC-1",
  "    proof:",
  "      command: \"false\"",
  "      output: it fails",
  "  - title: Double overflows",
  "    severity: high",
  "    criterion: REQ-010/S-1/AC-1",
  "    proof:",
  "      command: \"true\"",
  "      output: it passes",
  "",
].join("\n");

const INVALID: FakeRun = { write: { [REVIEW_FILE]: "format: 1\nfindings:\n  - title: No severity\n" } };

/** The output of a run that made `calls`. */
const ran = (calls: Parameters<typeof sessionLog>[0]): Pick<FakeRun, "stream"> => ({ stream: sessionLog(calls).trimEnd().split("\n").map((line) => ({ line })) });

const [CHANGED, DELETED] = ["packages/kernel/src/changed.ts", "packages/kernel/src/deleted.ts"];
const longFile = (name: string): string => Array.from({ length: 2000 }, (_, index) => `// ${name} ${String(index)} ${"x".repeat(40)}\n`).join("");
/** A story that shortens one long file and deletes another. */
const LONG_FILES = {
  [CHANGED]: longFile("changed"),
  [DELETED]: longFile("deleted"),
  [STORY]: PROJECT_FILES[STORY]?.replace("  - packages/kernel/src/math.ts", ["packages/kernel/src/math.ts", CHANGED, DELETED, ".gitignore"].map((path) => `  - ${path}`).join("\n")) ?? "",
};

/** Takes the story of `LONG_FILES` to green, its diff over the limit of the prompt; its worktree. */
async function greenOverLimit(repo: StoryRepo): Promise<string> {
  await redDone(repo);
  // The story takes `.fx` out of what git ignores: the diff file must not depend on it.
  const write = { [MATH_FILE]: MATH_GOOD, [CHANGED]: "export const changed = 1;\n", ".gitignore": "node_modules/\n!.fx\n" };
  const developer = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write, delete: [DELETED] }]);
  const green = await fx(["story", "green", TARGET], repo.root, developer.env);
  expect(green.code, green.stdout + green.stderr).toBe(0);
  return join(repo.worktrees, "REQ-010-S-1");
}

/** The first lines of the part of this file, as the reviewer finds them in the diff file. */
async function partOf(path: string, worktree: string): Promise<string> {
  const part = await git(["diff", "--text", "refs/heads/fx/REQ-010/integration...HEAD", "--", path], worktree);
  return part.split("\n").slice(0, 20).join("\n");
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

describe("REQ-011/S-3 fx story review", () => {
  it("REQ-011/S-3/AC-2 replays each proof and records the classified findings", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { [REVIEW_FILE]: REVIEW } }]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(1);
      const steps = await jsonLines(repo.root, STEPS);
      const review = steps.at(-1);
      expect(review).toMatchObject({ step: "review", target: TARGET });
      const findings = review?.["findings"] as Record<string, unknown>[];
      expect(findings.map((finding) => finding["class"])).toEqual(["fix", "unproven"]);
      expect(findings.map((finding) => finding["title"])).toEqual(["Half of an odd number is wrong", "Double overflows"]);
      expect(result.stdout).toContain("Half of an odd number is wrong");
      expect(result.stdout).toContain("Double overflows");
      expect(await exists(join(worktree, REVIEW_FILE))).toBe(false);
    });
  });

  it("REQ-011/S-3/AC-2 an invalid review twice is a review_failed defect", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      // A person adds a file just before the second try throws the changes away.
      const late = await writingGit(join(repo.root, "..", "late-git"), "--really-refresh", join(worktree, "note.md"), "written between the tries");
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [INVALID]);
      const result = await fx(["story", "review", TARGET], repo.root, { ...fake.env, ...late });
      expect(result.code).toBe(1);
      const [kept = ""] = (await git(["for-each-ref", "--format=%(refname)", "refs/fx/discarded/REQ-010-S-1-step/"], repo.root)).split("\n");
      expect(await git(["show", `${kept}:note.md`], repo.root)).toBe("written between the tries");
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain("REVIEW_INVALID");
      expect(prompts[0]).not.toContain("REVIEW_INVALID");
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "review_failed", target: TARGET });
      expect(steps.some((record) => record["step"] === "review")).toBe(false);
    });
  });

  it("REQ-011/S-3/AC-3 a second review does not run the reviewer", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [] });
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { [REVIEW_FILE]: REVIEW } }]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.stdout).toContain("REVIEW_DONE");
      expect(result.code).toBe(0);
      expect(await fake.prompts()).toHaveLength(0);
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.filter((record) => record["step"] === "review")).toHaveLength(1);
    });
  });

  it("REQ-011/S-3/AC-3 no review before green", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { [REVIEW_FILE]: REVIEW } }]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.stdout + result.stderr).toContain("GREEN_MISSING");
      expect(result.code).not.toBe(0);
      expect(await fake.prompts()).toHaveLength(0);
    });
  });

  it("REQ-011/S-3/AC-2 the review of a run that did not end is not read, and the reviewer runs again", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { [REVIEW_FILE]: "format: 1\nfindings: []\n" }, ...CUT }, { write: { [REVIEW_FILE]: REVIEW } }]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain("ENGINE_FAILED");
      const reviews = (await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "review");
      expect(reviews.map((record) => (record["findings"] as unknown[]).length)).toEqual([2]);
    });
  });

  it("REQ-011/S-3/AC-4 over the limit, the reviewer reads the removed lines of a changed and of a deleted file, and the file that holds them stays nowhere", async () => {
    await withStoryRepo(
      async (repo) => {
        const worktree = await greenOverLimit(repo);
        const head = await git(["rev-parse", "HEAD"], worktree);
        // A review that was killed left its file.
        await mkdir(join(worktree, ".fx"), { recursive: true });
        await writeFile(join(worktree, DIFF_FILE), "old");
        // The first run is cut, so the second one must find the file again; the proof fails while the file is there.
        const proof = REVIEW.replace('command: "false"', "command: test ! -e .fx/story.diff && false").replace('command: "true"', "command: test ! -e .fx/story.diff");
        const shown = ran([{ command: `cat ${DIFF_FILE}`, output: `${await partOf(CHANGED, worktree)}\n${await partOf(DELETED, worktree)}` }]);
        const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ read: [DIFF_FILE], ...CUT }, { read: [DIFF_FILE], write: { [REVIEW_FILE]: proof }, ...shown }]);
        const result = await fx(["story", "review", TARGET], repo.root, fake.env);
        expect(result.code, result.stdout + result.stderr).toBe(0);
        for (const prompt of await fake.prompts()) {
          expect(prompt).toContain(`\`${DIFF_FILE}\``);
          expect(prompt).not.toContain("// deleted 1999 ");
        }
        const reads = (await fake.calls()).filter((call) => "read" in call).map((call) => String(call["text"]));
        expect(reads).toHaveLength(2);
        for (const text of reads) for (const name of ["changed", "deleted"]) for (const index of [0, 1999]) expect(text).toContain(`\n-// ${name} ${String(index)} x`);
        const steps = await jsonLines(repo.root, STEPS);
        expect((steps.at(-1)?.["findings"] as Record<string, unknown>[]).map((finding) => finding["class"])).toEqual(["fix", "unproven"]);
        expect(steps.filter((record) => record["step"] === "discard")).toEqual([]);
        expect(await readdir(join(worktree, ".fx")).catch(() => [])).toEqual([]);
        expect(await git(["status", "--porcelain"], worktree)).toBe("");
        expect(await git(["rev-parse", "HEAD"], worktree)).toBe(head);
      },
      LONG_FILES,
    );
  });

  it("REQ-011/S-3/AC-6 over the limit, a review that did not read a file left out of the prompt is refused, and the reviewer runs again", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenOverLimit(repo);
      const clean = { [REVIEW_FILE]: "format: 1\nfindings: []\n" };
      const readChanged = { command: { name: "Read", input: { file_path: CHANGED } }, output: "     1\texport const changed = 1;" };
      const readDiff = { command: `sed -n '2010,2024p' ${DIFF_FILE}`, output: await partOf(DELETED, worktree) };
      // The reading of the diff and the review are asked in one message: the reading is refused, the review is written.
      const written = { command: { name: "Write", input: { file_path: REVIEW_FILE, content: "findings: []" } }, output: "File created" };
      const refused = { ...readDiff, output: "Permission denied", answer: "refused" } as const;
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [
        { write: clean, ...ran([readChanged, [refused, written]]) },
        { write: clean, ...ran([readChanged, readDiff, written]) },
      ]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      const [, problems = ""] = (prompts[1] ?? "").split("## The previous review file was refused");
      expect(problems).toContain("REVIEW_UNREAD");
      expect(problems).toContain(DELETED);
      expect(problems).not.toContain(CHANGED);
      expect((await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "review")).toHaveLength(1);
    }, LONG_FILES);
  });

  it("REQ-011/S-3/AC-6 a review that twice did not read a file left out of the prompt is a review_failed defect", async () => {
    await withStoryRepo(async (repo) => {
      await greenOverLimit(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { [REVIEW_FILE]: "format: 1\nfindings: []\n" }, ...ran([]) }]);
      expect((await fx(["story", "review", TARGET], repo.root, fake.env)).code).toBe(1);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain("REVIEW_UNREAD");
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "review_failed", target: TARGET });
      expect(steps.some((record) => record["step"] === "review")).toBe(false);
    }, LONG_FILES);
  });
});
