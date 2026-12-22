import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const SCRIPT = join(repoRoot, "scripts", "efficiency-report.ts");
const HOTFIX = "2026-12-18T13:01:00Z";
const SPLIT = "2026-12-20T00:00:00Z";
const BEFORE = "2026-12-19T10:00:00.000Z";
const AFTER = "2026-12-21T10:00:00.000Z";
const LABELS = [
  "red stories",
  "precheck refusals",
  "red-gate refusals",
  "red attempt-2 runs",
  "specs stories gated",
  "specs verify runs",
  "specs verdict reuses",
];

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempRoot(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "efficiency-report-")));
  dirs.push(dir);
  return dir;
}

/** A root whose `.factory/state` holds the given files, written as they are. */
function stateRoot(files: Readonly<Record<string, string>>): string {
  const root = tempRoot();
  mkdirSync(join(root, ".factory", "state"), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, ".factory", "state", name), text);
  return root;
}

function jsonl(records: readonly unknown[]): string {
  return records.map((record) => JSON.stringify(record) + "\n").join("");
}

function report(root: string, args: readonly string[] = []): Promise<RunResult> {
  return run("node", [SCRIPT, "--root", root, ...args], root);
}

function lines(stdout: string): string[] {
  return stdout.split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

/** The lines of the block whose header starts with `header`, up to the next header or the skipped count. */
function block(stdout: string, header: string): string[] {
  const all = lines(stdout);
  const start = all.findIndex((line) => line.startsWith(header));
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = all.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("before ") || line.startsWith("from ") || line.startsWith("skipped lines"));
  return end === -1 ? rest : rest.slice(0, end);
}

/** Every number and null held by a JSON value, depth first. */
function scalars(value: unknown): (number | null)[] {
  if (value === null || typeof value === "number") return [value];
  if (Array.isArray(value)) return value.flatMap(scalars);
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).flatMap(scalars);
  return [];
}

/** Path, size, modification time and content of every file and folder under `root`. */
function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const info = statSync(path);
      const content = entry.isDirectory() ? "" : readFileSync(path, "utf8");
      out.set(path, `${String(info.mtimeMs)}|${content}`);
      if (entry.isDirectory()) walk(path);
    }
  };
  walk(root);
  return out;
}

const SPECS_GATES = [
  { at: AFTER, level: "story", stage: "specs", target: "REQ-010/S-1", result: "pass", problems: [], fingerprints: {}, overridden: false },
  {
    at: AFTER,
    level: "story",
    stage: "specs",
    target: "REQ-010/S-2",
    result: "pass",
    problems: [],
    fingerprints: {},
    overridden: false,
    verifier: { run_id: "run-y", reused_from: "run-x", items: [] },
  },
];

const SPECS_STEPS = [
  { at: AFTER, level: "story", target: "REQ-010/S-1", step: "verify", run_id: "v1", stage: "specs", result: "pass" },
  { at: AFTER, level: "story", target: "REQ-010/S-2", step: "verify", run_id: "v2", stage: "specs", result: "pass" },
  { at: AFTER, level: "story", target: "REQ-010/S-2", step: "red", run_id: "r1" },
];

describe("efficiency report: the script", () => {
  it("REQ-050/S-2/AC-2 --json gives the seven labels per block and null for a ratio with no gated story", async () => {
    const root = stateRoot({ "gates.jsonl": jsonl(SPECS_GATES), "steps.jsonl": jsonl(SPECS_STEPS) });
    const result = await report(root, ["--split", SPLIT, "--json"]);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.stdout) as { readonly split: unknown; readonly before: Record<string, unknown>; readonly from: Record<string, unknown> };
    expect(Object.keys(parsed.before).sort()).toEqual([...LABELS].sort());
    expect(Object.keys(parsed.from).sort()).toEqual([...LABELS].sort());
    expect(scalars(parsed.before["specs verify runs"])).toContain(null);
    expect(scalars(parsed.before["specs verdict reuses"])).toContain(null);
    expect(scalars(parsed.from["specs stories gated"])).toEqual([2]);
    expect(scalars(parsed.from["specs verify runs"])).toEqual(expect.arrayContaining([2, 10]));
    expect(scalars(parsed.from["specs verdict reuses"])).toEqual(expect.arrayContaining([1, 5]));
    expect(scalars(parsed.from["specs verify runs"])).not.toContain(null);
  });

  it("REQ-050/S-2/AC-3 without --split, a record at the hotfix instant is in the from block and one a millisecond earlier in before", async () => {
    const root = stateRoot({
      "steps.jsonl": jsonl([
        { at: "2026-12-18T13:00:59.999Z", level: "story", target: "REQ-010/S-1", step: "red_refused", attempt: 1, precheck: true },
        { at: "2026-12-18T13:01:00.000Z", level: "story", target: "REQ-010/S-2", step: "red_refused", attempt: 1 },
      ]),
    });
    const result = await run("node", [SCRIPT], root);
    expect(result.code).toBe(0);
    const before = block(result.stdout, `before ${HOTFIX}`);
    const from = block(result.stdout, `from ${HOTFIX}`);
    expect(before.find((line) => line.startsWith("precheck refusals:"))).toMatch(/^precheck refusals: 1 /);
    expect(before.find((line) => line.startsWith("red-gate refusals:"))).toMatch(/^red-gate refusals: 0 /);
    expect(from.find((line) => line.startsWith("precheck refusals:"))).toMatch(/^precheck refusals: 0 /);
    expect(from.find((line) => line.startsWith("red-gate refusals:"))).toMatch(/^red-gate refusals: 1 /);
  });

  it("REQ-050/S-2/AC-3 a --split that is not an ISO instant prints a usage line and exits 2", async () => {
    const root = stateRoot({ "steps.jsonl": jsonl(SPECS_STEPS) });
    const result = await report(root, ["--split", "not-a-date"]);
    expect(result.code).toBe(2);
    expect(`${result.stdout}\n${result.stderr}`.toLowerCase()).toContain("usage");
    expect(result.stdout).not.toContain("red stories:");
  });

  it("REQ-050/S-2/AC-3 an unknown option prints a usage line and exits 2", async () => {
    const root = stateRoot({ "steps.jsonl": jsonl(SPECS_STEPS) });
    const result = await report(root, ["--write", "out.txt"]);
    expect(result.code).toBe(2);
    expect(`${result.stdout}\n${result.stderr}`.toLowerCase()).toContain("usage");
    expect(readdirSync(root)).toEqual([".factory"]);
  });

  it("REQ-050/S-2/AC-4 a record holding U+2028 is one line, a bad line is skipped and counted, the last record needs no newline", async () => {
    const refused = JSON.stringify({ at: AFTER, level: "story", target: "REQ-010/S-1", step: "red_refused", attempt: 1, reason: "first\u2028second" });
    expect(refused).toContain("\u2028");
    const red = JSON.stringify({ at: AFTER, level: "story", target: "REQ-010/S-1", step: "red" });
    const root = stateRoot({ "steps.jsonl": `${refused}\nthis is not json\n${red}` });
    const result = await report(root, ["--split", SPLIT]);
    expect(result.code).toBe(0);
    const from = block(result.stdout, `from ${SPLIT}`);
    expect(from).toContain("red stories: 1");
    expect(from).toContain("red-gate refusals: 1 (10.0 per 10 stories)");
    expect(lines(result.stdout).at(-1)).toBe("skipped lines: 1");
  });

  it("REQ-050/S-2/AC-4 a root with no .factory/state prints zeros and n/a and exits 0", async () => {
    const root = tempRoot();
    const result = await report(root);
    expect(result.code).toBe(0);
    for (const header of [`before ${HOTFIX}`, `from ${HOTFIX}`]) {
      const shown = block(result.stdout, header);
      expect(shown).toContain("red stories: 0");
      expect(shown).toContain("specs stories gated: 0");
      for (const label of LABELS.filter((name) => name !== "red stories" && name !== "specs stories gated")) {
        expect(shown.find((line) => line.startsWith(`${label}:`))).toMatch(new RegExp(`^${label}: 0 \\(n/a\\b`));
      }
    }
    expect(lines(result.stdout).at(-1)).toBe("skipped lines: 0");
    expect(readdirSync(root)).toEqual([]);
  });

  it("REQ-050/S-2/AC-3 a --split with an impossible calendar date (2026-02-30) prints a usage line and exits 2", async () => {
    const root = stateRoot({ "steps.jsonl": jsonl([{ at: "2026-03-01T12:00:00.000Z", level: "story", target: "REQ-010/S-1", step: "red" }]) });
    const result = await report(root, ["--split", "2026-02-30T00:00:00Z"]);
    expect(result.code).toBe(2);
    expect(`${result.stdout}\n${result.stderr}`.toLowerCase()).toContain("usage");
    expect(result.stdout).not.toContain("red stories:");
  });

  it("REQ-050/S-2/AC-4 a line made only of spaces or of U+2028 is not JSON and is counted as skipped", async () => {
    const red = JSON.stringify({ at: AFTER, level: "story", target: "REQ-010/S-1", step: "red" });
    const root = stateRoot({ "steps.jsonl": `${red}\n \n   \n\u2028\n` });
    const result = await report(root, ["--split", SPLIT]);
    expect(result.code).toBe(0);
    expect(block(result.stdout, `from ${SPLIT}`)).toContain("red stories: 1");
    expect(lines(result.stdout).at(-1)).toBe("skipped lines: 3");
  });

  it("REQ-050/S-2/AC-4 a state file that is there and cannot be read exits 2 with one line naming it", async () => {
    for (const name of ["steps.jsonl", "runs.jsonl", "gates.jsonl"]) {
      const root = stateRoot({});
      mkdirSync(join(root, ".factory", "state", name));
      const result = await report(root);
      expect(result.code, name).toBe(2);
      expect(result.stdout, name).toBe("");
      expect(lines(result.stderr), name).toEqual([`cannot read ${join(root, ".factory", "state", name)}`]);
    }
  });

  it("REQ-050/S-2/AC-5 two runs give the same report and change no file under the root", async () => {
    const root = stateRoot({
      "steps.jsonl": jsonl([...SPECS_STEPS, { at: BEFORE, level: "story", target: "REQ-010/S-3", step: "red_refused", attempt: 1, precheck: true }]),
      "runs.jsonl": jsonl([{ run_id: "r2", at: AFTER, level: "story", target: "REQ-010/S-2", step: "red", agent: "test-author", attempt: 2, cost: null }]),
      "gates.jsonl": jsonl(SPECS_GATES),
    });
    const before = snapshot(root);
    const first = await report(root, ["--split", SPLIT]);
    const second = await report(root, ["--split", SPLIT]);
    expect(first.code).toBe(0);
    expect(first.stdout).toContain("red stories:");
    expect(second.stdout).toBe(first.stdout);
    expect(snapshot(root)).toEqual(before);
  });
});
