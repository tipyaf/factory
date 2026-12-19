import { lstat, mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, REQ, type FakeRun } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  BREAKDOWN,
  CHECKLIST,
  DARWIN,
  exists,
  expectCleanedUp,
  expectFailRecord,
  expectNothingCopied,
  expectPlatformRefusal,
  output,
  REQUEST,
  REQUEST_TEXT,
  withPlannerRepo,
  type PlannerRepo,
} from "../../support/planner-repo.ts";

const CANARY = "CANARY-7b2d";
const APPENDED = "- A line a human appended while the planner ran.\n";

interface Case {
  readonly name: string;
  readonly run: FakeRun;
  readonly code: string;
  /** What the output must name besides the code. */
  readonly named: readonly string[];
  /** The text of the main checkout's `request.md` after the run. */
  readonly request?: string;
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

/** The canary reached no file of the main checkout, no state line and not the output; it and the outside folder are unchanged. */
async function expectNoCanary(repo: PlannerRepo, printed: string, canary: string, outside: string): Promise<void> {
  expect(printed).not.toContain(CANARY);
  for (const path of await regularFiles(repo.root)) expect(await readFile(path, "utf8"), path).not.toContain(CANARY);
  const state = join(repo.root, ".factory", "state");
  for (const name of (await readdir(state)).filter((entry) => entry.endsWith(".jsonl"))) {
    for (const line of (await readFile(join(state, name), "utf8")).split("\n")) expect(line, name).not.toContain(CANARY);
  }
  expect(await readFile(canary, "utf8")).toBe(`${CANARY}\n`);
  expect((await lstat(canary)).isFile()).toBe(true);
  expect(await readdir(outside)).toEqual([]);
}

describe("REQ-031/S-4 a link, a changed request or a link at the destination copies nothing", () => {
  it("REQ-031/S-4/AC-5 each unsafe run exits 1, copies nothing, leaks no canary and removes its worktree", async () => {
    await withPlannerRepo(async (repo) => {
      const canary = join(repo.parent, "canary.txt");
      await writeFile(canary, `${CANARY}\n`);
      const outside = join(repo.parent, "outside");
      await mkdir(outside);
      const cases: readonly Case[] = [
        {
          name: "two symbolic links",
          run: { write: AGENT_FILES, symlinks: { [BREAKDOWN]: canary, [CHECKLIST]: canary } },
          code: "BREAKDOWN_WRITE_COPY_UNSAFE",
          named: ["breakdown.md", "checklists/breakdown.yaml"],
        },
        {
          name: "a hard link",
          run: { write: AGENT_FILES, hardLinks: { [CHECKLIST]: canary } },
          code: "BREAKDOWN_WRITE_COPY_UNSAFE",
          named: ["checklists/breakdown.yaml"],
        },
        {
          name: "a request changed during the run",
          run: { write: AGENT_FILES, append: { [join(repo.root, REQUEST)]: APPENDED } },
          code: "BREAKDOWN_WRITE_REQUEST_CHANGED",
          named: ["request.md"],
          request: `${REQUEST_TEXT}${APPENDED}`,
        },
        { name: "a linked destination folder", run: { write: AGENT_FILES }, code: "BREAKDOWN_WRITE_COPY_UNSAFE", named: ["checklists"] },
      ];
      const fake = await fakeClaude(
        join(repo.parent, "fake"),
        cases.map((item) => item.run),
      );
      for (const [index, item] of cases.entries()) {
        if (index === 3) await symlink(outside, join(repo.root, REQ, "checklists"), "dir");
        const result = await fx(["spec", "breakdown", "REQ-010"], repo.root, fake.env);
        if (!DARWIN) {
          await expectPlatformRefusal(repo, result, fake, index + 1);
          continue;
        }
        const printed = output(result);
        expect(result.code, `${item.name}\n${printed}`).toBe(1);
        expect(await fake.prompts(), item.name).toHaveLength(index + 1);
        expect(printed, item.name).toContain(item.code);
        for (const name of item.named) expect(printed, `${item.name}: ${name}`).toContain(name);
        await expectNothingCopied(repo.root, item.request);
        if (index < 3) expect(await exists(join(repo.root, REQ, "checklists")), item.name).toBe(false);
        else expect((await lstat(join(repo.root, REQ, "checklists"))).isSymbolicLink(), item.name).toBe(true);
        await expectNoCanary(repo, printed, canary, outside);
        expect(await expectFailRecord(repo.root, index + 1, printed), item.name).toContain(item.code);
        await expectCleanedUp(repo);
        if (item.request !== undefined) await writeFile(join(repo.root, REQUEST), REQUEST_TEXT);
      }
    });
  }, 300_000);
});
