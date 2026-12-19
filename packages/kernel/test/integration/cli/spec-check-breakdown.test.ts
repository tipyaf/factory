import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");
const REQ = ".factory/requests/REQ-010";
const BREAKDOWN = `${REQ}/breakdown.md`;
const REQUEST = `${REQ}/request.md`;

function story(id: string, title: string, dependsOn: readonly string[]): string[] {
  return [
    "---",
    "format: 1",
    `id: ${id}`,
    "request: REQ-010",
    `title: ${title}`,
    "component: kernel",
    ...(dependsOn.length === 0 ? [] : [`depends_on: [${dependsOn.join(", ")}]`]),
    "---",
    "## Behaviour",
    "Does it.",
    "## Acceptance criteria",
    "### AC-1 — Works",
    "Given a",
    "When b",
    "Then c",
    "Level: unit",
  ];
}

const FILES: Readonly<Record<string, readonly string[]>> = {
  ".factory/project.yaml": ["format: 1", "components:", "  kernel:", "    path: packages/kernel"],
  [REQUEST]: [
    "---",
    "format: 1",
    "id: REQ-010",
    "type: feature",
    "title: Arithmetic",
    "wave: W0",
    "components: [kernel]",
    "---",
    "## Need",
    "Numbers.",
    "## Scope",
    "- Double.",
    "- Halve.",
    "- Square.",
    "## Stories",
    "- S-1 — Double",
    "- S-2 — Halve",
    "- S-3 — Square",
  ],
  [`${REQ}/stories/S-1.md`]: story("S-1", "Double", []),
  [`${REQ}/stories/S-2.md`]: story("S-2", "Halve", ["S-1"]),
  [`${REQ}/stories/S-3.md`]: story("S-3", "Square", []),
};

const BREAKDOWN_TEXT = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Stories",
  "### S-1 — Double",
  "Component: kernel",
  "Depends on: none",
  "Needs: N-1",
  "",
  "### S-2 — Halve",
  "Component: kernel",
  "Depends on: S-1",
  "Needs: N-2",
  "",
  "### S-3 — Square",
  "Component: kernel",
  "Depends on: none",
  "Needs: N-3",
  "",
].join("\n");

async function withWorkspace<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-breakdown-"));
  try {
    for (const [path, lines] of Object.entries(FILES)) {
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

describe("REQ-031/S-1 fx spec check reads the breakdown", () => {
  it("REQ-031/S-1/AC-6 a valid breakdown passes, a missing field and an uncovered need fail", async () => {
    await withWorkspace(async (dir) => {
      const before = await fx(["spec", "check"], dir);
      expect(before.code, before.stdout + before.stderr).toBe(0);
      expect(before.stdout + before.stderr).not.toContain("breakdown.md");

      await writeFile(join(dir, BREAKDOWN), BREAKDOWN_TEXT);
      const valid = await fx(["spec", "check"], dir);
      expect(valid.code, valid.stdout + valid.stderr).toBe(0);
      expect(valid.stdout).toMatch(/^0 problems/m);

      await writeFile(join(dir, BREAKDOWN), BREAKDOWN_TEXT.replace("Needs: N-3\n", ""));
      const noNeeds = await fx(["spec", "check"], dir);
      expect(noNeeds.code, noNeeds.stdout + noNeeds.stderr).toBe(1);
      expect(noNeeds.stdout).toMatch(/^\.factory\/requests\/REQ-010\/breakdown\.md:\d+ BREAKDOWN_STORY_FIELD/m);

      await writeFile(join(dir, BREAKDOWN), BREAKDOWN_TEXT);
      const request = await readFile(join(dir, REQUEST), "utf8");
      await writeFile(join(dir, REQUEST), request.replace("- Square.\n", "- Square.\n- Cube.\n"));
      const uncovered = await fx(["spec", "check"], dir);
      expect(uncovered.code, uncovered.stdout + uncovered.stderr).toBe(1);
      expect(uncovered.stdout).toMatch(/^\.factory\/requests\/REQ-010\/breakdown\.md:\d+ BREAKDOWN_NEED_UNCOVERED .*N-4/m);
    });
  }, 60_000);
});
