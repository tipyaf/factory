import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");
const REQ = ".factory/requests/REQ-010";
const STORY = `${REQ}/stories/S-1.md`;
const GATES = ".factory/state/gates.jsonl";

function story(levels: readonly string[]): string {
  const lines = [
    "---",
    "format: 1",
    "id: S-1",
    "request: REQ-010",
    "title: First",
    "component: kernel",
    "rules: [TST-001]",
    "predicted_files:",
    "  - packages/kernel/src/math.ts",
    "---",
    "## Behaviour",
    "Does it.",
    "## Acceptance criteria",
  ];
  levels.forEach((level, index) => {
    lines.push(`### AC-${String(index + 1)} — Works`, "Given a", "When b", "Then c", `Level: ${level}`, "");
  });
  return lines.join("\n");
}

function checklist(): string {
  const lines = ["format: 1", "stage: specs", "target: REQ-010/S-1", "items:"];
  for (const id of ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"]) {
    lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${STORY}#AC-1`);
  }
  return lines.join("\n") + "\n";
}

function files(levels: readonly string[]): Readonly<Record<string, string>> {
  return {
    ".factory/project.yaml": [
      "format: 1",
      "project:",
      "  id: demo",
      "  autonomy_level: L0",
      "components:",
      "  kernel:",
      "    path: packages/kernel",
      '    business_logic: ["src/**"]',
      "",
    ].join("\n"),
    ".factory/rules/TST-001.md": "---\nformat: 1\nid: TST-001\nkind: mandatory\n---\nTests name their AC.\n",
    [`${REQ}/request.md`]: [
      "---",
      "format: 1",
      "id: REQ-010",
      "type: feature",
      "title: Demo",
      "wave: W0",
      "components: [kernel]",
      "---",
      "## Need",
      "Why.",
      "## Scope",
      "- What.",
      "## Stories",
      "- S-1 — First",
    ].join("\n"),
    [STORY]: story(levels),
    [`${REQ}/checklists/specs-S-1.yaml`]: checklist(),
  };
}

interface GateRecord {
  readonly result: string;
  readonly problems: readonly { path: string; line: number; code: string; message: string }[];
}

async function withWorkspace<T>(workspace: Readonly<Record<string, string>>, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-gate-"));
  try {
    for (const [path, text] of Object.entries(workspace)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function fx(args: readonly string[], cwd: string): Promise<RunResult> {
  return run(process.execPath, [MAIN, ...args], cwd);
}

async function lastRecord(dir: string): Promise<GateRecord> {
  const lines = (await readFile(join(dir, GATES), "utf8")).split("\n").filter((line) => line !== "");
  return JSON.parse(lines.at(-1) ?? "null") as GateRecord;
}

describe("REQ-008/S-7 the specs gate requires a unit AC for decision files", () => {
  it("REQ-008/S-7/AC-3 a decision file with only integration ACs fails the specs gate", async () => {
    await withWorkspace(files(["integration", "integration"]), async (dir) => {
      const result = await fx(["gate", "specs", "REQ-010/S-1"], dir);
      expect(result.code).toBe(1);
      const record = await lastRecord(dir);
      expect(record.result).toBe("fail");
      expect(record.problems.map((problem) => [problem.code, problem.path])).toEqual([["SPEC_DECISION_NO_UNIT", STORY]]);
      expect(record.problems[0]?.message).toContain("packages/kernel/src/math.ts");
    });
  });
});
