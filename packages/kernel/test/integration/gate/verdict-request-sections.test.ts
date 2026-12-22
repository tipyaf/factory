import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import { fakeClaude, fx, jsonLines, PROJECT_FILES, REQ, STORY, TARGET, withStoryRepo, type FakeClaude, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const REQUEST = `${REQ}/request.md`;
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs]\nagents:\n  verifier: { model: claude-opus-5-5 }\n`;

const PASS: FakeRun = {
  write: {
    ".fx/verdict.yaml": ["format: 1", "items:", "  - id: behaviour-described", "    verdict: pass", "  - id: ac-verifiable", "    verdict: pass", ""].join("\n"),
  },
};

interface Verifier {
  readonly run_id?: unknown;
  readonly key?: unknown;
  readonly reused_from?: unknown;
}

async function lastGate(root: string): Promise<Record<string, unknown>> {
  return (await jsonLines(root, GATES)).filter((record) => record["target"] === TARGET).at(-1) ?? {};
}

function verifierOf(record: Readonly<Record<string, unknown>>): Verifier {
  return record["verifier"] ?? {};
}

function fingerprintsOf(record: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> {
  return (record["fingerprints"] ?? {}) as Readonly<Record<string, string>>;
}

async function gateSpecs(repo: StoryRepo, fake: FakeClaude): Promise<number | null> {
  const result = await fx(["gate", "specs", TARGET], repo.root, fake.env);
  return result.code;
}

async function replaceIn(root: string, path: string, from: string, to: string): Promise<string> {
  const text = await readFile(join(root, path), "utf8");
  expect(text, path).toContain(from);
  const changed = text.replace(from, to);
  await writeFile(join(root, path), changed);
  return changed;
}

describe("REQ-050/S-4 the verdict key follows the cited request sections", () => {
  it("REQ-050/S-4/AC-4 a change in an uncited section reuses the verdict, a change in a cited section runs the verifier", async () => {
    await withStoryRepo(async (repo) => {
      await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
      await replaceIn(repo.root, STORY, "rules: [TST-001]", "request_sections: [Need]\nrules: [TST-001]");
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS, PASS]);
      expect(await gateSpecs(repo, fake)).toBe(0);
      expect(await fake.prompts()).toHaveLength(1);
      const firstRecord = await lastGate(repo.root);
      const first = verifierOf(firstRecord);
      expect(typeof first.key).toBe("string");

      // Inside `## Scope` only: the story does not cite it.
      const scopeChanged = await replaceIn(repo.root, REQUEST, "- Double and half.", "- Double, half and nothing else.");
      expect(await gateSpecs(repo, fake)).toBe(0);
      expect(await fake.prompts()).toHaveLength(1);
      const reusedRecord = await lastGate(repo.root);
      const reused = verifierOf(reusedRecord);
      expect(reused.reused_from).toBe(first.run_id);
      expect(reused.key).toBe(first.key);
      // The gate's validity still covers the whole request.md, as the request-level gate does.
      expect(fingerprintsOf(reusedRecord)[REQUEST]).toBe(fingerprintText(scopeChanged));
      expect(fingerprintsOf(reusedRecord)[REQUEST]).not.toBe(fingerprintsOf(firstRecord)[REQUEST]);

      // Inside `## Need`, the cited section.
      await replaceIn(repo.root, REQUEST, "Numbers.", "Whole numbers only.");
      expect(await gateSpecs(repo, fake)).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain("## Cited request sections");
      expect(prompts[1]).toContain("Whole numbers only.");
      const fresh = verifierOf(await lastGate(repo.root));
      expect(fresh).not.toHaveProperty("reused_from");
      expect(typeof fresh.key).toBe("string");
      expect(fresh.key).not.toBe(first.key);
    });
  });
});
