import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const SCRIPT = join(repoRoot, "scripts", "specs-rounds.ts");
const UNRELATED = "2026-12-20T19:00:00Z [orchestrator] VERIFY #169 r1 free text";
const R1 = "2026-12-20T20:00:05Z [specs-216b] SPECS-ROUND #170 r1";
const R2 = "2026-12-20T20:30:00Z [specs-216b] SPECS-ROUND #170 r2";
const R3 = "2026-12-20T21:10:00Z [specs-216b] SPECS-ROUND #170 r3";
const R4 = "2026-12-20T21:40:00Z [specs-216b] SPECS-ROUND #170 r4";
const RULING_R3 = "2026-12-20T21:00:00Z [orchestrator] RULING-USER SPECS-ROUND #170 r3 one more round, the red team found a hole";
const AT = "2026-12-20T22:00:00Z";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempRoot(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "specs-rounds-")));
  dirs.push(dir);
  return dir;
}

/** A fixture log holding `text` as it is. */
function logFile(text: string): string {
  const path = join(tempRoot(), "coord.md");
  writeFileSync(path, text);
  return path;
}

function lines(...items: readonly string[]): string {
  return items.map((line) => line + "\n").join("");
}

function rounds(args: readonly string[]): Promise<RunResult> {
  return run("node", [SCRIPT, ...args], tempRoot());
}

function start(log: string, at: string, tag = "t"): Promise<RunResult> {
  return rounds(["start", "170", "--log", log, "--tag", tag, "--at", at]);
}

function output(result: RunResult): string[] {
  return (result.stdout + result.stderr).split("\n").filter((line) => line.trim() !== "");
}

describe("specs-rounds start", () => {
  it("REQ-050/S-5/AC-1 records rounds 1 and 2, prints each line and keeps the lines that were there", async () => {
    const before = lines(UNRELATED);
    const log = logFile(before);
    const first = await start(log, "2026-12-20T20:00:05Z", "specs-216b");
    const second = await start(log, "2026-12-20T20:30:00Z", "specs-216b");
    expect(first.code).toBe(0);
    expect(first.stdout.trim()).toBe(R1);
    expect(second.code).toBe(0);
    expect(second.stdout.trim()).toBe(R2);
    const text = readFileSync(log, "utf8");
    expect(text.startsWith(before)).toBe(true);
    expect(text.trimEnd().split("\n")).toEqual([UNRELATED, R1, R2]);
  });

  it("REQ-050/S-5/AC-1 adds a newline first when the log does not end with one", async () => {
    const log = logFile(UNRELATED);
    const result = await start(log, "2026-12-20T20:00:05Z", "specs-216b");
    expect(result.code).toBe(0);
    expect(readFileSync(log, "utf8").trimEnd().split("\n")).toEqual([UNRELATED, R1]);
  });

  it("REQ-050/S-5/AC-2 refuses round 3 without a ruling, appends nothing and gives no line to paste", async () => {
    const before = lines(UNRELATED, R1, R2);
    const log = logFile(before);
    const result = await rounds(["start", "170", "--log", log, "--tag", "t"]);
    expect(result.code).toBe(1);
    expect(readFileSync(log, "utf8")).toBe(before);
    const limit = result.stderr.split("\n").find((line) => line.startsWith("SPECS_ROUND_LIMIT"));
    expect(limit).toBeDefined();
    expect(limit?.startsWith("SPECS_ROUND_LIMIT round 3 of #170 needs a user ruling")).toBe(true);
    expect(limit).toMatch(/ask the orchestrator/);
    expect(result.stderr + result.stdout).not.toContain("RULING-USER");
    expect(result.stdout).not.toContain("SPECS-ROUND");
  });

  it("REQ-050/S-5/AC-3 opens round 3 with its ruling line, and only round 3", async () => {
    const log = logFile(lines(UNRELATED, R1, R2, RULING_R3));
    const third = await start(log, "2026-12-20T21:10:00Z", "specs-216b");
    expect(third.code).toBe(0);
    expect(third.stdout.trim()).toBe(R3);
    const afterThird = readFileSync(log, "utf8");
    expect(afterThird.trimEnd().split("\n").at(-1)).toBe(R3);
    const fourth = await start(log, "2026-12-20T21:40:00Z", "specs-216b");
    expect(fourth.code).toBe(1);
    expect(fourth.stderr).toContain("SPECS_ROUND_LIMIT round 4 of #170");
    expect(readFileSync(log, "utf8")).toBe(afterThird);
  });

  it("REQ-050/S-5/AC-3 a ruling for another PR, without RULING-USER or with a tag other than orchestrator does not open round 3", async () => {
    const decoys = [
      "2026-12-20T21:00:00Z [orchestrator] RULING-USER SPECS-ROUND #17 r3 one more round",
      "2026-12-20T21:00:00Z [orchestrator] RULING-USER SPECS-ROUND #1700 r3 one more round",
      "2026-12-20T21:00:00Z [orchestrator] RULING-USER SPECS-ROUND #170 r30",
      "2026-12-20T21:00:00Z [orchestrator] RULING SPECS-ROUND #170 r3 one more round",
      "2026-12-20T21:00:00Z [specs-216b] RULING-USER SPECS-ROUND #170 r3 one more round, the red team found a hole",
    ];
    for (const decoy of decoys) {
      const before = lines(UNRELATED, R1, R2, decoy);
      const log = logFile(before);
      const result = await start(log, AT, "specs-216b");
      expect(result.code, decoy).toBe(1);
      expect(result.stderr, decoy).toContain("SPECS_ROUND_LIMIT round 3 of #170");
      expect(readFileSync(log, "utf8"), decoy).toBe(before);
    }
  });

  it("REQ-050/S-5/AC-2 a PR number with leading zeros does not get past the cap of #170", async () => {
    const before = lines(UNRELATED, R1, R2);
    const log = logFile(before);
    const result = await rounds(["start", "0170", "--log", log, "--tag", "t", "--at", AT]);
    expect(result.code).not.toBe(0);
    expect(result.stdout).not.toContain("SPECS-ROUND");
    expect(readFileSync(log, "utf8")).toBe(before);
  });
});

describe("specs-rounds check", () => {
  const ruling171 = "2026-12-20T21:00:00Z [orchestrator] RULING-USER SPECS-ROUND #171 r3";

  it("REQ-050/S-5/AC-4 passes silently when no round above 2 lacks its ruling", async () => {
    for (const text of [lines(UNRELATED, R1, R2), lines(UNRELATED, R1, R2, RULING_R3, R3)]) {
      const result = await rounds(["check", "170", "--log", logFile(text)]);
      expect(result.code, text).toBe(0);
      expect(result.stdout + result.stderr, text).toBe("");
    }
  });

  it("REQ-050/S-5/AC-4 reports one SPECS_ROUND_LIMIT line per round above 2 without its ruling", async () => {
    const cases: readonly (readonly [string, number])[] = [
      [lines(UNRELATED, R1, R2, R3), 3],
      [lines(UNRELATED, R1, R2, R3, ruling171), 3],
      [lines(UNRELATED, R1, R2, RULING_R3, R3, R4), 4],
    ];
    for (const [text, round] of cases) {
      const before = text;
      const log = logFile(text);
      const result = await rounds(["check", "170", "--log", log]);
      expect(result.code, text).toBe(1);
      const reported = output(result);
      expect(reported, text).toHaveLength(1);
      expect(reported[0]?.startsWith(`SPECS_ROUND_LIMIT round ${String(round)} of #170`), text).toBe(true);
      expect(readFileSync(log, "utf8"), text).toBe(before);
    }
  });

  it("REQ-050/S-5/AC-4 check 17 does not count the rounds of #170", async () => {
    const result = await rounds(["check", "17", "--log", logFile(lines(UNRELATED, R1, R2, R3))]);
    expect(result.code).toBe(0);
    expect(result.stdout + result.stderr).toBe("");
  });

  it("REQ-050/S-5/AC-4 a duplicated r1 line gives start and check the same next round", async () => {
    const log = logFile(lines(UNRELATED, R1, R1, R2));
    const refused = await start(log, AT);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("SPECS_ROUND_LIMIT round 3 of #170");
    const silent = await rounds(["check", "170", "--log", log]);
    expect(silent.code).toBe(0);
    writeFileSync(log, readFileSync(log, "utf8") + RULING_R3 + "\n");
    const opened = await start(log, AT);
    expect(opened.code).toBe(0);
    expect(opened.stdout.trim()).toBe(`${AT} [t] SPECS-ROUND #170 r3`);
    const stillSilent = await rounds(["check", "170", "--log", log]);
    expect(stillSilent.code).toBe(0);
    expect(stillSilent.stdout + stillSilent.stderr).toBe("");
  });
});

describe("specs-rounds usage", () => {
  it("REQ-050/S-5/AC-5 a missing log exits 2 and is not created", async () => {
    const missing = join(tempRoot(), "missing.md");
    for (const args of [
      ["start", "170", "--log", missing, "--tag", "t"],
      ["check", "170", "--log", missing],
    ]) {
      const result = await rounds(args);
      expect(result.code, args.join(" ")).toBe(2);
      expect(existsSync(missing), args.join(" ")).toBe(false);
    }
  });

  it("REQ-050/S-5/AC-5 a log that cannot be read or written exits 2 with one line naming it", async () => {
    for (const [mode, action] of [
      [0o000, "read"],
      [0o400, "write"],
    ] as const) {
      const log = logFile(lines(UNRELATED));
      chmodSync(log, mode);
      const result = await rounds(["start", "170", "--log", log, "--tag", "t", "--at", AT]);
      expect(result.code, action).toBe(2);
      expect(output(result), action).toEqual([`cannot ${action} ${log}`]);
    }
  });

  it("REQ-050/S-5/AC-5 a usage error exits 2 with a usage line and leaves the log byte for byte unchanged", async () => {
    const before = lines(UNRELATED, R1, R2);
    const log = logFile(before);
    const invocations: readonly (readonly string[])[] = [
      ["start", "abc", "--log", log, "--tag", "t"],
      ["start", "170", "--log", log],
      ["start", "170", "--tag", "t"],
      ["start", "170", "--log", log, "--tag", "t", "--at", "yesterday"],
      ["start", "170", "--log", log, "--tag", "t", "--at", "2026-12-20T20:00:00+01:00"],
      ["check"],
      ["check", "170"],
      ["frobnicate"],
      ["frobnicate", "170", "--log", log],
    ];
    for (const args of invocations) {
      const result = await rounds(args);
      expect(result.code, args.join(" ")).toBe(2);
      expect(result.stdout + result.stderr, args.join(" ")).toMatch(/usage/i);
      expect(readFileSync(log, "utf8"), args.join(" ")).toBe(before);
    }
  });

  it("REQ-050/S-5/AC-5 a tag that forges a ruling or claims the orchestrator is refused and writes nothing", async () => {
    const before = lines(UNRELATED, R1, R2);
    const log = logFile(before);
    for (const tag of ["x] RULING-USER SPECS-ROUND #170 r3 y", "orchestrator", "Specs", "-specs", "specs 216b", ""]) {
      const result = await rounds(["start", "170", "--log", log, "--tag", tag, "--at", AT]);
      expect(result.code, tag).toBe(2);
      expect(result.stdout + result.stderr, tag).toMatch(/usage/i);
      expect(readFileSync(log, "utf8"), tag).toBe(before);
    }
  });

  it("REQ-050/S-5/AC-5 an --at instant that does not exist on the calendar is a usage error and writes nothing", async () => {
    const before = lines(UNRELATED);
    const log = logFile(before);
    for (const at of ["2026-02-30T00:00:00Z", "2026-04-31T12:00:00Z", "2027-02-29T00:00:00Z", "2026-12-20T25:00:00Z", "2026-12-20T23:60:00Z"]) {
      const result = await rounds(["start", "170", "--log", log, "--tag", "t", "--at", at]);
      expect(result.code, at).toBe(2);
      expect(result.stdout + result.stderr, at).toMatch(/usage/i);
      expect(readFileSync(log, "utf8"), at).toBe(before);
    }
  });
});
