import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fakeClaude, fx, git, jsonLines, PROJECT_FILES, REQ, STEPS, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const AMENDMENTS = ".factory/state/amendments.jsonl";
const BRANCH = "fx/REQ-010/integration";
const REQUEST_FILE = `${REQ}/request.md`;
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs]\n`;
const REASON = "Notes: say how the lot is ordered";
const NOTE = "The stories land one after the other.";
const STORY_2 = `${REQ}/stories/S-2.md`;
const STORY_3 = `${REQ}/stories/S-3.md`;
const REQUEST_ITEMS = ["need-described", "scope-covered", "stories-gated", "rules-listed"];

const S2 = PROJECT_FILES[STORY_2] ?? "";
const S3 = S2.replace("id: S-2", "id: S-3").replace("title: Square", "title: Cube").replace("Square.", "Cube.").replace("square.ts", "cube.ts");
const CHECKLIST_3 = (PROJECT_FILES[`${REQ}/checklists/specs-S-2.yaml`] ?? "").replaceAll("S-2", "S-3");
const REQUEST = `${(PROJECT_FILES[REQUEST_FILE] ?? "").replace("- S-2 — Square", "- S-2 — Square\n- S-3 — Cube")}\n## Notes\n${NOTE}\n`;
const REQUEST_CHECKLIST = [
  "format: 1",
  "stage: specs",
  "target: REQ-010",
  "items:",
  ...REQUEST_ITEMS.flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${REQUEST_FILE}#stories`]),
  "",
].join("\n");

const FILES = { [STORY_3]: S3, [`${REQ}/checklists/specs-S-3.yaml`]: CHECKLIST_3, [REQUEST_FILE]: REQUEST };

function verdict(items: readonly string[]): FakeRun {
  const lines = ["format: 1", "items:", ...items.flatMap((id) => [`  - id: ${id}`, "    verdict: pass"]), ""];
  return { write: { ".fx/verdict.yaml": lines.join("\n") } };
}

const STORY_PASS = verdict(["behaviour-described", "ac-verifiable"]);
const REQUEST_PASS = verdict(["need-described", "scope-covered"]);

/**
 * The repository of AC-2: three stories and the request gated with the verifier, `landed` landed,
 * everything committed, then a sentence added to request.md's Notes. Returns the counts of the
 * gate and amendment records before the amendment.
 */
async function prepare(repo: StoryRepo, landed: readonly string[] = []): Promise<{ gates: number; amendments: number }> {
  await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
  await writeFile(join(repo.root, REQ, "checklists", "specs.yaml"), REQUEST_CHECKLIST);
  const fake = await fakeClaude(join(repo.root, "..", "fake-setup"), [STORY_PASS, STORY_PASS, STORY_PASS, REQUEST_PASS]);
  for (const target of ["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-3", "REQ-010"]) {
    const gate = await fx(["gate", "specs", target], repo.root, fake.env);
    if (gate.code !== 0) throw new Error(`specs gate for ${target} failed: ${gate.stdout}${gate.stderr}`);
  }
  for (const target of landed) await appendLine(repo.root, STEPS, { at: "2026-12-14T10:00:00.000Z", level: "L0", target, step: "landed" });
  await git(["add", "-A"], repo.root);
  await git(["commit", "-q", "-m", "gated"], repo.root);
  const text = await readFile(join(repo.root, REQUEST_FILE), "utf8");
  await writeFile(join(repo.root, REQUEST_FILE), text.replace(NOTE, `${NOTE} S-1 lands first.`));
  return { gates: (await jsonLines(repo.root, GATES)).length, amendments: (await jsonLines(repo.root, AMENDMENTS)).length };
}

function lineIndex(lines: readonly string[], text: string): number {
  return lines.findIndex((line) => line.includes(text));
}

describe("REQ-028/S-4 fx spec amend on a request", () => {
  it("REQ-028/S-4/AC-1 re-gates the stale stories in number order, S-2 before S-10", async () => {
    const files = {
      [REQUEST_FILE]: (PROJECT_FILES[REQUEST_FILE] ?? "").replace("- S-2 — Square", "- S-2 — Square\n- S-10 — Ten"),
      [`${REQ}/stories/S-10.md`]: S2.replace("id: S-2", "id: S-10"),
      [`${REQ}/checklists/specs-S-10.yaml`]: (PROJECT_FILES[`${REQ}/checklists/specs-S-2.yaml`] ?? "").replaceAll("S-2", "S-10"),
    };
    await withStoryRepo(async (repo) => {
      const path = join(repo.root, REQUEST_FILE);
      await writeFile(path, `${await readFile(path, "utf8")}\nA new sentence.\n`);

      const result = await fx(["spec", "amend", "REQ-010", "--reason", REASON, "--json"], repo.root);
      const outcome = JSON.parse(result.stdout) as Record<string, unknown>;
      expect(outcome["regated"], result.stdout + result.stderr).toEqual(["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-10", "REQ-010"]);
    }, files);
  });

  it("REQ-028/S-4/AC-2 re-gates every story then the request, and commits the amendment on the integration branch", async () => {
    await withStoryRepo(async (repo) => {
      const before = await prepare(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [STORY_PASS, STORY_PASS, STORY_PASS, REQUEST_PASS]);

      const result = await fx(["spec", "amend", "REQ-010", "--reason", REASON], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const lines = result.stdout.split("\n");
      const order = ["gate specs REQ-010/S-1: pass", "gate specs REQ-010/S-2: pass", "gate specs REQ-010/S-3: pass", "gate specs REQ-010: pass"].map((text) =>
        lineIndex(lines, text),
      );
      expect(order.every((index) => index >= 0), result.stdout).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(result.stdout).toContain("amended REQ-010: 1 files, re-gated REQ-010/S-1, REQ-010/S-2, REQ-010/S-3, REQ-010");

      for (const target of ["REQ-010", "REQ-010/S-2"]) {
        const status = await fx(["gate", "status", target], repo.root);
        expect(status.stdout, target).toMatch(/^specs: pass /m);
      }

      expect(await git(["rev-list", "--count", `main..${BRANCH}`], repo.root)).toBe("1");
      expect(await git(["log", "-1", "--format=%s", BRANCH], repo.root)).toBe("spec(REQ-010): amend");
      const committed = (await git(["show", "--name-only", "--format=", BRANCH], repo.root)).split("\n");
      expect(committed).toContain(REQUEST_FILE);
      expect(committed).toContain(GATES);
      expect(committed).toContain(AMENDMENTS);

      const amendments = (await jsonLines(repo.root, AMENDMENTS)).slice(before.amendments);
      expect(amendments).toHaveLength(1);
      const amendment = amendments[0] ?? {};
      expect(amendment["target"]).toBe("REQ-010");
      expect(amendment["files"]).toEqual([REQUEST_FILE]);
      expect(amendment["regated"]).toEqual(["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-3", "REQ-010"]);
    }, FILES);
  });

  it("REQ-028/S-4/AC-3 a failing story gate keeps the request gate from running and nothing is committed", async () => {
    await withStoryRepo(async (repo) => {
      const before = await prepare(repo);
      const checklist = (PROJECT_FILES[`${REQ}/checklists/specs-S-2.yaml`] ?? "").replace(
        `  - id: rules-listed\n    state: covered\n    anchor: ${STORY_2}#AC-1`,
        "  - id: rules-listed\n    state: missing\n    reason: CODE-004 not cited",
      );
      expect(checklist).toContain("CODE-004 not cited");
      await writeFile(join(repo.root, REQ, "checklists", "specs-S-2.yaml"), `${checklist}\n`);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [STORY_PASS]);

      const result = await fx(["spec", "amend", "REQ-010", "--reason", REASON], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const lines = result.stdout.split("\n");
      const s1 = lineIndex(lines, "gate specs REQ-010/S-1: pass");
      const s2 = lineIndex(lines, "gate specs REQ-010/S-2: fail");
      const s3 = lineIndex(lines, "gate specs REQ-010/S-3: pass");
      expect([s1, s2, s3].every((index) => index >= 0), result.stdout).toBe(true);
      expect(s1).toBeLessThan(s2);
      expect(s2).toBeLessThan(s3);
      expect(result.stdout).not.toContain("gate specs REQ-010:");

      const added = (await jsonLines(repo.root, GATES)).slice(before.gates);
      expect(added.filter((record) => record["target"] === "REQ-010")).toEqual([]);
      expect(await git(["branch", "--list", BRANCH], repo.root)).toBe("");
      expect(await jsonLines(repo.root, AMENDMENTS)).toHaveLength(before.amendments);
    }, FILES);
  });

  it("REQ-028/S-4/AC-4 a landed story is re-gated without the verifier, the others and the request with it", async () => {
    await withStoryRepo(async (repo) => {
      const before = await prepare(repo, ["REQ-010/S-1"]);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [STORY_PASS, STORY_PASS, REQUEST_PASS]);

      const result = await fx(["spec", "amend", "REQ-010", "--reason", REASON], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);

      const added = (await jsonLines(repo.root, GATES)).slice(before.gates);
      const last = (target: string): Record<string, unknown> | undefined => added.filter((record) => record["target"] === target).at(-1);
      expect(last("REQ-010/S-1")).toBeDefined();
      expect(last("REQ-010/S-1")).not.toHaveProperty("verifier");
      expect(last("REQ-010/S-2")).toHaveProperty("verifier");
      expect(last("REQ-010/S-3")).toHaveProperty("verifier");
      expect(last("REQ-010")).toHaveProperty("verifier");

      expect(await fake.prompts()).toHaveLength(3);
      const amendment = (await jsonLines(repo.root, AMENDMENTS)).at(-1) ?? {};
      expect(amendment["target"]).toBe("REQ-010");
      expect(amendment["verifier_skipped"]).toEqual(["REQ-010/S-1"]);
    }, FILES);
  });

  it("REQ-028/S-4/AC-5 a missing reason and a malformed request are wrong usage naming both forms", async () => {
    await withStoryRepo(async (repo) => {
      const text = await readFile(join(repo.root, REQUEST_FILE), "utf8");
      await writeFile(join(repo.root, REQUEST_FILE), text.replace(NOTE, `${NOTE} S-1 lands first.`));
      const gates = (await jsonLines(repo.root, GATES)).length;

      for (const args of [["spec", "amend", "REQ-010"], ["spec", "amend", "REQ-10", "--reason", "a long enough reason"]]) {
        const result = await fx(args, repo.root);
        expect(result.code, args.join(" ")).toBe(2);
        expect(result.stderr, args.join(" ")).toContain('fx spec amend <REQ-nnn[/S-n]> --reason "<text>"');
      }
      expect(await jsonLines(repo.root, GATES)).toHaveLength(gates);
      expect(await jsonLines(repo.root, AMENDMENTS)).toEqual([]);
    }, FILES);
  });
});
