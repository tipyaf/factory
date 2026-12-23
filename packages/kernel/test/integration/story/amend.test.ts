import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NPM_SECRET } from "../../support/fake-secrets.ts";
import * as architect from "../../support/architect-repo.ts";
import * as planner from "../../support/planner-repo.ts";
import * as specWriter from "../../support/spec-write-repo.ts";
import {
  ACTOR_MISSING,
  appendLine,
  fakeClaude,
  fx,
  git,
  greenDone,
  jsonLines,
  PROJECT_FILES,
  REQ,
  stateFiles,
  STEPS,
  STORY,
  TARGET,
  withStoryRepo,
  type FakeClaude,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { run } from "../../support/temp-workspace.ts";

const GATES = ".factory/state/gates.jsonl";
const AMENDMENTS = ".factory/state/amendments.jsonl";
const BRANCH = "fx/REQ-010/integration";
const REASON = "AC-1 held before any code";

async function edit(root: string, change: (text: string) => string): Promise<string> {
  const text = change(await readFile(join(root, STORY), "utf8"));
  await writeFile(join(root, STORY), text);
  return text;
}

describe("REQ-016/S-3 fx spec amend", () => {
  it("REQ-016/S-3/AC-2 re-gates, commits on the integration branch and records the amendment", async () => {
    await withStoryRepo(async (repo) => {
      const edited = await edit(repo.root, (text) => text.replace("Double and half.\n", "Double and half. Halving rounds down.\n"));
      const head = await git(["rev-parse", "HEAD"], repo.root);
      const gatesBefore = (await jsonLines(repo.root, GATES)).length;

      const result = await fx(["spec", "amend", TARGET, "--reason", REASON], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);

      const added = (await jsonLines(repo.root, GATES)).slice(gatesBefore);
      expect(added.map((record) => [record["stage"], record["target"], record["result"]])).toEqual([
        ["specs", "REQ-010/S-1", "pass"],
        ["specs", "REQ-010/S-2", "pass"],
      ]);

      const amendments = await jsonLines(repo.root, AMENDMENTS);
      expect(amendments).toHaveLength(1);
      const amendment = amendments[0] ?? {};
      expect(amendment["reason"]).toBe(REASON);
      expect(amendment["target"]).toBe(TARGET);
      expect(amendment["by"]).toBe("Ada");
      expect(amendment["files"]).toContain(STORY);
      expect(amendment["regated"]).toEqual(["REQ-010/S-1", "REQ-010/S-2"]);

      expect(await git(["log", "-1", "--format=%s", BRANCH], repo.root)).toBe("spec(REQ-010/S-1): amend");
      expect(await git(["show", `${BRANCH}:${STORY}`], repo.root)).toBe(edited.trim());
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(head);
      expect(await git(["rev-parse", "--abbrev-ref", "HEAD"], repo.root)).toBe("main");
      expect(await readFile(join(repo.root, STORY), "utf8")).toBe(edited);
    });
  });

  it("REQ-016/S-3/AC-2 refuses a short reason and an amendment with no changed file", async () => {
    await withStoryRepo(async (repo) => {
      const nothing = await fx(["spec", "amend", TARGET, "--reason", REASON, "--json"], repo.root);
      expect(nothing.code, nothing.stdout + nothing.stderr).toBe(1);
      expect(() => JSON.parse(nothing.stdout) as unknown).not.toThrow();
      expect(nothing.stdout).toContain("AMEND_NOTHING");

      await edit(repo.root, (text) => text.replace("Double and half.\n", "Double and half. Halving rounds down.\n"));
      const short = await fx(["spec", "amend", TARGET, "--reason", "  typo    "], repo.root);
      expect(short.code, short.stdout + short.stderr).toBe(1);
      expect(short.stdout + short.stderr).toContain("AMEND_REASON");
      expect(await jsonLines(repo.root, AMENDMENTS)).toEqual([]);
      expect(await git(["branch", "--list", BRANCH], repo.root)).toBe("");
    });
  });

  it("REQ-016/S-3/AC-3 refuses a broken amendment without recording or committing it", async () => {
    await withStoryRepo(async (repo) => {
      await edit(repo.root, (text) => text.replace("When it is used\n", ""));

      const result = await fx(["spec", "amend", TARGET, "--reason", REASON], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("AC_STRUCTURE");
      expect(await jsonLines(repo.root, AMENDMENTS)).toEqual([]);
      expect(await git(["branch", "--list", BRANCH], repo.root)).toBe("");
    });
  });
});

/** Turns the verifier on for the story gates and commits it. Returns a fake verifier that passes, with no call yet. */
async function verifyStories(repo: StoryRepo): Promise<FakeClaude> {
  await writeFile(join(repo.root, ".factory", "project.yaml"), `${PROJECT_FILES[".factory/project.yaml"] ?? ""}gates:\n  verify: [specs]\n`);
  await git(["commit", "-q", "-a", "-m", "verify the stories"], repo.root);
  const verdict = "format: 1\nitems:\n  - id: behaviour-described\n    verdict: pass\n  - id: ac-verifiable\n    verdict: pass\n";
  return fakeClaude(join(repo.root, "..", "fake-verifier"), [{ write: { ".fx/verdict.yaml": verdict } }]);
}

/** Turns the verifier on (`verifyStories`), then drops the `When` line of S-1's AC-1. */
async function breakVerifiedStory(repo: StoryRepo): Promise<FakeClaude> {
  const fake = await verifyStories(repo);
  const before = await readFile(join(repo.root, STORY), "utf8");
  const broken = await edit(repo.root, (text) => text.replace("When it is used\n", ""));
  expect(broken).not.toBe(before);
  return fake;
}

describe("REQ-055/S-2 fx spec amend stops on a specs problem before any gate", () => {
  it("REQ-055/S-2/AC-1 a story amendment with a specs problem prints it once and starts no gate and no agent", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await breakVerifiedStory(repo);
      const gates = await readFile(join(repo.root, GATES), "utf8");

      const result = await fx(["spec", "amend", TARGET, "--reason", REASON], repo.root, fake.env);
      const output = result.stdout + result.stderr;
      expect(result.code, output).toBe(1);
      const lines = output.split("\n");
      const reported = lines.filter((line) => line.includes("AC_STRUCTURE"));
      expect(reported, output).toHaveLength(1);
      expect(reported[0]).toMatch(/S-1\.md:\d+ AC_STRUCTURE \S/);
      expect(lines.filter((line) => line.startsWith("gate "))).toEqual([]);
      expect(await fake.calls()).toEqual([]);
      expect(await readFile(join(repo.root, GATES), "utf8")).toBe(gates);
    });
  });

  it("REQ-055/S-2/AC-3 the JSON output of the refusal lists no gate and no re-gated target", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await breakVerifiedStory(repo);

      const result = await fx(["--json", "spec", "amend", TARGET, "--reason", REASON], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const report = JSON.parse(result.stdout) as Record<string, unknown>;
      expect(report["amended"]).toBe(false);
      expect(report["regated"]).toEqual([]);
      expect(report["gates"]).toEqual([]);
      expect(report["files"]).toContain(STORY);
      const problems = report["problems"] as readonly { readonly code: string }[];
      expect(problems.filter((problem) => problem.code === "AC_STRUCTURE")).toHaveLength(1);
    });
  });
});

/** The project with the reviews on and the verifier on for the story gates. */
const REVIEWED_AND_VERIFIED = `${(PROJECT_FILES[".factory/project.yaml"] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n")}gates:\n  verify: [specs]\n`;

/**
 * A folder with a `git` that plays another process: at the first `git show` after the amendment is recorded, which is its
 * scan, it appends `record` to the steps and leaves a file `done`. It then runs the real git.
 */
async function racingGit(root: string, record: Readonly<Record<string, unknown>>): Promise<string> {
  const real = (await run("/bin/sh", ["-c", "command -v git"], root)).stdout.trim();
  const bin = join(root, "..", "bin");
  await mkdir(bin);
  await writeFile(join(bin, "line"), `${JSON.stringify(record)}\n`);
  const script = [
    "#!/bin/sh",
    `case " $* " in *" show "*)`,
    `  if [ -s "${join(root, AMENDMENTS)}" ] && [ ! -e "${bin}/done" ]; then : > "${bin}/done"; cat "${bin}/line" >> "${join(root, STEPS)}"; fi;;`,
    "esac",
    `exec "${real}" "$@"`,
    "",
  ].join("\n");
  await writeFile(join(bin, "git"), script, { mode: 0o755 });
  return bin;
}

describe("REQ-057/S-1 fx spec amend commits no secret", () => {
  it("REQ-057/S-1/AC-4 refuses a secret in a record or in the amended story, keeping only its gate runs' records", async () => {
    const verdict = "format: 1\nitems:\n  - id: behaviour-described\n    verdict: pass\n  - id: ac-verifiable\n    verdict: pass\n";
    const cases = [
      { detail: NPM_SECRET, behaviour: "Halving rounds down.", place: STEPS },
      { detail: "nothing to hide", behaviour: `The token is ${NPM_SECRET}.`, place: STORY },
    ];
    for (const { detail, behaviour, place } of cases) {
      await withStoryRepo(async (repo) => {
        await greenDone(repo);
        await writeFile(join(repo.root, ".factory", "project.yaml"), REVIEWED_AND_VERIFIED);
        await git(["commit", "-q", "-m", "verify the stories", "--", ".factory/project.yaml"], repo.root);
        // A current review: an amendment that goes through supersedes it.
        await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [] });
        await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "alert", detail });
        await edit(repo.root, (text) => text.replace("Double and half.\n", `Double and half. ${behaviour}\n`));
        const steps = await jsonLines(repo.root, STEPS);
        const before = await git(["rev-parse", BRANCH], repo.root);
        const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [{ write: { ".fx/verdict.yaml": verdict } }]);

        const result = await fx(["--json", "spec", "amend", TARGET, "--reason", REASON], repo.root, { ...fake.env, FX_ACTOR: "user" });
        const output = result.stdout + result.stderr;
        expect(result.code, output).toBe(1);
        const report = JSON.parse(result.stdout) as { readonly amended: boolean; readonly problems: readonly { readonly code: string; readonly path?: string }[] };
        expect(report.amended).toBe(false);
        expect(report.problems.map((item) => [item.code, item.path])).toEqual([["SECRET_FOUND", place]]);
        expect(output).not.toContain(NPM_SECRET);

        expect(await git(["rev-parse", BRANCH], repo.root)).toBe(before);
        expect(await jsonLines(repo.root, AMENDMENTS)).toEqual([]);
        const after = await jsonLines(repo.root, STEPS);
        expect(after.slice(0, steps.length)).toEqual(steps);
        const added = after.slice(steps.length).map((record) => record["step"]);
        expect(added).toContain("verify");
        expect(added).not.toContain("review_superseded");
      });
    }

    // What is committed is the text that was scanned: a record appended after the scan has read its file stays out.
    await withStoryRepo(async ({ root }) => {
      await edit(root, (text) => text.replace("Double and half.\n", "Double and half. Halving rounds down.\n"));
      const record = { at: new Date().toISOString(), level: "L0", target: TARGET, step: "alert" };
      await appendLine(root, STEPS, { ...record, detail: "nothing to hide" });
      const bin = await racingGit(root, { ...record, detail: NPM_SECRET });
      await fx(["spec", "amend", TARGET, "--reason", REASON], root, { FX_ACTOR: "user", PATH: `${bin}:${process.env["PATH"] ?? ""}` });
      expect(await readFile(join(bin, "done"), "utf8")).toBe("");
      const committed = await git(["show", `${BRANCH}:${STEPS}`], root).catch(() => "");
      expect(committed, "the amendment was not committed").toContain("nothing to hide");
      expect(committed.includes(NPM_SECRET), "the committed steps.jsonl holds the secret").toBe(false);
    });
  });
});

const NO_ACTOR = { FX_ACTOR: "" };

describe("REQ-056/S-4 fx spec amend names its actor", () => {
  it("REQ-056/S-4/AC-1 is refused without a valid actor before any agent run, state write or branch move", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await verifyStories(repo);
      await edit(repo.root, (text) => text.replace("Double and half.\n", "Double and half. Halving rounds down.\n"));
      await git(["branch", BRANCH], repo.root);
      const state = await stateFiles(repo.root);
      const refs = await git(["for-each-ref"], repo.root);

      for (const [actor, code] of [["", "ACTOR_MISSING"], ["Ada", "ACTOR_INVALID"]] as const) {
        const env = { ...fake.env, FX_ACTOR: actor };
        const json = await fx(["spec", "amend", TARGET, "--reason", REASON, "--json"], repo.root, env);
        expect(json.code, json.stdout + json.stderr).toBe(1);
        const report = JSON.parse(json.stdout) as Record<string, unknown>;
        expect(report["amended"]).toBe(false);
        expect(report["gates"]).toEqual([]);
        expect((report["problems"] as readonly { readonly code: string }[]).map((item) => item.code)).toEqual([code]);

        const plain = await fx(["spec", "amend", TARGET, "--reason", REASON], repo.root, env);
        expect(plain.code, plain.stdout + plain.stderr).toBe(1);
        expect(plain.stdout + plain.stderr).toContain(code);
      }

      expect(await fake.calls()).toEqual([]);
      expect(await stateFiles(repo.root)).toEqual(state);
      expect(await git(["for-each-ref"], repo.root)).toBe(refs);
    });
  });

  it("REQ-056/S-4/AC-2 the amendment record has the declared actor next to by", async () => {
    await withStoryRepo(async (repo) => {
      await edit(repo.root, (text) => text.replace("Double and half.\n", "Double and half. Halving rounds down.\n"));

      const result = await fx(["spec", "amend", TARGET, "--reason", REASON], repo.root, { FX_ACTOR: "orchestrator" });
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const amendments = await jsonLines(repo.root, AMENDMENTS);
      expect(amendments).toHaveLength(1);
      expect(amendments[0]).toMatchObject({ target: TARGET, actor: "orchestrator", by: "Ada" });
    });
  });
});

interface StageRepo {
  readonly parent: string;
  readonly root: string;
}

interface SpecStage {
  readonly action: string;
  readonly files: Readonly<Record<string, string>>;
  readonly withRepo: (fn: (repo: StageRepo) => Promise<void>) => Promise<void>;
}

const SPEC_STAGES: readonly SpecStage[] = [
  { action: "breakdown", files: planner.AGENT_FILES, withRepo: (fn) => planner.withPlannerRepo(fn) },
  { action: "architect", files: architect.AGENT_FILES, withRepo: (fn) => architect.withArchitectRepo(fn) },
  { action: "write", files: specWriter.AGENT_FILES, withRepo: (fn) => specWriter.withSpecRepo(fn) },
];

describe("REQ-056/S-4 the stage commands need an actor for their gate", () => {
  it("REQ-056/S-4/AC-3 breakdown, architect and write are refused without an actor before anything starts, and write --no-gate is not", async () => {
    for (const { action, files, withRepo } of SPEC_STAGES) {
      await withRepo(async (repo) => {
        const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: files }]);
        const env = { ...fake.env, ...NO_ACTOR };

        const usage = await fx(["spec", action, "REQ-010", "--bogus"], repo.root, env);
        expect(usage.code, `${action}\n${usage.stdout}${usage.stderr}`).toBe(2);
        const outside = await fx(["spec", action, "REQ-010"], repo.parent, env);
        expect(outside.code, `${action}\n${outside.stdout}${outside.stderr}`).toBe(2);

        const result = await fx(["spec", action, "REQ-010"], repo.root, env);
        const label = `${action}\n${result.stdout}${result.stderr}`;
        expect(result.code, label).toBe(1);
        expect(result.stdout.split("\n"), label).toContain(`${ACTOR_MISSING.code} ${ACTOR_MISSING.message}`);
        expect(await fake.calls(), label).toEqual([]);
        expect(await specWriter.exists(join(repo.parent, "demo.worktrees")), label).toBe(false);
        expect(await specWriter.branches(repo.root), label).toEqual(["main"]);
        expect(await jsonLines(repo.root, STEPS), label).toEqual([]);
      });
    }

    await specWriter.withSpecRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: specWriter.AGENT_FILES }]);
      const result = await fx(["spec", "write", "REQ-010", "--no-gate"], repo.root, { ...fake.env, ...NO_ACTOR });
      expect(result.stdout + result.stderr).not.toContain("ACTOR_MISSING");
      expect(await specWriter.specWrittenRecords(repo.root), result.stdout + result.stderr).toHaveLength(1);
    });
  });
});

const SIX = ["S-1", "S-2", "S-3", "S-4", "S-5", "S-6"];
const SECURITY_CHECKLIST = "docs/security-checklist.md";
const REQUEST_FILE = `${REQ}/request.md`;

/** A W3 request of six stories that cites a known security item, with the plan, the security checklist and every specs checklist. */
const SIX_STORIES: Readonly<Record<string, string>> = {
  ".factory/project.yaml": `${PROJECT_FILES[".factory/project.yaml"] ?? ""}paths:\n  security_checklist: ${SECURITY_CHECKLIST}\n`,
  ".factory/plan.yaml": 'format: 1\nlots:\n  - id: "3.0"\n    wave: W3\n    requests: [REQ-010]\n    summary: "Security"\n',
  [SECURITY_CHECKLIST]: "| Id | Requirement |\n|---|---|\n| SEC-001 | No secret |\n",
  [REQUEST_FILE]: `${(PROJECT_FILES[REQUEST_FILE] ?? "")
    .replace("wave: W0", "wave: W3")
    .replace("- S-2 — Square", SIX.slice(1).map((id) => `- ${id} — Square`).join("\n"))}\n## Notes\n**Items this request cites**: SEC-001\n`,
  ...Object.fromEntries(
    SIX.slice(2).flatMap((id) => [
      [`${REQ}/stories/${id}.md`, (PROJECT_FILES[`${REQ}/stories/S-2.md`] ?? "").replace("id: S-2", `id: ${id}`)],
      [`${REQ}/checklists/specs-${id}.yaml`, (PROJECT_FILES[`${REQ}/checklists/specs-S-2.yaml`] ?? "").replaceAll("S-2", id)],
    ]),
  ),
  [`${REQ}/checklists/specs.yaml`]: specWriter.requestChecklist(),
};

describe("REQ-057/S-3 fx spec amend prints the warnings of its gates", () => {
  it("REQ-057/S-3/AC-4 an amended request of six stories passes and warns on stderr, with --json too", async () => {
    for (const flags of [[], ["--json"]]) {
      await withStoryRepo(async (repo) => {
        await edit(repo.root, (text) => text.replace("Double and half.\n", "Double and half. Halving rounds down.\n"));

        const result = await fx([...flags, "spec", "amend", "REQ-010", "--reason", REASON], repo.root, { FX_ACTOR: "user" });
        expect(result.code, result.stdout + result.stderr).toBe(0);
        const printed = result.stderr.split("\n").filter((line) => line.startsWith("warning: "));
        expect(printed, result.stderr).toHaveLength(1);
        expect(printed[0]).toMatch(/^warning: \.factory\/requests\/REQ-010\/request\.md:\d+ REQUEST_STORIES_MANY .*\b6\b/);
      }, SIX_STORIES);
    }
  });
});
