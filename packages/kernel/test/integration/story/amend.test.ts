import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NPM_SECRET } from "../../support/fake-secrets.ts";
import { appendLine, fakeClaude, fx, git, greenDone, jsonLines, PROJECT_FILES, STEPS, STORY, TARGET, withStoryRepo, type FakeClaude, type StoryRepo } from "../../support/story-repo.ts";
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

/** Turns the verifier on for the story gates, commits it, then drops the `When` line of S-1's AC-1. Returns a fake verifier with no call yet. */
async function breakVerifiedStory(repo: StoryRepo): Promise<FakeClaude> {
  await writeFile(join(repo.root, ".factory", "project.yaml"), `${PROJECT_FILES[".factory/project.yaml"] ?? ""}gates:\n  verify: [specs]\n`);
  await git(["commit", "-q", "-a", "-m", "verify the stories"], repo.root);
  const before = await readFile(join(repo.root, STORY), "utf8");
  const broken = await edit(repo.root, (text) => text.replace("When it is used\n", ""));
  expect(broken).not.toBe(before);
  const verdict = "format: 1\nitems:\n  - id: behaviour-described\n    verdict: pass\n  - id: ac-verifiable\n    verdict: pass\n";
  return fakeClaude(join(repo.root, "..", "fake-verifier"), [{ write: { ".fx/verdict.yaml": verdict } }]);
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
      expect(committed.includes(NPM_SECRET), "the committed steps.jsonl holds the secret").toBe(false);
    });
  });
});
