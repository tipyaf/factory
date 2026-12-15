import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");
const REQ = "REQ-010";

function story(id: string, kind?: string): string {
  return [
    "---",
    "format: 1",
    `id: ${id}`,
    `request: ${REQ}`,
    `title: Story ${id}`,
    "component: kernel",
    ...(kind === undefined ? [] : [`kind: ${kind}`]),
    "---",
    "## Behaviour",
    "Numbers.",
    "## Acceptance criteria",
    "### AC-1 — Works",
    "Given a number",
    "When it is used",
    "Then it works",
    "Level: unit",
    "",
  ].join("\n");
}

function finding(title: string, kind: string, severity: string, link: Record<string, string>): Record<string, unknown> {
  return { title, severity, ...link, proof: { command: "exit 1", output: "" }, class: kind };
}

function review(target: string, findings: readonly Record<string, unknown>[]): string {
  return JSON.stringify({ at: "2026-12-07T10:00:00.000Z", level: "L0", target, step: "review", findings });
}

const FILES: Readonly<Record<string, string>> = {
  ".factory/project.yaml": ["format: 1", "components:", "  kernel:", "    path: packages/kernel", ""].join("\n"),
  [`.factory/requests/${REQ}/request.md`]: [
    "---",
    "format: 1",
    `id: ${REQ}`,
    "type: feature",
    "title: Arithmetic",
    "wave: W0",
    "components: [kernel]",
    "---",
    "## Need",
    "Numbers.",
    "## Scope",
    "- Double and square.",
    "## Stories",
    "- S-1 — Double",
    "- S-2 — Square",
  ].join("\n"),
  [`.factory/requests/${REQ}/stories/S-1.md`]: story("S-1"),
  [`.factory/requests/${REQ}/stories/S-2.md`]: story("S-2"),
  ".factory/state/steps.jsonl": [
    review(`${REQ}/S-1`, [
      finding("Negative numbers untested", "advisory", "low", { criterion: `${REQ}/S-1/AC-1` }),
      finding("Double is wrong", "fix", "high", { criterion: `${REQ}/S-1/AC-1` }),
    ]),
    review(`${REQ}/S-2`, [finding("Error thrown", "advisory", "medium", { rule: "CODE-002" })]),
    "",
  ].join("\n"),
};

async function withProject<T>(
  fn: (root: string) => Promise<T>,
  overrides: Readonly<Record<string, string>> = {},
): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "fx-debt-"));
  try {
    for (const [path, text] of Object.entries({ ...FILES, ...overrides })) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function fx(args: readonly string[], cwd: string): Promise<RunResult> {
  return run(process.execPath, [MAIN, ...args], cwd);
}

describe("REQ-016/S-1 the fx check debt command", () => {
  it("REQ-016/S-1/AC-4 prints the advisory findings with their targets, then their count, and exits with 0", async () => {
    await withProject(async (root) => {
      const result = await fx(["check", "debt", REQ], root);
      expect(result.code, result.stderr).toBe(0);
      expect(result.stdout.trim().split("\n")).toEqual([
        `${REQ}/S-1 low Negative numbers untested (${REQ}/S-1/AC-1)`,
        `${REQ}/S-2 medium Error thrown (CODE-002)`,
        "2 advisory findings",
      ]);
      const json = await fx(["check", "debt", REQ, "--json"], root);
      expect(json.code, json.stderr).toBe(0);
      const document = JSON.parse(json.stdout) as { findings: { target: string; title: string }[] };
      expect(document.findings.map((item) => [item.target, item.title])).toEqual([
        [`${REQ}/S-1`, "Negative numbers untested"],
        [`${REQ}/S-2`, "Error thrown"],
      ]);
    });
  });

  it("REQ-016/S-1/AC-4 an unknown request, or a folder that is not a request, exits with 2", async () => {
    await withProject(async (root) => {
      const result = await fx(["check", "debt", "REQ-999"], root);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("REQ-999");
      await mkdir(join(root, ".factory", "requests", "notes"), { recursive: true });
      const notes = await fx(["check", "debt", "notes"], root);
      expect(notes.code, notes.stdout).toBe(2);
    });
  });
});

const S1_ONLY_REVIEWED: Readonly<Record<string, string>> = {
  ".factory/state/steps.jsonl": [
    review(`${REQ}/S-1`, [
      finding("Negative numbers untested", "advisory", "low", { criterion: `${REQ}/S-1/AC-1` }),
      finding("Double is wrong", "fix", "high", { criterion: `${REQ}/S-1/AC-1` }),
    ]),
    JSON.stringify({ at: "2026-12-07T10:05:00.000Z", level: "L0", target: `${REQ}/S-2`, step: "green" }),
    "",
  ].join("\n"),
};

const S2_TESTS_UNREVIEWED: Readonly<Record<string, string>> = {
  ...S1_ONLY_REVIEWED,
  [`.factory/requests/${REQ}/stories/S-2.md`]: story("S-2", "tests"),
};

describe("REQ-025/S-5 fx check debt names the stories with no review", () => {
  it("REQ-025/S-5/AC-2 names a test-only story with no review between the findings and the count", async () => {
    await withProject(async (root) => {
      const result = await fx(["check", "debt", REQ], root);
      expect(result.code, result.stderr).toBe(0);
      expect(result.stdout.trim().split("\n")).toEqual([
        `${REQ}/S-1 low Negative numbers untested (${REQ}/S-1/AC-1)`,
        `${REQ}/S-2 had no review: test-only story`,
        "1 advisory findings",
      ]);
    }, S2_TESTS_UNREVIEWED);
  });

  it("REQ-025/S-5/AC-2 names a code story with no review record as having none yet", async () => {
    await withProject(async (root) => {
      const result = await fx(["check", "debt", REQ], root);
      expect(result.code, result.stderr).toBe(0);
      expect(result.stdout.trim().split("\n")).toEqual([
        `${REQ}/S-1 low Negative numbers untested (${REQ}/S-1/AC-1)`,
        `${REQ}/S-2 had no review: no review record yet`,
        "1 advisory findings",
      ]);
    }, S1_ONLY_REVIEWED);
  });

  it("REQ-025/S-5/AC-3 the JSON document lists the unreviewed stories beside the findings", async () => {
    await withProject(async (root) => {
      const json = await fx(["check", "debt", REQ, "--json"], root);
      expect(json.code, json.stderr).toBe(0);
      const document = JSON.parse(json.stdout) as { findings: { target: string; title: string }[]; unreviewed: unknown };
      expect(document.findings.map((item) => [item.target, item.title])).toEqual([
        [`${REQ}/S-1`, "Negative numbers untested"],
      ]);
      expect(document.unreviewed).toEqual([{ target: `${REQ}/S-2`, kind: "tests" }]);
    }, S2_TESTS_UNREVIEWED);
  });

  it("REQ-025/S-5/AC-3 a request whose stories all have a review lists none and prints the findings and the count", async () => {
    await withProject(async (root) => {
      const json = await fx(["check", "debt", REQ, "--json"], root);
      expect(json.code, json.stderr).toBe(0);
      const document = JSON.parse(json.stdout) as { unreviewed: unknown };
      expect(document.unreviewed).toEqual([]);
      const result = await fx(["check", "debt", REQ], root);
      expect(result.code, result.stderr).toBe(0);
      expect(result.stdout.trim().split("\n")).toEqual([
        `${REQ}/S-1 low Negative numbers untested (${REQ}/S-1/AC-1)`,
        `${REQ}/S-2 medium Error thrown (CODE-002)`,
        "2 advisory findings",
      ]);
    }, { [`.factory/requests/${REQ}/stories/S-2.md`]: story("S-2", "tests") });
  });
});
