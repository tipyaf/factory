import { lstat, mkdir, readdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDesigner } from "../../../src/loop/designer.ts";
import { fakeClaude, REQ, type FakeRun } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  DARWIN,
  DESIGN_CHECKLIST,
  DOMAIN,
  exists,
  expectCleanedUp,
  expectFailRecord,
  expectNothingStarted,
  expectPlatformProblem,
  inProcess,
  problemLines,
  QUESTIONS,
  REQUEST,
  REQUEST_TEXT,
  TYPED_ANSWERS,
  withDesignerRepo,
  type DesignerRepo,
  type Returned,
} from "../../support/designer-repo.ts";

const CANARY = "CANARY-5e3a";
const APPENDED = "- A line a person appended while the designer ran.\n";

interface Case {
  readonly name: string;
  readonly run: FakeRun;
  readonly code: string;
  /** What the problems must name besides the code. */
  readonly named: readonly string[];
  /** The text of the main checkout's `request.md` after the run. */
  readonly request: string;
}

/** Every regular file under `dir`, links not followed, `.git` left out. */
async function regularFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const name of await readdir(dir)) {
    if (name === ".git") continue;
    const path = join(dir, name);
    const info = await lstat(path);
    if (info.isDirectory()) found.push(...(await regularFiles(path)));
    else if (info.isFile()) found.push(path);
  }
  return found;
}

/** The canary reached no file of the main checkout, no state line and no returned problem; it and the outside folder are unchanged. */
async function expectNoCanary(repo: DesignerRepo, result: Returned, canary: string, outside: string): Promise<void> {
  expect(JSON.stringify(result.problems)).not.toContain(CANARY);
  for (const path of await regularFiles(repo.root)) expect(await readFile(path, "utf8"), path).not.toContain(CANARY);
  const state = join(repo.root, ".factory", "state");
  const names = await readdir(state).catch(() => []);
  for (const name of names.filter((entry) => entry.endsWith(".jsonl"))) {
    for (const line of (await readFile(join(state, name), "utf8")).split("\n")) expect(line, name).not.toContain(CANARY);
  }
  expect(await readFile(canary, "utf8")).toBe(`${CANARY}\n`);
  expect((await lstat(canary)).isFile()).toBe(true);
  expect(await readdir(outside)).toEqual([]);
}

describe("REQ-032/S-5 a link, a changed request or a link at the destination copies nothing", () => {
  it("REQ-032/S-5/AC-5 each unsafe run copies nothing, leaks no canary, records its problems and removes its worktree", async () => {
    await withDesignerRepo(async (repo) => {
      const canary = join(repo.parent, "canary.txt");
      await writeFile(canary, `${CANARY}\n`);
      const outside = join(repo.parent, "outside");
      await mkdir(outside);
      const cases: readonly Case[] = [
        {
          name: "two symbolic links",
          run: { write: AGENT_FILES, symlinks: { [DOMAIN]: canary, [DESIGN_CHECKLIST]: canary } },
          code: "DESIGN_WRITE_COPY_UNSAFE",
          named: ["dossier/domain.md", "checklists/design.yaml"],
          request: REQUEST_TEXT,
        },
        {
          name: "a hard link",
          run: { write: AGENT_FILES, hardLinks: { [QUESTIONS]: canary } },
          code: "DESIGN_WRITE_COPY_UNSAFE",
          named: ["dossier/questions.md"],
          request: REQUEST_TEXT,
        },
        {
          name: "a request changed during the run",
          run: { write: AGENT_FILES, append: { [join(repo.root, REQUEST)]: APPENDED } },
          code: "DESIGN_WRITE_REQUEST_CHANGED",
          named: ["request.md"],
          request: `${REQUEST_TEXT}${APPENDED}`,
        },
        { name: "a linked dossier folder", run: { write: AGENT_FILES }, code: "DESIGN_WRITE_COPY_UNSAFE", named: ["dossier"], request: REQUEST_TEXT },
      ];
      const fake = await fakeClaude(
        join(repo.parent, "fake"),
        cases.map((item) => item.run),
      );
      for (const [index, item] of cases.entries()) {
        if (index === 3) await symlink(outside, join(repo.root, REQ, "dossier"), "dir");
        const result = await inProcess(fake, () => runDesigner({ root: repo.root, request: "REQ-010", turn: 1 }));
        expect(result.printed, item.name).toBe("");
        if (DARWIN) {
          const lines = problemLines(result);
          expect(result.ok, `${item.name}\n${lines}`).toBe(false);
          const named = result.problems.filter((problem) => problem.code === item.code).map((problem) => problem.message);
          for (const name of item.named) expect(named.some((message) => message.includes(name)), `${item.name}: ${name}\n${lines}`).toBe(true);
          expect(await fake.prompts(), item.name).toHaveLength(index + 1);
          await expectCleanedUp(repo);
        } else {
          expectPlatformProblem(result);
          await expectNothingStarted(repo, fake);
        }
        expect(await exists(join(repo.root, DOMAIN)), item.name).toBe(false);
        expect(await readFile(join(repo.root, REQUEST), "utf8"), item.name).toBe(DARWIN ? item.request : REQUEST_TEXT);
        if (index < 3) expect(await exists(join(repo.root, REQ, "dossier")), item.name).toBe(false);
        else expect((await lstat(join(repo.root, REQ, "dossier"))).isSymbolicLink(), item.name).toBe(true);
        await expectNoCanary(repo, result, canary, outside);
        const record = await expectFailRecord(repo.root, index + 1, result);
        expect(JSON.stringify(record["problems"]), item.name).toContain(DARWIN ? item.code : "DESIGN_WRITE_COPY_UNSAFE");
        await writeFile(join(repo.root, REQUEST), REQUEST_TEXT);
      }
    });
  }, 300_000);
  it("REQ-032/S-5/AC-5 a main checkout whose request folder is a symbolic link puts no outside byte in the agent's reach", async () => {
    await withDesignerRepo(async (repo) => {
      const outside = join(repo.parent, "outside-REQ-010");
      const folder = join(repo.root, REQ);
      await rename(folder, outside);
      await mkdir(join(outside, "dossier"));
      const answers = TYPED_ANSWERS.replace("Answer: integers and nothing else", `Answer: ${CANARY}`);
      await writeFile(join(outside, "dossier", "answers.md"), answers);
      await symlink(outside, folder, "dir");
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }]);

      const result = await inProcess(fake, () => runDesigner({ root: repo.root, request: "REQ-010", turn: 1 }));
      expect(result.printed).toBe("");
      if (DARWIN) {
        expect(result.ok, problemLines(result)).toBe(false);
        expect(result.problems.map((item) => item.code), problemLines(result)).toContain("DESIGN_WRITE_COPY_UNSAFE");
        expect((await fake.prompts()).join("\n")).not.toContain(CANARY);
        expect(await fake.calls()).toEqual([]);
        await expectCleanedUp(repo);
      } else {
        expectPlatformProblem(result);
        await expectNothingStarted(repo, fake);
      }
      expect(JSON.stringify(result.problems)).not.toContain(CANARY);
      expect((await lstat(folder)).isSymbolicLink()).toBe(true);
      expect(await readFile(join(outside, "dossier", "answers.md"), "utf8")).toBe(answers);
      expect(await readdir(join(outside, "dossier"))).toEqual(["answers.md"]);
      expect(await readFile(join(outside, "request.md"), "utf8")).toBe(REQUEST_TEXT);
      expect(await exists(join(repo.root, DOMAIN))).toBe(false);
      const record = await expectFailRecord(repo.root, 1, result);
      expect(JSON.stringify(record)).not.toContain(CANARY);
    });
  }, 300_000);
});
