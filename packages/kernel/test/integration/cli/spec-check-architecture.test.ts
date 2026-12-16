import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");

const PLAN: readonly string[] = [
  "---", // 1
  "format: 1", // 2
  "request: REQ-010", // 3
  "---", // 4
  "## Modules", // 5
  "The kernel gains a parser.", // 6
  "## Interfaces", // 7
  "None.", // 8
  "## Data changes", // 9
  "None.", // 10
  "## Stories", // 11
  "### S-1 — Parse it", // 12
  "Component: kernel", // 13
  "Depends on: none", // 14
  "Interfaces: none", // 15
  "Predicted files:", // 16
  "- packages/kernel/src/a.ts", // 17
  "## Decisions", // 18
  "- D-1 — Parse with one pure function (cites: CODE-004)", // 19
  "- D-2 — Keep the order (cites: ADR-0007)", // 20
  "- D-3 — Keep the proposal in the request (cites: P-1)", // 21
  "## Risks", // 22
  "None.", // 23
];

function files(decisionsPath: string | undefined, adrFolder: string | undefined): Record<string, readonly string[]> {
  const result: Record<string, readonly string[]> = {
    ".factory/project.yaml": [
      "format: 1",
      ...(decisionsPath === undefined ? [] : ["paths:", `  decisions: ${decisionsPath}`]),
      "components:",
      "  kernel:",
      "    path: packages/kernel",
    ],
    ".factory/rules/CODE-004.md": ["---", "format: 1", "id: CODE-004", "kind: mandatory", "---", "Decisions are pure."],
    ".factory/requests/REQ-010/request.md": [
      "---",
      "format: 1",
      "id: REQ-010",
      "type: feature",
      "title: Demo",
      "wave: W0",
      "components: [kernel]",
      "rules: [CODE-004]",
      "---",
      "## Need",
      "Why.",
      "## Scope",
      "- What.",
      "## Stories",
      "- S-1 — Parse it",
    ],
    ".factory/requests/REQ-010/stories/S-1.md": [
      "---",
      "format: 1",
      "id: S-1",
      "request: REQ-010",
      "title: Parse it",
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
    ".factory/requests/REQ-010/architecture.md": PLAN,
    ".factory/requests/REQ-010/adr/P-1.md": [
      "---",
      "format: 1",
      "id: P-1",
      "title: Keep the proposal in the request",
      "---",
      "## Context",
      "The plan needs a place.",
      "## Decision",
      "It sits in the request folder.",
      "## Consequences",
      "A human moves it.",
    ],
  };
  if (adrFolder !== undefined) result[`${adrFolder}/ADR-0007-order.md`] = ["# ADR-0007 Order"];
  return result;
}

async function withWorkspace<T>(content: Readonly<Record<string, readonly string[]>>, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-plan-"));
  try {
    for (const [path, lines] of Object.entries(content)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), lines.join("\n") + "\n");
    }
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function specCheck(cwd: string): Promise<RunResult> {
  return run(process.execPath, [MAIN, "spec", "check"], cwd);
}

describe("REQ-030/S-1 fx spec check reads the plan and the proposals", () => {
  it("REQ-030/S-1/AC-5 the decisions folder of project.yaml: a valid plan passes, an uncited decision fails", async () => {
    await withWorkspace(files("adr-folder", "adr-folder"), async (dir) => {
      const first = await specCheck(dir);
      expect(first.stdout).toMatch(/^0 problems/m);
      expect(first.code).toBe(0);

      const plan = PLAN.map((line, index) => (index + 1 === 19 ? "- D-1 — Parse with one pure function" : line));
      await writeFile(join(dir, ".factory/requests/REQ-010/architecture.md"), plan.join("\n") + "\n");
      const second = await specCheck(dir);
      expect(second.stdout).toMatch(/^\.factory\/requests\/REQ-010\/architecture\.md:19 DECISION_UNCITED/m);
      expect(second.code).toBe(1);
    });
  });

  it("REQ-030/S-1/AC-5 the default decisions folder: an ADR in docs/decisions passes, an ADR in neither folder fails", async () => {
    await withWorkspace(files(undefined, "docs/decisions"), async (dir) => {
      const third = await specCheck(dir);
      expect(third.stdout).toMatch(/^0 problems/m);
      expect(third.code).toBe(0);
    });
    await withWorkspace(files(undefined, undefined), async (dir) => {
      const fourth = await specCheck(dir);
      expect(fourth.stdout).toContain("ADR_UNKNOWN");
      expect(fourth.code).toBe(1);
    });
  });
});
