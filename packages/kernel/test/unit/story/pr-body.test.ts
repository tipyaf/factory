import { describe, expect, it } from "vitest";
import { addedDependencies } from "../../../src/check/added-dependencies.ts";
import type { RunRecord } from "../../../src/measure/record.ts";
import { prBody } from "../../../src/story/pr-body.ts";

const TOKENS = { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 };

function runRecord(target: string, step: string, computed: number | null, reported: number | null = computed): RunRecord {
  return {
    run_id: `${target}-${step}`,
    at: "2026-12-07T10:00:00.000Z",
    level: "L0",
    target,
    step,
    agent: "test-author",
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: {},
    tokens: TOKENS,
    duration_ms: 1000,
    turns: 1,
    cost_reported: reported,
    cost_computed: computed,
    status: "success",
    raw_ref: "raw.jsonl",
  };
}

const STORIES = [
  { target: "REQ-010/S-1", title: "Double and half", commit: "abc1234" },
  { target: "REQ-010/S-2", title: "Square", commit: "def5678" },
];

function lines(text: string): string[] {
  return text.split("\n").filter((line) => line.trim() !== "");
}

/** Asserts that `expected` are lines of `body`, in that order. */
function expectInOrder(body: string, expected: readonly string[]): void {
  const all = lines(body);
  const positions = expected.map((line) => all.indexOf(line));
  for (const [index, position] of positions.entries()) expect(position, expected[index]).toBeGreaterThanOrEqual(0);
  expect([...positions].sort((a, b) => a - b)).toEqual(positions);
}

describe("REQ-022/S-4 the body of a request's pull request", () => {
  it("REQ-022/S-4/AC-1 builds the title, stories, cost and checks from the records", () => {
    const body = prBody({
      request: "REQ-010",
      title: "Arithmetic",
      stories: STORIES,
      runs: [
        runRecord("REQ-010/S-1", "red", 0.5),
        runRecord("REQ-010/S-1", "green", 0.25),
        runRecord("REQ-010/S-2", "verify", 0.3),
        runRecord("REQ-010/S-2", "red", 0.4),
      ],
      checks: [
        { name: "unit tests", ok: true },
        { name: "coverage", ok: true },
      ],
    });
    expect(lines(body)[0]).toBe("## REQ-010 Arithmetic");
    expectInOrder(body, [
      "### Stories",
      "| REQ-010/S-1 | Double and half | abc1234 |",
      "| REQ-010/S-2 | Square | def5678 |",
      "### Cost",
      "| red | 2 | 0.90 |",
      "| green | 1 | 0.25 |",
      "| specs gate (verify) | 1 | 0.30 |",
      "| total | 4 | 1.45 |",
      "### Checks",
    ]);
    expect(lines(body).slice(-2)).toEqual(["- unit tests: pass", "- coverage: pass"]);
  });

  it("REQ-022/S-4/AC-1 orders stories by number, falls back to the reported cost and shows no verify row without verify runs", () => {
    const body = prBody({
      request: "REQ-010",
      title: "Arithmetic",
      stories: [...STORIES].reverse(),
      runs: [runRecord("REQ-010/S-1", "green", null, 0.2), runRecord("REQ-010/S-1", "red", 0.1)],
      checks: [
        { name: "unit tests", ok: true },
        { name: "coverage", ok: false },
      ],
    });
    expectInOrder(body, ["| REQ-010/S-1 | Double and half | abc1234 |", "| REQ-010/S-2 | Square | def5678 |"]);
    expectInOrder(body, ["| green | 1 | 0.20 |", "| red | 1 | 0.10 |", "| total | 2 | 0.30 |"]);
    expect(body).not.toContain("specs gate (verify)");
    expect(lines(body).slice(-2)).toEqual(["- unit tests: pass", "- coverage: fail"]);
  });
});

describe("REQ-057/S-2 the pull request body lists the added dependencies", () => {
  it("REQ-057/S-2/AC-4 adds the section before the checks, and nothing for an empty list", () => {
    const input = { request: "REQ-010", title: "Arithmetic", stories: STORIES, runs: [], checks: [{ name: "unit tests", ok: true }] };
    const dependencies = [
      { name: "@scope/fresh", version: "3.1.0", isNew: true },
      { name: "alpha", version: "2.0.0", isNew: false },
    ];
    expectInOrder(prBody({ ...input, dependencies }), [
      "### Dependencies added to the lockfile",
      "- `@scope/fresh` 3.1.0 (new)",
      "- `alpha` 2.0.0 (new version)",
      "### Checks",
    ]);

    expect(prBody({ ...input, dependencies: [] })).toBe(prBody(input));
  });

  it("REQ-057/S-2/AC-4 a lockfile key writes no Markdown of its own in the body", () => {
    const payload = "![x](https://evil.test/p.png) @someone fixes #1";
    for (const key of [`evil@1.0.0 ${payload}`, `evil@1.0.0\` ${payload} \``]) {
      const result = addedDependencies(undefined, `lockfileVersion: "9.0"\npackages:\n  ${JSON.stringify(key)}: {}\n`);
      // Refusing the lockfile is safe too; dropping the package in silence is not.
      if ("problem" in result) continue;
      const body = prBody({ request: "REQ-010", title: "Arithmetic", stories: STORIES, runs: [], checks: [], dependencies: result.added });
      expect(body, key).toContain("evil");
      const outsideCode = body.replaceAll(/`[^`\n]*`/g, "");
      for (const markdown of ["![x](", "@someone", "fixes #1"]) expect(outsideCode, key).not.toContain(markdown);
    }
  });
});
