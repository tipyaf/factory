import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  breakdownWrittenRecords,
  DARWIN,
  expectCleanedUp,
  expectPlatformRefusal,
  output,
  REQUEST,
  REQUEST_TEXT,
  withPlannerRepo,
} from "../../support/planner-repo.ts";

const RUNS = ".factory/state/runs.jsonl";
const USAGE = "fx spec breakdown <REQ-nnn>";

describe("REQ-031/S-4 fx spec breakdown runs the planner", () => {
  it("REQ-031/S-4/AC-3 the planner's files reach the main checkout, uncommitted", async () => {
    await withPlannerRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }]);
      const head = await git(["rev-parse", "HEAD"], repo.root);
      const result = await fx(["spec", "breakdown", "REQ-010", "--no-gate"], repo.root, fake.env);
      if (!DARWIN) {
        await expectPlatformRefusal(repo, result, fake, 1);
        return;
      }
      expect(result.code, output(result)).toBe(0);
      expect(output(result)).toContain("spec breakdown REQ-010: breakdown written, 2 stories");
      expect(output(result)).toContain('next: fx spec amend REQ-010 --reason "');
      expect(await fake.prompts()).toHaveLength(1);

      const paths = Object.keys(AGENT_FILES);
      for (const path of paths) {
        expect((await lstat(join(repo.root, path))).isFile(), path).toBe(true);
        expect(await readFile(join(repo.root, path), "utf8"), path).toBe(AGENT_FILES[path]);
      }
      expect(await readFile(join(repo.root, REQUEST), "utf8")).toBe(REQUEST_TEXT);
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(head);
      const status = (await git(["status", "--porcelain", "--untracked-files=all"], repo.root)).split("\n");
      for (const path of paths) expect(status, path).toContain(`?? ${path}`);

      const records = await breakdownWrittenRecords(repo.root);
      expect(records).toHaveLength(1);
      expect(records[0]?.["target"]).toBe("REQ-010");
      expect(records[0]?.["result"]).toBe("pass");
      expect([...((records[0]?.["files"] as string[] | undefined) ?? [])].sort()).toEqual([...paths].sort());
      const runs = await jsonLines(repo.root, RUNS);
      expect(runs.map((run) => [run["agent"], run["step"], run["target"]])).toEqual([["planner", "breakdown_write", "REQ-010"]]);
      await expectCleanedUp(repo);
    });
  }, 120_000);

  it("REQ-031/S-4/AC-3 --json prints the request, the copied paths and no problem", async () => {
    await withPlannerRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }]);
      const result = await fx(["spec", "breakdown", "REQ-010", "--no-gate", "--json"], repo.root, fake.env);
      expect(result.code, output(result)).toBe(DARWIN ? 0 : 1);
      const document = JSON.parse(result.stdout) as Record<string, unknown>;
      expect(Object.keys(document).sort()).toEqual(["gates", "problems", "request", "written"]);
      expect(document["request"]).toBe("REQ-010");
      if (!DARWIN) {
        expect(document["written"]).toEqual([]);
        expect(JSON.stringify(document["problems"])).toContain("BREAKDOWN_WRITE_COPY_UNSAFE");
        return;
      }
      expect([...(document["written"] as string[])].sort()).toEqual(Object.keys(AGENT_FILES).sort());
      expect(document["problems"]).toEqual([]);
    });
  }, 120_000);

  it("REQ-031/S-4/AC-3 a missing or malformed request and an extra argument are wrong usage, and fx spec lists the action", async () => {
    await withPlannerRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }]);
      for (const args of [
        ["spec", "breakdown"],
        ["spec", "breakdown", "REQ-10"],
        ["spec", "breakdown", "REQ-010/S-1"],
        ["spec", "breakdown", "REQ-010", "extra"],
      ]) {
        const result = await fx(args, repo.root, fake.env);
        expect(result.code, `${args.join(" ")}\n${output(result)}`).toBe(2);
        expect(result.stderr, args.join(" ")).toContain(USAGE);
      }
      expect((await fx(["spec"], repo.root, fake.env)).stderr).toContain(USAGE);
      expect(await fake.calls()).toEqual([]);
      expect(await breakdownWrittenRecords(repo.root)).toEqual([]);
    });
  }, 120_000);
});
