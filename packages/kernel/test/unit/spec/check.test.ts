import { describe, expect, it } from "vitest";
import { checkProjectSpecs } from "../../../src/spec/check.ts";
import type { SpecFs } from "../../../src/spec/fs.ts";
import { findFactoryRoot } from "../../../src/spec/project.ts";

/** An in-memory file system: keys are absolute POSIX paths of files; folders are implied. */
function memoryFs(files: Readonly<Record<string, string>>): SpecFs {
  const paths = Object.keys(files);
  const isFolder = (path: string): boolean => paths.some((file) => file.startsWith(path + "/"));
  return {
    readText: (path) => Promise.resolve(files[path]),
    list: (dir) => {
      const names = new Set<string>();
      for (const file of paths) {
        if (file.startsWith(dir + "/")) names.add(file.slice(dir.length + 1).split("/")[0] ?? "");
      }
      return Promise.resolve([...names].reverse());
    },
    isDirectory: (path) => Promise.resolve(isFolder(path)),
  };
}

const PROJECT = "format: 1\ncomponents:\n  kernel:\n    path: packages/kernel\n";
const RULE = "---\nformat: 1\nid: TST-001\nkind: mandatory\n---\nTests name their AC.\n";

function request(id: string, stories: readonly string[]): string {
  return [
    "---",
    "format: 1",
    `id: ${id}`,
    "type: feature",
    "title: Demo",
    "wave: W0",
    "components: [kernel]",
    "rules: [TST-001]",
    "---",
    "## Need",
    "Why.",
    "## Scope",
    "- What.",
    "## Stories",
    ...stories.map((story) => `- ${story} — Story ${story}`),
  ].join("\n");
}

function story(id: string, requestId: string, title = `Story ${id}`): string {
  return [
    "---",
    "format: 1",
    `id: ${id}`,
    `request: ${requestId}`,
    `title: ${title}`,
    "component: kernel",
    "---",
    "## Behaviour",
    "Does it.",
    "## Acceptance criteria",
    "### AC-1 — Works",
    "Given a",
    "When b",
    "Then c",
    "Level: unit",
  ].join("\n");
}

const VALID: Readonly<Record<string, string>> = {
  "/w/.factory/project.yaml": PROJECT,
  "/w/.factory/rules/TST-001.md": RULE,
  "/w/.factory/rules/README.txt": "not a rule",
  "/w/.factory/requests/REQ-002/request.md": request("REQ-002", ["S-1", "S-2"]),
  "/w/.factory/requests/REQ-002/stories/S-1.md": story("S-1", "REQ-002"),
  "/w/.factory/requests/REQ-002/stories/S-2.md": story("S-2", "REQ-002"),
  "/w/.factory/requests/REQ-002/stories/notes.txt": "ignored",
};

function summary(problems: readonly { path?: string; line: number; code: string }[]): string[] {
  return problems.map((problem) => `${problem.path ?? "?"}:${String(problem.line)} ${problem.code}`);
}

describe("REQ-002/S-6 the fx spec check command, in memory", () => {
  it("REQ-002/S-6/AC-2 problems are sorted by path then line across rules and requests", async () => {
    const files = {
      ...VALID,
      "/w/.factory/rules/TST-001.md": RULE.replace("kind: mandatory", "kind: other"),
      "/w/.factory/requests/REQ-002/request.md": request("REQ-002", ["S-1", "S-2"]).replace("wave: W0", "wave: ''"),
      "/w/.factory/requests/REQ-002/stories/S-2.md": story("S-2", "REQ-009", "''").replace("id: S-2", "id: S-7"),
    };
    const report = await checkProjectSpecs("/w", undefined, memoryFs(files));
    expect(summary(report.problems)).toEqual([
      ".factory/requests/REQ-002/request.md:6 VALUE_INVALID",
      ".factory/requests/REQ-002/stories/S-2.md:3 ID_MISMATCH",
      ".factory/requests/REQ-002/stories/S-2.md:4 REQUEST_MISMATCH",
      ".factory/requests/REQ-002/stories/S-2.md:5 VALUE_INVALID",
      ".factory/rules/TST-001.md:4 VALUE_INVALID",
    ]);
  });

  it("REQ-002/S-6/AC-4 no .factory folder above the start", async () => {
    expect(await findFactoryRoot("/w/a", memoryFs({ "/w/a/file.txt": "x", "/w/.factory": "a file, not a folder" }))).toBeUndefined();
  });

  it("REQ-002/S-6/AC-5 missing files are reported", async () => {
    const files = { "/w/.factory/requests/REQ-002/stories/S-1.md": story("S-1", "REQ-002") };
    const report = await checkProjectSpecs("/w", undefined, memoryFs(files));
    expect(report.problems).toEqual([
      { code: "FILE_MISSING", message: "file not found", line: 1, path: ".factory/project.yaml" },
      { code: "FILE_MISSING", message: "file not found", line: 1, path: ".factory/requests/REQ-002/request.md" },
    ]);
    expect(report.files).toBe(0);
  });

  it("REQ-002/S-6/AC-6 every file is read and counted", async () => {
    const report = await checkProjectSpecs("/w", undefined, memoryFs(VALID));
    expect(report.problems).toEqual([]);
    expect(report.files).toBe(5);
  });

  it("REQ-002/S-6/AC-6 only the given request folder is checked, with rules and project", async () => {
    const files = {
      ...VALID,
      "/w/.factory/requests/REQ-003/request.md": request("REQ-003", ["S-1"]).replace("type: feature", "type: chore"),
    };
    const report = await checkProjectSpecs("/w", "/w/.factory/requests/REQ-002", memoryFs(files));
    expect(report.problems).toEqual([]);
    expect(report.files).toBe(5);
    const all = await checkProjectSpecs("/w", undefined, memoryFs(files));
    expect(summary(all.problems)).toEqual([
      ".factory/requests/REQ-003/request.md:4 VALUE_INVALID",
      ".factory/requests/REQ-003/request.md:15 STORY_LIST_MISMATCH",
    ]);
    expect(all.files).toBe(6);
  });

  it("REQ-002/S-6/AC-7 the .factory folder is found from below", async () => {
    const fs = memoryFs({ "/w/.factory/project.yaml": PROJECT, "/w/a/b/file.txt": "x" });
    expect(await findFactoryRoot("/w/a/b", fs)).toBe("/w");
    expect(await findFactoryRoot("/w", fs)).toBe("/w");
  });
});
