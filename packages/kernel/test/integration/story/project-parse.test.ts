import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runAgent } from "../../../src/engine/claude-code.ts";
import { runDesigner } from "../../../src/loop/designer.ts";
import { openStory } from "../../../src/loop/story-context.ts";
import * as architect from "../../support/architect-repo.ts";
import * as designer from "../../support/designer-repo.ts";
import { PROJECT_PATH, writeAll } from "../../support/model-tables.ts";
import * as planner from "../../support/planner-repo.ts";
import * as specWriter from "../../support/spec-write-repo.ts";
import { fakeClaude, fx, git, jsonLines, PROJECT_FILES, TARGET, withStoryRepo, type FakeClaude } from "../../support/story-repo.ts";

/** Runs agents: macOS only, listed in `scripts/macos-integration-tests.txt`. */

const RUNS = ".factory/state/runs.jsonl";
const NOT_PARSED = ".factory/project.yaml does not parse";

/** The test project's `project.yaml` with the lines of `extra` after it. */
function projectAnd(...extra: readonly string[]): string {
  return `${PROJECT_FILES[PROJECT_PATH] ?? ""}${[...extra, ""].join("\n")}`;
}

/** A `project.yaml` that does not parse: `@` cannot start a plain value. */
function brokenProject(agent: string): string {
  return projectAnd("agents:", `  ${agent}:`, "    model: @latest");
}

interface Folder {
  readonly parent: string;
  readonly root: string;
}

/** What a stage reported: its exit code (1 for a function that returns `ok: false`) and its problems, one per line. */
interface Report {
  readonly code: number;
  readonly text: string;
}

interface Stage {
  readonly agent: string;
  readonly failed: string;
  readonly files: Readonly<Record<string, string>>;
  readonly withRepo: (fn: (repo: Folder) => Promise<void>) => Promise<void>;
  readonly run: (root: string, fake: FakeClaude) => Promise<Report>;
}

function command(action: string): Stage["run"] {
  return async (root, fake) => {
    const result = await fx(["spec", action, "REQ-010", "--no-gate"], root, fake.env);
    return { code: result.code, text: result.stdout + result.stderr };
  };
}

const STAGES: readonly Stage[] = [
  {
    agent: "architect",
    failed: "ARCH_WRITE_FAILED",
    files: architect.AGENT_FILES,
    withRepo: (fn) => architect.withArchitectRepo(fn),
    run: command("architect"),
  },
  {
    agent: "planner",
    failed: "BREAKDOWN_WRITE_FAILED",
    files: planner.AGENT_FILES,
    withRepo: (fn) => planner.withPlannerRepo(fn),
    run: command("breakdown"),
  },
  {
    agent: "designer",
    failed: "DESIGN_WRITE_FAILED",
    files: designer.AGENT_FILES,
    withRepo: (fn) => designer.withDesignerRepo(fn),
    run: async (root, fake) => {
      const result = await designer.inProcess(fake, () => runDesigner({ root, request: "REQ-010", turn: 1 }));
      return { code: result.ok ? 0 : 1, text: designer.problemLines(result) };
    },
  },
  {
    agent: "spec-writer",
    failed: "SPEC_WRITE_FAILED",
    files: specWriter.AGENT_FILES,
    withRepo: (fn) => specWriter.withSpecRepo(fn),
    run: command("write"),
  },
];

describe("REQ-053/S-1 a project.yaml that does not parse stops the agents", () => {
  it("REQ-053/S-1/AC-3 the architect, planner, designer and spec writer stages fail and start no agent", async () => {
    for (const stage of STAGES) {
      await stage.withRepo(async (repo) => {
        const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: stage.files }]);
        await writeAll(repo.root, { [PROJECT_PATH]: brokenProject(stage.agent) });
        // Committed, so that the main checkout and the stage's worktree hold the same file.
        await git(["add", "--", PROJECT_PATH], repo.root);
        await git(["commit", "-q", "-m", "settings"], repo.root);
        const report = await stage.run(repo.root, fake);
        const label = `${stage.agent}\n${report.text}`;
        expect(report.code, label).toBe(1);
        expect(
          report.text.split("\n").some((line) => [stage.failed, "PROJECT_INVALID", NOT_PARSED].every((part) => line.includes(part))),
          label,
        ).toBe(true);
        expect(await fake.prompts(), label).toEqual([]);
        expect(await jsonLines(repo.root, RUNS), label).toEqual([]);
      });
    }
  }, 300_000);

  it("REQ-053/S-1/AC-3 openStory returns the problem once", async () => {
    await withStoryRepo(async ({ root }) => {
      await writeAll(root, { [PROJECT_PATH]: brokenProject("developer") });
      const opened = await openStory(root, TARGET);
      expect(Array.isArray(opened) ? opened.map((item) => item.code) : "a story context").toEqual(["PROJECT_INVALID"]);
    });
  });

  it("REQ-053/S-1/AC-4 the engine starts no process on a file that does not parse, and one agent on an invalid cost cap", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await fakeClaude(join(root, "..", "fake"), [{}]);
      const start = (): Promise<designer.Returned> =>
        designer.inProcess(fake, () =>
          runAgent({
            root,
            workdir: root,
            agent: "developer",
            playbook: "You write code.",
            prompt: "Write the code.",
            writablePaths: ["packages/kernel/src/**"],
            readOnlyPaths: [],
            target: TARGET,
            step: "green",
            attempt: 1,
          }),
        );

      await writeAll(root, { [PROJECT_PATH]: brokenProject("developer") });
      const refused = await start();
      expect(refused.ok).toBe(false);
      expect(refused.problems.map((item) => item.code)).toEqual(["PROJECT_INVALID"]);
      expect(refused.problems[0]?.message).toContain(NOT_PARSED);
      expect(await fake.calls()).toEqual([]);
      expect(await jsonLines(root, RUNS)).toEqual([]);

      await writeAll(root, { [PROJECT_PATH]: projectAnd("cost_caps: { story: 0 }") });
      const started = await start();
      expect(started.ok, designer.problemLines(started)).toBe(true);
      expect(await fake.prompts()).toHaveLength(1);
    });
  });
});
