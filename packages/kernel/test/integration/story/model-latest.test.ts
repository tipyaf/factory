import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDesigner } from "../../../src/loop/designer.ts";
import * as architect from "../../support/architect-repo.ts";
import * as designer from "../../support/designer-repo.ts";
import { PAST_TABLE, priceTable, PROJECT_PATH, projectWith, startedModels, writeAll } from "../../support/model-tables.ts";
import * as planner from "../../support/planner-repo.ts";
import * as specWriter from "../../support/spec-write-repo.ts";
import { fakeClaude, fx, git, jsonLines, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo, type FakeClaude, type FakeRun } from "../../support/story-repo.ts";

/** Runs agents: macOS only, listed in `scripts/macos-integration-tests.txt`. */

const RUNS = ".factory/state/runs.jsonl";
const GATES = ".factory/state/gates.jsonl";
const VERIFY = ["gates:", "  verify: [specs]"];
const OPUS_5_5 = "claude-opus-5-5";
const OPUS_5_6 = "claude-opus-5-6";
const BOTH = priceTable(OPUS_5_5, OPUS_5_6);

const PASS: FakeRun = {
  write: { ".fx/verdict.yaml": "format: 1\nitems:\n  - id: behaviour-described\n    verdict: pass\n  - id: ac-verifiable\n    verdict: pass\n" },
};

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

const ARCHITECT: Stage = {
  agent: "architect",
  failed: "ARCH_WRITE_FAILED",
  files: architect.AGENT_FILES,
  withRepo: (fn) => architect.withArchitectRepo(fn),
  run: command("architect"),
};

const STAGES: readonly Stage[] = [
  ARCHITECT,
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

/** Commits `files`, so that the main checkout and the stage's worktree hold the same settings. */
async function commitFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  await writeAll(root, files);
  await git(["add", "--", ...Object.keys(files)], root);
  await git(["commit", "-q", "-m", "settings"], root);
}

/** Each stage, with each of the settings of its agent, reports its problem holding the code and starts no agent. */
async function expectStagesRefuse(cases: readonly (readonly [settings: string, code: string])[]): Promise<void> {
  for (const stage of STAGES) {
    await stage.withRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: stage.files }]);
      for (const [settings, code] of cases) {
        const label = `${stage.agent} { ${settings} }`;
        await commitFiles(repo.root, { [PROJECT_PATH]: projectWith({ [stage.agent]: settings }), [PAST_TABLE]: `${BOTH}# ${settings}\n` });
        const report = await stage.run(repo.root, fake);
        expect(report.code, `${label}\n${report.text}`).toBe(1);
        expect(
          report.text.split("\n").some((line) => line.includes(stage.failed) && line.includes(code)),
          `${label}: ${stage.failed} holding ${code} in\n${report.text}`,
        ).toBe(true);
        expect(await fake.prompts(), label).toEqual([]);
      }
    });
  }
}

async function lastGate(root: string): Promise<Record<string, unknown>> {
  return (await jsonLines(root, GATES)).filter((record) => record["target"] === TARGET).at(-1) ?? {};
}

/** `fx gate specs` with each of the verifier's settings records an invalid verdict holding the code and starts no agent. */
async function expectGateRefuses(cases: readonly (readonly [settings: string, code: string])[]): Promise<void> {
  await withStoryRepo(async (repo) => {
    const fake = await fakeClaude(join(repo.root, "..", "fake"), [PASS]);
    for (const [settings, code] of cases) {
      await writeAll(repo.root, { [PROJECT_PATH]: projectWith({ verifier: settings }, VERIFY), [PAST_TABLE]: BOTH });
      const result = await fx(["gate", "specs", TARGET], repo.root, fake.env);
      expect(result.code, `${settings}\n${result.stdout}${result.stderr}`).toBe(1);
      expect(await fake.prompts(), settings).toEqual([]);
      const record = await lastGate(repo.root);
      expect(record["result"], settings).toBe("fail");
      const invalid = ((record["problems"] ?? []) as { code: string; message: string }[]).filter((item) => item.code === "VERDICT_INVALID");
      expect(invalid.map((item) => item.message).join("\n"), settings).toContain(code);
    }
  });
}

describe("REQ-052/S-1 a story runs on the exact model ID", () => {
  it("REQ-052/S-1/AC-4 the test author starts with the highest version, and its run record holds it", async () => {
    await withStoryRepo(
      async (repo) => {
        const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
        const start = await fx(["story", "start", TARGET], repo.root, fake.env);
        expect(start.code, start.stdout + start.stderr).toBe(0);
        const red = await fx(["story", "red", TARGET], repo.root, fake.env);
        expect(startedModels(await fake.calls()), red.stdout + red.stderr).toEqual([OPUS_5_6]);
        expect(red.code, red.stdout + red.stderr).toBe(0);
        expect((await jsonLines(repo.root, RUNS)).map((run) => run["requested_model"])).toEqual([OPUS_5_6]);
      },
      { [PROJECT_PATH]: projectWith({ "test-author": "model: opus@latest" }), [PAST_TABLE]: BOTH },
    );
  });

  it("REQ-052/S-1/AC-4 a bad value of another agent stops the story before any run", async () => {
    await withStoryRepo(
      async (repo) => {
        const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
        const start = await fx(["story", "start", TARGET], repo.root, fake.env);
        expect(start.code, start.stdout + start.stderr).toBe(0);
        // The bad value comes once the story is started, so that `red` is the command that meets it.
        await writeAll(repo.root, { [PROJECT_PATH]: projectWith({ developer: "model: opus@5" }) });
        const red = await fx(["story", "red", TARGET], repo.root, fake.env);
        expect(red.code, red.stdout + red.stderr).toBe(1);
        expect(red.stdout + red.stderr).toContain("AGENT_MODEL_INVALID");
        expect(await fake.prompts()).toEqual([]);
        expect(await jsonLines(repo.root, RUNS)).toEqual([]);
      },
      { [PROJECT_PATH]: projectWith({ developer: `model: ${OPUS_5_5}` }), [PAST_TABLE]: BOTH },
    );
  });
});

describe("REQ-052/S-1 the gate's verifier runs on the exact model ID", () => {
  it("REQ-052/S-1/AC-5 a newer model in the table runs the verifier again, once", async () => {
    await withStoryRepo(async (repo) => {
      await writeAll(repo.root, { [PROJECT_PATH]: projectWith({ verifier: "model: opus@latest" }, VERIFY), [PAST_TABLE]: priceTable(OPUS_5_5) });
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [PASS]);
      const gate = async (): Promise<Record<string, unknown>> => {
        const result = await fx(["gate", "specs", TARGET], repo.root, fake.env);
        expect(result.code, result.stdout + result.stderr).toBe(0);
        const verifier = (await lastGate(repo.root))["verifier"];
        expect(verifier).toBeDefined();
        return verifier as Record<string, unknown>;
      };

      await gate();
      expect(startedModels(await fake.calls())).toEqual([OPUS_5_5]);

      await writeAll(repo.root, { [PAST_TABLE]: BOTH });
      const second = await gate();
      expect(startedModels(await fake.calls())).toEqual([OPUS_5_5, OPUS_5_6]);
      expect(second).not.toHaveProperty("reused_from");

      const third = await gate();
      expect(startedModels(await fake.calls())).toEqual([OPUS_5_5, OPUS_5_6]);
      expect(third["reused_from"]).toBe(second["run_id"]);
    });
  });

  it("REQ-052/S-1/AC-5 a bad verifier model is an invalid verdict and starts no agent", async () => {
    await expectGateRefuses([["model: opus@5", "AGENT_MODEL_INVALID"]]);
  });

  it("REQ-052/S-1/AC-8 an invalid effort or cache_ttl of the verifier is an invalid verdict and starts no agent", async () => {
    await expectGateRefuses([
      [`model: ${OPUS_5_5}, effort: extreme`, "AGENT_EFFORT_INVALID"],
      [`model: ${OPUS_5_5}, cache_ttl: 2d`, "AGENT_CACHE_TTL_INVALID"],
    ]);
  });
});

describe("REQ-052/S-1 the architect, planner, designer and spec writer stages", () => {
  it("REQ-052/S-1/AC-6 each stage refuses a bad model and starts no agent", async () => {
    await expectStagesRefuse([["model: opus@5", "AGENT_MODEL_INVALID"]]);
  }, 300_000);

  it("REQ-052/S-1/AC-6 a stage starts its agent with the exact ID", async () => {
    await ARCHITECT.withRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: ARCHITECT.files }]);
      await commitFiles(repo.root, { [PROJECT_PATH]: projectWith({ architect: "model: opus@latest" }), [PAST_TABLE]: BOTH });
      const report = await ARCHITECT.run(repo.root, fake);
      expect(startedModels(await fake.calls()), report.text).toEqual([OPUS_5_6]);
      expect(report.code, report.text).toBe(0);
    });
  });

  it("REQ-052/S-1/AC-8 each stage refuses an invalid effort, then an invalid cache_ttl, and starts no agent", async () => {
    await expectStagesRefuse([
      [`model: ${OPUS_5_5}, effort: extreme`, "AGENT_EFFORT_INVALID"],
      [`model: ${OPUS_5_5}, cache_ttl: 2d`, "AGENT_CACHE_TTL_INVALID"],
    ]);
  }, 300_000);
});
