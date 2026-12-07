import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");

const FILES: Readonly<Record<string, readonly string[]>> = {
  ".factory/project.yaml": ["format: 1", "components:", "  kernel:", "    path: packages/kernel"],
  ".factory/rules/TST-001.md": ["---", "format: 1", "id: TST-001", "kind: mandatory", "---", "Tests name their AC."],
  ".factory/requests/REQ-002/request.md": [
    "---",
    "format: 1",
    "id: REQ-002",
    "type: feature",
    "title: Demo",
    "wave: W0",
    "owner: someone", // UNKNOWN_KEY at line 7
    "components: [kernel]",
    "---",
    "## Need",
    "Why.",
    "## Scope",
    "- What.",
    "## Stories",
    "- S-1 — First",
    "- S-2 — Second",
  ],
  ".factory/requests/REQ-002/stories/S-1.md": [
    "---",
    "format: 1",
    "id: S-1",
    "request: REQ-002",
    "title: First",
    "component: kernel",
    "---",
    "## Behaviour",
    "Does it.",
    "## Acceptance criteria",
    "### AC-1 — Works",
    "Given a",
    "When b",
    "Then c",
    "Level: unit",
  ],
  ".factory/requests/REQ-002/stories/S-2.md": [
    "---",
    "format: 1",
    "id: S-9", // ID_MISMATCH at line 3
    "request: REQ-002",
    "title: Second",
    "component: kernel",
    "depends_on: [S-1]",
    "---",
    "## Design", // SECTION_UNKNOWN at line 9
    "Notes.",
    "## Behaviour",
    "Does it.",
    "## Acceptance criteria",
    "### AC-1 — Works",
    "Given a",
    "When b",
    "Then c",
    "Level: unit",
  ],
};

async function withWorkspace<T>(files: Readonly<Record<string, readonly string[]>>, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-spec-"));
  try {
    for (const [path, lines] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), lines.join("\n") + "\n");
    }
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function fx(args: readonly string[], cwd: string): Promise<RunResult> {
  return run(process.execPath, [MAIN, ...args], cwd);
}

describe("REQ-002/S-6 the fx spec check command", () => {
  it("REQ-002/S-6/AC-1 the delivered specs pass", async () => {
    const result = await run("pnpm", ["exec", "fx", "spec", "check"], repoRoot);
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
  });

  it("REQ-002/S-6/AC-1 the .factory folder is found from a subfolder", async () => {
    const result = await fx(["spec", "check"], join(repoRoot, "packages", "kernel"));
    expect(result.code).toBe(0);
  });

  it("REQ-002/S-6/AC-2 problems are listed and sorted", async () => {
    await withWorkspace(FILES, async (dir) => {
      const result = await fx(["spec", "check"], dir);
      const lines = result.stdout.trimEnd().split("\n");
      expect(lines).toHaveLength(4);
      expect(lines[0]).toMatch(/^\.factory\/requests\/REQ-002\/request\.md:7 UNKNOWN_KEY /);
      expect(lines[1]).toMatch(/^\.factory\/requests\/REQ-002\/stories\/S-2\.md:3 ID_MISMATCH /);
      expect(lines[2]).toMatch(/^\.factory\/requests\/REQ-002\/stories\/S-2\.md:9 SECTION_UNKNOWN /);
      expect(lines[3]).toMatch(/^3 problems in \d+ files$/);
      expect(result.code).toBe(1);
    });
  });

  it("REQ-002/S-6/AC-3 JSON output", async () => {
    await withWorkspace(FILES, async (dir) => {
      const result = await fx(["--json", "spec", "check"], dir);
      const parsed = JSON.parse(result.stdout) as { problems: Record<string, unknown>[] };
      expect(parsed.problems).toHaveLength(3);
      for (const problem of parsed.problems) {
        expect(Object.keys(problem).sort()).toEqual(["code", "line", "message", "path"]);
      }
      expect(parsed.problems[1]).toMatchObject({ path: ".factory/requests/REQ-002/stories/S-2.md", line: 3, code: "ID_MISMATCH" });
      expect(result.code).toBe(1);
    });
  });

  it("REQ-002/S-6/AC-4 missing path", async () => {
    await withWorkspace(FILES, async (dir) => {
      const result = await fx(["spec", "check", ".factory/requests/REQ-404"], dir);
      expect(result.stderr).toContain("REQ-404");
      expect(result.code).toBe(2);
    });
  });

  it("REQ-002/S-6/AC-4 no .factory folder", async () => {
    await withWorkspace({ "empty.txt": [""] }, async (dir) => {
      const result = await fx(["spec", "check"], dir);
      expect(result.stderr).toContain(".factory");
      expect(result.code).toBe(2);
    });
  });
});
