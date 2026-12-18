import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");
const REQ = ".factory/requests/REQ-010";
const BREAKDOWN = `${REQ}/breakdown.md`;
const PLAN = `${REQ}/architecture.md`;
const SECOND_HEADING = "### S-2 — Halve";

const FILES: Readonly<Record<string, readonly string[]>> = {
  ".factory/project.yaml": ["format: 1", "components:", "  kernel:", "    path: packages/kernel"],
  ".factory/rules/CODE-004.md": ["---", "format: 1", "id: CODE-004", "kind: mandatory", "---", "Decisions are pure."],
  "docs/decisions/ADR-0007-order.md": ["# ADR-0007 Order"],
  [`${REQ}/request.md`]: [
    "---",
    "format: 1",
    "id: REQ-010",
    "type: feature",
    "title: Arithmetic",
    "wave: W0",
    "components: [kernel]",
    "rules: [CODE-004]",
    "---",
    "## Need",
    "Numbers.",
    "## Scope",
    "- Double.",
    "- Halve.",
    "## Stories",
    "",
  ],
  [BREAKDOWN]: [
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
    SECOND_HEADING,
    "Component: kernel",
    "Depends on: S-1",
    "Needs: N-2",
    "",
  ],
  [PLAN]: [
    "---",
    "format: 1",
    "request: REQ-010",
    "---",
    "## Modules",
    "The kernel gains a math module.",
    "## Interfaces",
    "- `double` — (n: number) => number",
    "## Data changes",
    "None.",
    "## Stories",
    "### S-1 — Double",
    "Component: kernel",
    "Depends on: none",
    "Interfaces: double",
    "Predicted files:",
    "- packages/kernel/src/double.ts",
    "",
    SECOND_HEADING,
    "Component: kernel",
    "Depends on: S-1",
    "Interfaces: double",
    "Predicted files:",
    "- packages/kernel/src/halve.ts",
    "",
    "## Decisions",
    "- D-1 — Compute with pure functions (cites: CODE-004)",
    "- D-2 — Keep the order of the stories (cites: ADR-0007)",
    "## Risks",
    "None.",
  ],
};

async function withWorkspace<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-plan-breakdown-"));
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

function specCheck(cwd: string): Promise<RunResult> {
  return run(process.execPath, [MAIN, "spec", "check"], cwd);
}

describe("REQ-031/S-6 fx spec check compares the plan with the breakdown", () => {
  it("REQ-031/S-6/AC-4 a matching plan passes, a retitled story fails, and with no breakdown the plan is held to nothing", async () => {
    await withWorkspace(async (dir) => {
      const first = await specCheck(dir);
      expect(first.stdout, first.stdout + first.stderr).toMatch(/^0 problems/m);
      expect(first.code).toBe(0);

      const plan = await readFile(join(dir, PLAN), "utf8");
      await writeFile(join(dir, PLAN), plan.replace(SECOND_HEADING, "### S-2 — Halve a number twice"));
      const second = await specCheck(dir);
      expect(second.stdout, second.stdout + second.stderr).toMatch(/^\.factory\/requests\/REQ-010\/architecture\.md:\d+ PLAN_BREAKDOWN_TITLE/m);
      expect(second.code).toBe(1);

      await rm(join(dir, BREAKDOWN));
      const third = await specCheck(dir);
      expect(third.code, third.stdout + third.stderr).toBe(0);
    });
  }, 60_000);
});
