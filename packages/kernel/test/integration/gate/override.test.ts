import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");
const REQ = ".factory/requests/REQ-010";
const STORY = `${REQ}/stories/S-1.md`;
const GATES = ".factory/state/gates.jsonl";
const OVERRIDES = ".factory/state/overrides.jsonl";
const REASON = "AC-2 is fine as written";

const ITEMS = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];

const FILES: Readonly<Record<string, string>> = {
  ".factory/project.yaml": "format: 1\nproject:\n  autonomy_level: L0\ncomponents:\n  kernel: {}\n",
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
  // No Level: line, so the specs gate fails.
  [STORY]: [
    "---",
    "format: 1",
    "id: S-1",
    "request: REQ-010",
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
  ].join("\n"),
  [`${REQ}/checklists/specs-S-1.yaml`]: [
    "format: 1",
    "stage: specs",
    "target: REQ-010/S-1",
    "items:",
    ...ITEMS.flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${STORY}#AC-1`]),
  ].join("\n"),
};

async function withRepo<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-override-"));
  try {
    for (const [path, text] of Object.entries(FILES)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }
    await run("git", ["init", "-q"], dir);
    await run("git", ["config", "user.name", "Ada"], dir);
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function fx(args: readonly string[], cwd: string): Promise<RunResult> {
  return run(process.execPath, [MAIN, ...args], cwd);
}

async function lines(dir: string, file: string): Promise<Record<string, unknown>[]> {
  const text = await readFile(join(dir, file), "utf8").catch(() => "");
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("REQ-003/S-5 human override with a reason", () => {
  it("REQ-003/S-5/AC-1 override records who, why and what", async () => {
    await withRepo(async (dir) => {
      expect((await fx(["gate", "specs", "REQ-010/S-1"], dir)).code).toBe(1);
      const result = await fx(["gate", "override", "specs", "REQ-010/S-1", "--reason", REASON, "--cause", "spec"], dir);
      expect(result.code).toBe(0);
      const overrides = await lines(dir, OVERRIDES);
      expect(overrides).toHaveLength(1);
      expect(overrides[0]).toMatchObject({ level: "L0", stage: "specs", target: "REQ-010/S-1", by: "Ada", reason: REASON, previous_result: "fail" });
      expect(Number.isNaN(Date.parse(String(overrides[0]?.["at"])))).toBe(false);
      const gates = await lines(dir, GATES);
      expect(gates).toHaveLength(2);
      const { at: failedAt, ...failed } = gates[0] ?? {};
      const { at: passedAt, ...passed } = gates[1] ?? {};
      expect(passed).toEqual({ ...failed, result: "pass", overridden: true });
      expect(String(passedAt) >= String(failedAt)).toBe(true);
    });
  });

  it("REQ-003/S-5/AC-1 status shows the overridden gate", async () => {
    await withRepo(async (dir) => {
      await fx(["gate", "specs", "REQ-010/S-1"], dir);
      await fx(["gate", "override", "specs", "REQ-010/S-1", "--reason", REASON, "--cause", "spec"], dir);
      const status = await fx(["gate", "status", "REQ-010/S-1"], dir);
      expect(status.stdout).toMatch(/^specs: pass .* \(overridden\)$/m);
    });
  });

  it("REQ-003/S-5/AC-2 reason too short", async () => {
    await withRepo(async (dir) => {
      await fx(["gate", "specs", "REQ-010/S-1"], dir);
      const before = await lines(dir, GATES);
      const result = await fx(["gate", "override", "specs", "REQ-010/S-1", "--reason", "ok", "--cause", "spec"], dir);
      expect(result.code).toBe(1);
      expect(result.stdout + result.stderr).toContain("OVERRIDE_REASON");
      expect(await lines(dir, GATES)).toEqual(before);
      expect(await lines(dir, OVERRIDES)).toEqual([]);
      const json = await fx(["--json", "gate", "override", "specs", "REQ-010/S-1", "--reason", "  short   ", "--cause", "spec"], dir);
      expect(JSON.parse(json.stdout)).toEqual({ problems: [expect.objectContaining({ code: "OVERRIDE_REASON" })] });
    });
  });

  it("REQ-003/S-5/AC-3 nothing to override", async () => {
    await withRepo(async (dir) => {
      const result = await fx(["gate", "override", "specs", "REQ-010/S-1", "--reason", REASON, "--cause", "spec"], dir);
      expect(result.code).toBe(1);
      expect(result.stdout + result.stderr).toContain("OVERRIDE_NOTHING");
      expect(await lines(dir, OVERRIDES)).toEqual([]);
    });
  });

  it("REQ-003/S-5/AC-3 an override without a reason is a usage error", async () => {
    await withRepo(async (dir) => {
      await fx(["gate", "specs", "REQ-010/S-1"], dir);
      for (const args of [["specs", "REQ-010/S-1"], ["specs", "REQ-010/S-1", "--reason"], ["deploy", "REQ-010/S-1", "--reason", REASON, "--cause", "spec"], ["specs", "REQ-010/S-1", "--reason", REASON]]) {
        expect((await fx(["gate", "override", ...args], dir)).code, args.join(" ")).toBe(2);
      }
      expect(await lines(dir, OVERRIDES)).toEqual([]);
    });
  });
});

describe("REQ-016/S-4 fx gate override with a cause", () => {
  it("REQ-016/S-4/AC-3 records the cause given before the reason", async () => {
    await withRepo(async (dir) => {
      expect((await fx(["gate", "specs", "REQ-010/S-1"], dir)).code).toBe(1);
      const result = await fx(["gate", "override", "specs", "REQ-010/S-1", "--cause", "spec", "--reason", "the AC is amended"], dir);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect((await lines(dir, OVERRIDES)).at(-1)).toMatchObject({ stage: "specs", target: "REQ-010/S-1", reason: "the AC is amended", cause: "spec" });
    });
  });
});
