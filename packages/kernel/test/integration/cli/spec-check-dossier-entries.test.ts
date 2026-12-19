import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");
const DOSSIER = ".factory/requests/REQ-010/dossier";

describe("REQ-032/S-1 fx spec check reads the dossier's entries as files", () => {
  it("REQ-032/S-1/AC-2 review: required dossier entries that are a folder or a broken link are reported", async () => {
    const root = await mkdtemp(join(tmpdir(), "fx-dossier-"));
    try {
      await mkdir(join(root, DOSSIER, "domain.md"), { recursive: true });
      await mkdir(join(root, DOSSIER, "decisions.md"), { recursive: true });
      await symlink("missing.md", join(root, DOSSIER, "questions.md"));
      await writeFile(join(root, ".factory", "project.yaml"), "format: 1\n");
      await writeFile(join(root, ".factory", "requests", "REQ-010", "request.md"), "---\nformat: 1\n---\n");

      const result = await run(process.execPath, [MAIN, "spec", "check"], root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const lines = result.stdout.split("\n");
      for (const name of ["domain.md", "decisions.md", "questions.md"]) {
        expect(
          lines.some((line) => line.startsWith(`${DOSSIER}/${name}:`)),
          `${name}\n${result.stdout}${result.stderr}`,
        ).toBe(true);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
