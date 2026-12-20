import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dossierFiles } from "../../support/design-dossier.ts";
import { fakeClaude, fx, PROJECT_FILES, withStoryRepo, type FakeRun } from "../../support/story-repo.ts";

const VERIFY = `${PROJECT_FILES[".factory/project.yaml"] ?? ""}gates:\n  verify: [specs, design]\n`;

const PASS: FakeRun = {
  write: {
    ".fx/verdict.yaml": [
      "format: 1",
      "items:",
      ...["request-faithful", "rules-respected", "english"].flatMap((id) => [`  - id: ${id}`, "    verdict: pass"]),
      "",
    ].join("\n"),
  },
};

describe("REQ-032/S-4 the agent run marker", () => {
  it("REQ-032/S-4/AC-7 the verifier of the design gate runs with FX_AGENT_RUN in its environment", async () => {
    await withStoryRepo(async (repo) => {
      await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);
      const result = await fx(["gate", "design", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const runs = (await fake.calls()).filter((call) => "prompt" in call);
      expect(runs).toHaveLength(1);
      expect(runs[0]?.["envNames"]).toContain("FX_AGENT_RUN");
    }, dossierFiles());
  });
});
