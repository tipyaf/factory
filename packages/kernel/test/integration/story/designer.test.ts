import { lstat, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDesigner } from "../../../src/loop/designer.ts";
import { fakeClaude, git, jsonLines } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  ANSWERS,
  branches,
  DARWIN,
  designWrittenRecords,
  DESIGNER_BRANCH,
  DOMAIN,
  exists,
  expectCleanedUp,
  expectFailRecord,
  expectFiles,
  expectNothingStarted,
  expectPlatformProblem,
  inProcess,
  problemLines,
  QUESTIONS,
  REQUEST,
  REQUEST_TEXT,
  TYPED_ANSWERS,
  withDesignerRepo,
} from "../../support/designer-repo.ts";
import { withoutCodes } from "../../support/prompt-quotes.ts";

const RUNS = ".factory/state/runs.jsonl";

describe("REQ-032/S-5 the designer's turn runs in a worktree and its files reach the main checkout", () => {
  it("REQ-032/S-5/AC-3 the first turn copies the four files uncommitted, the second resumes from them and reads the answers", async () => {
    await withDesignerRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }, {}]);
      const head = await git(["rev-parse", "HEAD"], repo.root);
      const paths = Object.keys(AGENT_FILES).sort();

      const first = await inProcess(fake, () => runDesigner({ root: repo.root, request: "REQ-010", turn: 1 }));
      expect(first.printed).toBe("");
      if (!DARWIN) {
        expectPlatformProblem(first);
        await expectNothingStarted(repo, fake);
        await expectFiles(repo.root, { ...Object.fromEntries(paths.map((path) => [path, null])), [REQUEST]: REQUEST_TEXT });
        await expectFailRecord(repo.root, 1, first);
        return;
      }
      expect(first.problems).toEqual([]);
      expect(first.ok).toBe(true);
      expect([...first.files].sort()).toEqual(paths);
      for (const path of paths) expect((await lstat(join(repo.root, path))).isFile(), path).toBe(true);
      await expectFiles(repo.root, { ...AGENT_FILES, [REQUEST]: REQUEST_TEXT });
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(head);
      const status = (await git(["status", "--porcelain", "--untracked-files=all"], repo.root)).split("\n");
      for (const path of paths) expect(status, path).toContain(`?? ${path}`);

      const records = await designWrittenRecords(repo.root);
      expect(records).toHaveLength(1);
      expect([records[0]?.["target"], records[0]?.["attempt"], records[0]?.["result"]]).toEqual(["REQ-010", 1, "pass"]);
      expect([...((records[0]?.["files"] as string[] | undefined) ?? [])].sort()).toEqual(paths);
      const runs = await jsonLines(repo.root, RUNS);
      expect(runs.map((run) => [run["agent"], run["step"], run["target"]])).toEqual([["designer", "design_write", "REQ-010"]]);
      await expectCleanedUp(repo);

      await writeFile(join(repo.root, ANSWERS), TYPED_ANSWERS);
      const second = await inProcess(fake, () => runDesigner({ root: repo.root, request: "REQ-010", turn: 2 }));
      expect(second.printed).toBe("");
      expect(second.problems).toEqual([]);
      expect(second.ok).toBe(true);
      expect([...second.files].sort()).toEqual(paths);
      expect(second.files).not.toContain(ANSWERS);
      await expectFiles(repo.root, { ...AGENT_FILES, [ANSWERS]: TYPED_ANSWERS, [REQUEST]: REQUEST_TEXT });
      const all = await designWrittenRecords(repo.root);
      expect(all).toHaveLength(2);
      expect([all[1]?.["attempt"], all[1]?.["result"]]).toEqual([2, "pass"]);

      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      const lines = withoutCodes(prompts[1] ?? "").split("\n");
      const begin = lines.indexOf(`--- BEGIN ${ANSWERS} ---`);
      const end = lines.indexOf(`--- END ${ANSWERS} ---`);
      expect(begin, prompts[1]).toBeGreaterThanOrEqual(0);
      expect(lines.slice(begin + 1, end)).toContain("Source: typed");
      await expectCleanedUp(repo);
      expect(await branches(repo.root)).not.toContain(DESIGNER_BRANCH);
    });
  });
  it("REQ-032/S-5/AC-3 a dossier file the person deleted from the main checkout does not come back from the main branch's tip", async () => {
    await withDesignerRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }, {}]);
      const first = await inProcess(fake, () => runDesigner({ root: repo.root, request: "REQ-010", turn: 1 }));
      if (!DARWIN) {
        expectPlatformProblem(first);
        await expectNothingStarted(repo, fake);
        return;
      }
      expect(first.ok, problemLines(first)).toBe(true);
      await writeFile(join(repo.root, ANSWERS), TYPED_ANSWERS);
      await git(["add", "-A"], repo.root);
      await git(["commit", "-q", "-m", "dossier of turn 1"], repo.root);
      await rm(join(repo.root, QUESTIONS));
      await rm(join(repo.root, ANSWERS));

      const second = await inProcess(fake, () => runDesigner({ root: repo.root, request: "REQ-010", turn: 2 }));
      expect(second.printed).toBe("");
      expect(second.problems.map((item) => item.code), problemLines(second)).not.toContain("DESIGN_WRITE_PROTECTED");
      expect(second.files).not.toContain(QUESTIONS);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(withoutCodes(prompts[1] ?? "")).not.toContain(`--- BEGIN ${QUESTIONS} ---`);
      expect(await exists(join(repo.root, QUESTIONS))).toBe(false);
      expect(await exists(join(repo.root, ANSWERS))).toBe(false);
      const kept = Object.fromEntries(Object.entries(AGENT_FILES).filter(([path]) => path !== QUESTIONS));
      await expectFiles(repo.root, { ...kept, [REQUEST]: REQUEST_TEXT });
      await expectCleanedUp(repo);
    });
  });

  it("REQ-032/S-5/AC-3 a turn that writes nothing leaves a dossier file that is not UTF-8 byte for byte", async () => {
    await withDesignerRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }, {}]);
      const first = await inProcess(fake, () => runDesigner({ root: repo.root, request: "REQ-010", turn: 1 }));
      if (!DARWIN) {
        expectPlatformProblem(first);
        await expectNothingStarted(repo, fake);
        return;
      }
      expect(first.ok, problemLines(first)).toBe(true);
      const path = join(repo.root, DOMAIN);
      const bytes = Buffer.concat([(await readFile(path)).subarray(0, -1), Buffer.from([0xe9, 0x0a])]);
      await writeFile(path, bytes);

      const second = await inProcess(fake, () => runDesigner({ root: repo.root, request: "REQ-010", turn: 2 }));
      expect(second.printed).toBe("");
      const after = await readFile(path);
      expect(after.subarray(-2).toString("hex")).toBe("e90a");
      expect(after.equals(bytes)).toBe(true);
      await expectCleanedUp(repo);
    });
  });
});
