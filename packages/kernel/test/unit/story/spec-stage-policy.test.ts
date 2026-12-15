import { describe, expect, it } from "vitest";
import { ARCHITECT_POLICY, classifyEntries, SPEC_WRITER_POLICY } from "../../../src/story/spec-stage.ts";

const REQ = ".factory/requests/REQ-010";
const REGULAR = "is not a regular file of the request folder (link, hard link or other)";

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

interface Policy {
  readonly label: string;
  readonly code: string;
  readonly accepts: (path: string) => boolean;
}

let nextIno = 300;

function entry(path: string, kind: Kind, nlink = 1): Entry {
  nextIno += 1;
  return { path: `${REQ}/${path}`, kind, nlink, dev: 7, ino: nextIno, size: 40, mtimeMs: 1_700_000_000_000 };
}

const ARCHITECT_FILES = ["request.md", "architecture.md", "adr/P-1.md", "checklists/architecture.yaml"];
const SPEC_FILES = ["stories/S-1.md", "checklists/specs.yaml"];

function walked(): Entry[] {
  return [...ARCHITECT_FILES, ...SPEC_FILES].map((path) => entry(path, "file")).concat([entry("adr", "directory"), entry("checklists", "directory")]);
}

function classify(entries: readonly Entry[], policy?: Policy): Classified {
  const input = { request: "REQ-010", entries, tracked: [] };
  const result: Classified = policy === undefined ? classifyEntries(input) : classifyEntries({ ...input, policy });
  return result;
}

function acceptedFiles(result: Classified): string[] {
  return result.accepted.filter((item: Entry) => item.kind === "file").map((item: Entry) => item.path).sort();
}

function acceptedFolders(result: Classified): string[] {
  return result.accepted.filter((item: Entry) => item.kind === "directory").map((item: Entry) => item.path).sort();
}

function problemLines(result: Classified): string[] {
  return result.problems.map((problem: { readonly code: string; readonly message: string }) => `${problem.code} ${problem.message}`).sort();
}

function full(paths: readonly string[]): string[] {
  return paths.map((path) => `${REQ}/${path}`).sort();
}

describe("REQ-030/S-4 the staging takes the agent's file names as a policy", () => {
  it("REQ-030/S-4/AC-1 the architect's policy accepts its own files and refuses the spec writer's", () => {
    const architect: Policy = ARCHITECT_POLICY;
    expect(architect.label).toBe("architect");
    expect(architect.code).toBe("ARCH_WRITE");
    const result = classify(walked(), architect);
    expect(acceptedFiles(result)).toEqual(full(ARCHITECT_FILES));
    expect(acceptedFolders(result)).toEqual(full(["adr", "checklists"]));
    expect(problemLines(result)).toEqual(
      SPEC_FILES.map((path) => `ARCH_WRITE_SCOPE ${REQ}/${path} is not one of the architect's writable paths`).sort(),
    );
  });

  it("REQ-030/S-4/AC-1 with no policy the spec writer's list holds and the architect's files are refused", () => {
    const result = classify(walked());
    expect(acceptedFiles(result)).toEqual(full(["request.md", ...SPEC_FILES]));
    expect(acceptedFolders(result)).toEqual(full(["adr", "checklists"]));
    expect(problemLines(result)).toEqual(
      ["architecture.md", "adr/P-1.md", "checklists/architecture.yaml"].map((path) => `SPEC_WRITE_SCOPE ${REQ}/${path} is not one of the spec writer's writable paths`).sort(),
    );
    const writer: Policy = SPEC_WRITER_POLICY;
    expect(writer.label).toBe("spec writer");
    expect(writer.code).toBe("SPEC_WRITE");
    expect(classify(walked(), writer).problems.map((problem: { readonly code: string }) => problem.code)).toEqual(result.problems.map((problem) => problem.code));
  });

  it("REQ-030/S-4/AC-2 a link, a hard link and another kind are refused under the policy's code, never also out of scope", () => {
    const unsafe = (): Entry[] => [entry("architecture.md", "link"), entry("adr/P-1.md", "file", 2), entry("checklists/architecture.yaml", "other")];
    const paths = ["architecture.md", "adr/P-1.md", "checklists/architecture.yaml"];
    const architect = classify(unsafe(), ARCHITECT_POLICY);
    expect(architect.accepted).toEqual([]);
    expect(problemLines(architect)).toEqual(paths.map((path) => `ARCH_WRITE_COPY_UNSAFE ${REQ}/${path} ${REGULAR}`).sort());
    const writer = classify(unsafe());
    expect(writer.accepted).toEqual([]);
    expect(problemLines(writer)).toEqual(paths.map((path) => `SPEC_WRITE_COPY_UNSAFE ${REQ}/${path} ${REGULAR}`).sort());
  });
});
