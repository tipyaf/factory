import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");
const TEST_FILE = "packages/kernel/test/unit/math.test.ts";

function request(id: string): string {
  return [
    "---",
    "format: 1",
    `id: ${id}`,
    "type: feature",
    "title: Arithmetic",
    "wave: W0",
    "components: [kernel]",
    "---",
    "## Need",
    "Numbers.",
    "## Scope",
    "- Double and half.",
    "## Stories",
    "- S-1 — Double and half",
  ].join("\n");
}

function criterion(number: number, title: string): string[] {
  return [`### AC-${String(number)} — ${title}`, "Given a number", "When it is used", "Then it works", "Level: unit", ""];
}

function story(requestId: string): string {
  return [
    "---",
    "format: 1",
    "id: S-1",
    `request: ${requestId}`,
    "title: Double and half",
    "component: kernel",
    "---",
    "## Behaviour",
    "Double and half.",
    "## Acceptance criteria",
    ...criterion(1, "Doubles"),
    ...criterion(2, "Halves"),
  ].join("\n");
}

/** A test file whose test titles are the given ones; built so that this file's own titles stay unchanged. */
function testFile(titles: readonly string[]): string {
  const call = "it";
  return [
    'import { it } from "vitest";',
    ...titles.map((title) => `${call}(${JSON.stringify(title)}, () => {});`),
    "",
  ].join("\n");
}

/** A project of the given requests, each with one story `S-1` of `AC-1` and `AC-2`, and one test file. */
function project(requestIds: readonly string[], titles: readonly string[]): Record<string, string> {
  const files: Record<string, string> = {
    ".factory/project.yaml": ["format: 1", "components:", "  kernel:", "    path: packages/kernel", ""].join("\n"),
    [TEST_FILE]: testFile(titles),
  };
  for (const id of requestIds) {
    files[`.factory/requests/${id}/request.md`] = request(id);
    files[`.factory/requests/${id}/stories/S-1.md`] = story(id);
  }
  return files;
}

async function withProject<T>(files: Readonly<Record<string, string>>, fn: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "fx-coverage-"));
  try {
    for (const [path, text] of Object.entries(files)) {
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

const FIRST = "REQ-010";
const SECOND = "REQ-999";
const AC1 = `${FIRST}/S-1/AC-1`;
const AC2 = `${FIRST}/S-1/AC-2`;

describe("REQ-008/S-2 the fx check coverage command", () => {
  it("REQ-008/S-2/AC-1 reports the untested AC by its full ID and exits with 1", async () => {
    const result = await withProject(project([FIRST], [`${AC1} doubles`]), (root) => fx(["check", "coverage"], root));
    expect(result.code, result.stderr).toBe(1);
    const lines = result.stdout.split("\n").filter((line) => line.startsWith("AC_UNTESTED"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(AC2);
    expect(result.stdout).not.toMatch(new RegExp(`AC_UNTESTED[^\\n]*${AC1}(?!\\d)`));
  });

  it("REQ-008/S-2/AC-1 reports no untested AC when every AC is named", async () => {
    const result = await withProject(project([FIRST], [`${AC1} doubles`, `${AC2} halves`]), (root) => fx(["check", "coverage"], root));
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).not.toContain("AC_UNTESTED");
  });

  it("REQ-008/S-2/AC-2 --json prints one document with no problem, 2 criteria and 2 tests, and exits with 0", async () => {
    const result = await withProject(project([FIRST], [`${AC1} doubles`, `${AC2} halves`]), (root) =>
      fx(["check", "coverage", "--json"], root),
    );
    expect(result.code, result.stderr).toBe(0);
    const document = JSON.parse(result.stdout) as { problems: unknown[]; criteria: number; tests: number };
    expect(document.problems).toEqual([]);
    expect(document.criteria).toBe(2);
    expect(document.tests).toBe(2);
  });

  it("REQ-008/S-2/AC-2 --json lists the untested AC as a problem and exits with 1", async () => {
    const result = await withProject(project([FIRST], [`${AC1} doubles`]), (root) => fx(["check", "coverage", "--json"], root));
    expect(result.code, result.stderr).toBe(1);
    const document = JSON.parse(result.stdout) as { problems: { code: string; message: string }[]; criteria: number; tests: number };
    expect(document.problems).toHaveLength(1);
    expect(document.problems[0]?.code).toBe("AC_UNTESTED");
    expect(document.problems[0]?.message).toContain(AC2);
    expect(document.criteria).toBe(2);
    expect(document.tests).toBe(1);
  });

  const twoRequests = project([FIRST, SECOND], [`${AC1} doubles`, `${AC2} halves`, `${SECOND}/S-1/AC-1 doubles`]);

  it("REQ-008/S-2/AC-3 checks only the requests given and exits with 0", async () => {
    const result = await withProject(twoRequests, (root) => fx(["check", "coverage", FIRST], root));
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).not.toContain("AC_UNTESTED");
  });

  it("REQ-008/S-2/AC-3 checks every request when none is given and exits with 1", async () => {
    const result = await withProject(twoRequests, (root) => fx(["check", "coverage"], root));
    expect(result.code, result.stderr).toBe(1);
    expect(result.stdout).toContain(`${SECOND}/S-1/AC-2`);
  });

  it("REQ-008/S-2/AC-3 an argument that is not a request of the project is wrong usage and exits with 2", async () => {
    const result = await withProject(twoRequests, (root) => fx(["check", "coverage", "REQ-998"], root));
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("REQ-998");
  });
});
