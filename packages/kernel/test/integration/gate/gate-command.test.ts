import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");
const REQ = ".factory/requests/REQ-010";
const STORY = `${REQ}/stories/S-1.md`;
const GATES = ".factory/state/gates.jsonl";

const STORY_LINES = [
  "---",
  "format: 1",
  "id: S-1",
  "request: REQ-010",
  "title: First",
  "component: kernel",
  "rules: [TST-001]",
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

function checklist(stage: string, items: readonly string[], target = "REQ-010/S-1"): string {
  const lines = ["format: 1", `stage: ${stage}`, `target: ${target}`, "items:"];
  for (const id of items) lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${STORY}#AC-1`);
  return lines.join("\n") + "\n";
}

const SPECS_ITEMS = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];
const BUILD_ITEMS = ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "profile-rules-pass", "no-forbidden-pattern", "sources-classified", "review-closed"];

const FILES: Readonly<Record<string, string>> = {
  ".factory/project.yaml": "format: 1\nproject:\n  id: demo\n  autonomy_level: L0\ncomponents:\n  kernel:\n    path: packages/kernel\n",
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
  [STORY]: STORY_LINES.join("\n"),
  [`${REQ}/checklists/specs-S-1.yaml`]: checklist("specs", SPECS_ITEMS),
  [`${REQ}/checklists/build-S-1.yaml`]: checklist("build", BUILD_ITEMS),
};

interface GateRecord {
  readonly at: string;
  readonly level: string;
  readonly stage: string;
  readonly target: string;
  readonly result: string;
  readonly problems: readonly { path: string; line: number; code: string; message: string }[];
  readonly fingerprints: Readonly<Record<string, string>>;
  readonly overridden: boolean;
}

async function withWorkspace<T>(files: Readonly<Record<string, string>>, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-gate-"));
  try {
    for (const [path, text] of Object.entries(files)) {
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

async function gateLines(dir: string): Promise<string[]> {
  const text = await readFile(join(dir, GATES), "utf8").catch(() => "");
  return text.split("\n").filter((line) => line !== "");
}

async function lastRecord(dir: string): Promise<GateRecord> {
  const lines = await gateLines(dir);
  return JSON.parse(lines.at(-1) ?? "null") as GateRecord;
}

describe("REQ-003/S-4 the fx gate command and gate records", () => {
  it("REQ-003/S-4/AC-1 a passing gate is recorded", async () => {
    await withWorkspace(FILES, async (dir) => {
      const result = await fx(["gate", "specs", "REQ-010/S-1"], dir);
      expect(result.code).toBe(0);
      const record = await lastRecord(dir);
      expect(record).toMatchObject({ level: "L0", stage: "specs", target: "REQ-010/S-1", result: "pass", problems: [], overridden: false });
      expect(Object.keys(record.fingerprints).sort()).toEqual([".factory/rules/TST-001.md", `${REQ}/request.md`, STORY].sort());
      expect(Object.values(record.fingerprints).every((value) => /^sha256:[0-9a-f]{64}$/.test(value))).toBe(true);
      expect(Number.isNaN(Date.parse(record.at))).toBe(false);
    });
  });

  it("REQ-003/S-4/AC-1 the JSON output is the record", async () => {
    await withWorkspace(FILES, async (dir) => {
      const result = await fx(["--json", "gate", "specs", "REQ-010/S-1"], dir);
      expect(JSON.parse(result.stdout)).toEqual(await lastRecord(dir));
    });
  });

  it("REQ-003/S-4/AC-2 spec problems fail the gate", async () => {
    const files = { ...FILES, [STORY]: STORY_LINES.filter((line) => line !== "Level: unit").join("\n") };
    await withWorkspace(files, async (dir) => {
      const result = await fx(["gate", "specs", "REQ-010/S-1"], dir);
      expect(result.code).toBe(1);
      const record = await lastRecord(dir);
      expect(record.result).toBe("fail");
      expect(record.problems.map((problem) => [problem.code, problem.path])).toContainEqual(["AC_STRUCTURE", STORY]);
      expect(result.stdout).toContain("AC_STRUCTURE");
    });
  });

  it("REQ-003/S-4/AC-2 checklist and anchor problems fail the gate", async () => {
    const items = checklist("build", SPECS_ITEMS, "REQ-010/S-2").replace(`${STORY}#AC-1`, `${STORY}#AC-7`);
    const files = { ...FILES, [`${REQ}/checklists/specs-S-1.yaml`]: items };
    await withWorkspace(files, async (dir) => {
      expect((await fx(["gate", "specs", "REQ-010/S-1"], dir)).code).toBe(1);
      const codes = (await lastRecord(dir)).problems.map((problem) => problem.code);
      expect(codes).toContain("CHECKLIST_MISMATCH");
      expect(codes).toContain("ANCHOR_TARGET_MISSING");
    });
  });

  it("REQ-003/S-4/AC-3 records are append-only", async () => {
    await withWorkspace(FILES, async (dir) => {
      await fx(["gate", "specs", "REQ-010/S-1"], dir);
      await fx(["gate", "build", "REQ-010/S-1"], dir);
      const before = await gateLines(dir);
      expect(before).toHaveLength(2);
      await fx(["gate", "specs", "REQ-010/S-1"], dir);
      const after = await gateLines(dir);
      expect(after).toHaveLength(3);
      expect(after.slice(0, 2)).toEqual(before);
    });
  });

  it("REQ-003/S-4/AC-4 missing checklist", async () => {
    const files = Object.fromEntries(Object.entries(FILES).filter(([path]) => !path.includes("checklists/specs")));
    await withWorkspace(files, async (dir) => {
      const result = await fx(["gate", "specs", "REQ-010/S-1"], dir);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("specs-S-1.yaml");
      expect(await gateLines(dir)).toEqual([]);
    });
  });

  it("REQ-003/S-4/AC-4 bad arguments exit with 2 and append nothing", async () => {
    await withWorkspace(FILES, async (dir) => {
      for (const args of [["gate"], ["gate", "deploy", "REQ-010/S-1"], ["gate", "specs", "REQ-10/S-1"], ["gate", "specs"]]) {
        expect((await fx(args, dir)).code, args.join(" ")).toBe(2);
      }
      expect(await gateLines(dir)).toEqual([]);
    });
  });

  it("REQ-003/S-4/AC-5 status ignores invalidated records", async () => {
    await withWorkspace(FILES, async (dir) => {
      await fx(["gate", "specs", "REQ-010/S-1"], dir);
      const valid = await fx(["gate", "status", "REQ-010/S-1"], dir);
      expect(valid.code).toBe(0);
      expect(valid.stdout).toMatch(/^specs: pass /m);
      expect(valid.stdout).toMatch(/^build: no valid gate$/m);
      await writeFile(join(dir, STORY), STORY_LINES.join("\n").replace("Does it.", "Does it differently."));
      const after = await fx(["gate", "status", "REQ-010/S-1"], dir);
      expect(after.stdout).toMatch(/^specs: no valid gate$/m);
    });
  });

  it("REQ-003/S-4/AC-6 an earlier stage must still be valid", async () => {
    await withWorkspace(FILES, async (dir) => {
      expect((await fx(["gate", "specs", "REQ-010/S-1"], dir)).code).toBe(0);
      await writeFile(join(dir, STORY), STORY_LINES.join("\n").replace("Does it.", "Does it better."));
      const result = await fx(["gate", "build", "REQ-010/S-1"], dir);
      expect(result.code).toBe(1);
      expect((await lastRecord(dir)).problems.map((problem) => [problem.code, problem.path])).toContainEqual(["UPSTREAM_CHANGED", STORY]);
    });
  });

  it("REQ-003/S-4/AC-6 a build gate needs a passing specs gate", async () => {
    await withWorkspace(FILES, async (dir) => {
      expect((await fx(["gate", "build", "REQ-010/S-1"], dir)).code).toBe(1);
      expect((await lastRecord(dir)).problems.map((problem) => problem.code)).toContain("STAGE_NOT_PASSED");
    });
  });
});
