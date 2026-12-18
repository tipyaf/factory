import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePlan } from "../../../src/spec/plan.ts";
import { renderPlanTables } from "../../../src/spec/plan-render.ts";
import { fx } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const WAVES = "docs/bootstrap/03-waves.md";
const STORIES = ".factory/requests/REQ-010/stories";
const BEFORE = "# Waves\n\nThe prose before the table stays as written.\n\n<!-- plan-table: W0 -->\n";
const AFTER = "<!-- /plan-table -->\n\nThe prose after the table stays as written.\n";

const PLAN = [
  "format: 1",
  "lots:",
  '  - id: "0.1"',
  "    wave: W0",
  "    requests: [REQ-010]",
  '    summary: "Arithmetic"',
  '  - id: "0.2"',
  "    wave: W0",
  "    requests: []",
  '    depends_on: ["0.1"]',
  '    summary: "Geometry, not written yet"',
  "",
].join("\n");

function storyFile(id: string): string {
  return `---\nformat: 1\nid: ${id}\nrequest: REQ-010\ntitle: Story ${id}\ncomponent: kernel\nrules: []\n---\n## Behaviour\nIt works.\n`;
}

/** A fresh project whose marked W0 table is the one the plan and its two story files render. */
async function withPlanProject<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const parsed = parsePlan(PLAN);
  if (parsed.plan === undefined) throw new Error("the fixture plan does not parse");
  const current = renderPlanTables(`${BEFORE}${AFTER}`, parsed.plan, { "REQ-010": 2 });
  expect(current.problems).toEqual([]);
  const files: Record<string, string> = {
    ".factory/project.yaml": "format: 1\nproject:\n  id: demo\n  autonomy_level: L0\ncomponents:\n  kernel: {}\n",
    ".factory/plan.yaml": PLAN,
    ".factory/requests/REQ-010/request.md": "---\nformat: 1\nid: REQ-010\ntype: feature\ntitle: Arithmetic\nwave: W0\ncomponents: [kernel]\n---\n## Need\nNumbers.\n",
    [`${STORIES}/S-1.md`]: storyFile("S-1"),
    [`${STORIES}/S-2.md`]: storyFile("S-2"),
    [WAVES]: current.text,
  };
  const dir = await mkdtemp(join(tmpdir(), "fx-plan-"));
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

async function expectProseKept(dir: string): Promise<string> {
  const text = await readFile(join(dir, WAVES), "utf8");
  expect(text.startsWith(BEFORE)).toBe(true);
  expect(text.endsWith(AFTER)).toBe(true);
  return text;
}

/** A fresh project with one request of one story, plus `files`. */
async function withFiles<T>(files: Readonly<Record<string, string>>, fn: (dir: string) => Promise<T>): Promise<T> {
  const all: Record<string, string> = {
    ".factory/project.yaml": "format: 1\nproject:\n  id: demo\n  autonomy_level: L0\ncomponents:\n  kernel: {}\n",
    [`${STORIES}/S-1.md`]: storyFile("S-1"),
    ...files,
  };
  const dir = await mkdtemp(join(tmpdir(), "fx-plan-"));
  try {
    for (const [path, text] of Object.entries(all)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("REQ-044/S-2 fx plan", () => {
  it("REQ-044/S-2/AC-3 check passes on a current file, refuses it once a story is added, and render makes it current", async () => {
    await withPlanProject(async (dir) => {
      const first = await fx(["plan", "check"], dir);
      expect(first.code, first.stderr).toBe(0);
      const original = await expectProseKept(dir);

      await writeFile(join(dir, STORIES, "S-3.md"), storyFile("S-3"));
      const second = await fx(["plan", "check"], dir);
      expect(second.code).toBe(1);
      expect(second.stdout + second.stderr).toContain("PLAN_TABLES_STALE");
      expect(await expectProseKept(dir)).toBe(original);

      const render = await fx(["plan", "render"], dir);
      expect(render.code, render.stderr).toBe(0);
      const rendered = await expectProseKept(dir);
      expect(rendered).not.toBe(original);

      const third = await fx(["plan", "check"], dir);
      expect(third.code, third.stderr).toBe(0);
      expect(await expectProseKept(dir)).toBe(rendered);
    });
  });

  it("REQ-044/S-2/AC-4 fx plan check --json passes on the repository's own plan and tables", async () => {
    const result = await fx(["plan", "check", "--json"], repoRoot);
    expect(result.code, result.stdout + result.stderr).toBe(0);
    const report = JSON.parse(result.stdout) as { ok: unknown; problems: unknown };
    expect(report.ok).toBe(true);
    expect(report.problems).toEqual([]);
  });

  it("REQ-044/S-2/AC-3 render writes a file the next check accepts when a summary holds line breaks and a closing marker", async () => {
    const plan = [
      "format: 1",
      "lots:",
      '  - id: "0.1"',
      "    wave: W0",
      "    requests: [REQ-010]",
      '    summary: "Toolchain\\n<!-- /plan-table -->\\nand CLI"',
      "",
    ].join("\n");
    await withFiles({ ".factory/plan.yaml": plan, [WAVES]: `${BEFORE}${AFTER}` }, async (dir) => {
      const render = await fx(["plan", "render"], dir);
      const rendered = await readFile(join(dir, WAVES), "utf8");
      const check = await fx(["plan", "check"], dir);
      expect(check.code, render.stderr + check.stdout + check.stderr).toBe(0);
      expect(render.code, render.stderr).toBe(0);
      expect(rendered.startsWith(BEFORE)).toBe(true);
      expect(rendered.endsWith(AFTER)).toBe(true);
    });
  });
});
