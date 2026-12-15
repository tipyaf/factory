import { describe, expect, it } from "vitest";
import { classifyEntries, pathsOutsideWritable, sameFile } from "../../../src/story/spec-stage.ts";

const REQ = ".factory/requests/REQ-010";
const SCOPE = "SPEC_WRITE_SCOPE";
const UNSAFE = "SPEC_WRITE_COPY_UNSAFE";

type Kind = "file" | "directory" | "link" | "other";

interface Entry {
  readonly path: string;
  readonly kind: Kind;
  readonly nlink: number;
  readonly dev: number;
  readonly ino: number;
  readonly size: number;
  readonly mtimeMs: number;
}

interface Classified {
  readonly accepted: readonly Entry[];
  readonly problems: readonly { readonly code: string; readonly message: string }[];
}

let nextIno = 100;

function entry(path: string, kind: Kind, nlink = 1): Entry {
  nextIno += 1;
  return { path: `${REQ}/${path}`, kind, nlink, dev: 7, ino: nextIno, size: 40, mtimeMs: 1_700_000_000_000 };
}

const SPEC_FILES = ["request.md", "stories/S-1.md", "checklists/specs.yaml", "checklists/specs-S-1.yaml"];

function entries(checklists: Kind): Entry[] {
  return [
    ...SPEC_FILES.filter((path) => checklists === "directory" || !path.startsWith("checklists/")).map((path) => entry(path, "file")),
    entry("stories/.gitignore", "file"),
    entry("stories/S-9.md", "link"),
    entry("stories/S-2.md", "file", 2),
    ...(checklists === "directory" ? [entry("checklists/acceptance-S-1.yaml", "file")] : []),
    entry("notes.txt", "file"),
    entry("stories", "directory"),
    entry("checklists", checklists),
  ];
}

const TRACKED = ["request.md", "stories/S-1.md", "stories/S-2.md", "checklists/specs-S-1.yaml", "checklists/acceptance-S-1.yaml"].map((path) => `${REQ}/${path}`);

function problemLines(result: Classified): string[] {
  return result.problems.map((problem: { readonly code: string; readonly message: string }) => `${problem.code} ${problem.message}`).sort();
}

describe("REQ-028/S-7 the decisions of the staging", () => {
  it("REQ-028/S-7/AC-1 accepts the regular spec files and real folders, refuses the rest by name or by nature", () => {
    const result: Classified = classifyEntries({ request: "REQ-010", entries: entries("directory"), tracked: TRACKED });
    expect(result.accepted.map((item: Entry) => item.path).sort()).toEqual(
      [...SPEC_FILES, "stories", "checklists"].map((path) => `${REQ}/${path}`).sort(),
    );
    expect(problemLines(result)).toEqual(
      [
        `${SCOPE} ${REQ}/stories/.gitignore is not one of the spec writer's writable paths`,
        `${SCOPE} ${REQ}/notes.txt is not one of the spec writer's writable paths`,
        `${UNSAFE} ${REQ}/stories/S-9.md is not a regular file of the request folder (link, hard link or other)`,
        `${UNSAFE} ${REQ}/stories/S-2.md is not a regular file of the request folder (link, hard link or other)`,
      ].sort(),
    );
  });

  it("REQ-028/S-7/AC-1 a folder that is a link is refused", () => {
    const result: Classified = classifyEntries({ request: "REQ-010", entries: entries("link"), tracked: TRACKED });
    expect(result.accepted.map((item: Entry) => item.path)).not.toContain(`${REQ}/checklists`);
    expect(problemLines(result)).toContain(`${UNSAFE} ${REQ}/checklists is not a regular file of the request folder (link, hard link or other)`);
  });

  it("REQ-028/S-7/AC-1 the same file is the same inode, size and time with one link; scope is decided from names", () => {
    const seen = entry("stories/S-1.md", "file");
    expect(sameFile(seen, { ...seen })).toBe(true);
    expect(sameFile(seen, { ...seen, ino: seen.ino + 1 })).toBe(false);
    expect(sameFile(seen, { ...seen, size: seen.size + 1 })).toBe(false);
    expect(sameFile(seen, { ...seen, mtimeMs: seen.mtimeMs + 1 })).toBe(false);
    expect(sameFile(seen, { ...seen, nlink: 2 })).toBe(false);
    const writable = [`${REQ}/request.md`, `${REQ}/stories/*.md`, `${REQ}/checklists/specs-S-*.yaml`, `${REQ}/checklists/specs.yaml`];
    const paths = ["packages/kernel/src/x.ts", `${REQ}/stories/S-12.md`, ".factory/requests/REQ-011/request.md"];
    expect(pathsOutsideWritable(paths, writable)).toEqual([".factory/requests/REQ-011/request.md", "packages/kernel/src/x.ts"]);
  });
});
