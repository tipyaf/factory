import { appendFile, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import { copyStaged } from "../../../src/loop/spec-copy.ts";
import { ARCHITECT_POLICY } from "../../../src/story/spec-stage.ts";

const REQ = ".factory/requests/REQ-010";
const CANARY = "CANARY-9c1e";
const REGULAR = "is not a regular file of the request folder (link, hard link or other)";
const REQUEST_TEXT = "---\nformat: 1\nid: REQ-010\n---\n## Need\nNumbers.\n";

interface Policy {
  readonly label: string;
  readonly code: string;
  readonly accepts: (path: string) => boolean;
}

interface StagedFile {
  readonly path: string;
  readonly bytes: Buffer;
}

interface CopyProblem {
  readonly code: string;
  readonly message: string;
}

interface CopiedItem {
  readonly path: string;
}

interface Copied {
  readonly copied: readonly (string | CopiedItem)[];
  readonly problems: readonly CopyProblem[];
}

interface Checkout {
  /** The temporary folder holding the main checkout, the canary and the folder outside the repository. */
  readonly parent: string;
  readonly root: string;
  readonly folder: string;
  readonly canary: string;
  readonly outside: string;
}

const STAGED: readonly StagedFile[] = [
  { path: `${REQ}/architecture.md`, bytes: Buffer.from("# Architecture of REQ-010\n\nOne module.\n") },
  { path: `${REQ}/adr/P-1.md`, bytes: Buffer.from("# P-1 Keep one module\n") },
];

async function withCheckout(fn: (checkout: Checkout) => Promise<void>): Promise<void> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "fx-spec-copy-")));
  try {
    const root = join(parent, "repo");
    const folder = join(root, REQ);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "request.md"), REQUEST_TEXT);
    const canary = join(parent, "canary.txt");
    await writeFile(canary, `${CANARY}\n`);
    const outside = join(parent, "outside");
    await mkdir(outside);
    await fn({ parent, root, folder, canary, outside });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

async function copy(checkout: Checkout, policy?: Policy, started = fingerprintText(REQUEST_TEXT)): Promise<Copied> {
  const input = { root: checkout.root, request: "REQ-010", files: STAGED, started };
  const result: Copied = await (policy === undefined ? copyStaged(input) : copyStaged({ ...input, policy }));
  return result;
}

function copiedPaths(result: Copied): string[] {
  return result.copied.map((item: string | CopiedItem) => (typeof item === "string" ? item : item.path)).sort();
}

function problemLines(result: Copied): string[] {
  return result.problems.map((problem: CopyProblem) => `${problem.code} ${problem.message}`);
}

function expectProblem(result: Copied, code: string, text: string): void {
  const lines = problemLines(result);
  expect(lines.filter((line: string) => line.startsWith(`${code} `) && line.includes(text)), lines.join("\n")).not.toEqual([]);
}

/** Returns `copy` unchanged, and compiles only when its input requires `started`: a call with no `started` does not typecheck. */
function requiringStarted<T extends { readonly started: string }>(copy: (input: T) => unknown): (input: T) => unknown {
  return copy;
}

/** The main checkout's request folder holds the copied files as regular files, `adr` a real folder, and no temporary file. */
async function expectCopied(checkout: Checkout, result: Copied): Promise<void> {
  expect(problemLines(result)).toEqual([]);
  expect(copiedPaths(result)).toEqual(STAGED.map((file) => file.path).sort());
  for (const file of STAGED) {
    const path = join(checkout.root, file.path);
    expect((await lstat(path)).isFile(), file.path).toBe(true);
    expect(await readFile(path)).toEqual(file.bytes);
  }
  const adr = await lstat(join(checkout.folder, "adr"));
  expect(adr.isDirectory() && !adr.isSymbolicLink()).toBe(true);
  expect((await readdir(checkout.folder)).sort()).toEqual(["adr", "architecture.md", "request.md"]);
  expect(await readdir(join(checkout.folder, "adr"))).toEqual(["P-1.md"]);
}

describe("REQ-030/S-4 the copy of an agent's staged files", () => {
  it("REQ-030/S-4/AC-4 the staged files are copied by rename, the missing adr folder created, under either policy", async () => {
    expect(requiringStarted(copyStaged)).toBe(copyStaged);
    await withCheckout(async (checkout) => {
      expect(await readdir(checkout.folder)).toEqual(["request.md"]);
      await expectCopied(checkout, await copy(checkout, ARCHITECT_POLICY));
      expect(await readFile(join(checkout.folder, "request.md"), "utf8")).toBe(REQUEST_TEXT);
    });
    await withCheckout(async (checkout) => {
      await expectCopied(checkout, await copy(checkout));
    });
  });

  it("REQ-030/S-4/AC-4 a request.md changed in the main checkout while the agent ran copies nothing", async () => {
    await withCheckout(async (checkout) => {
      await appendFile(join(checkout.folder, "request.md"), "A line a human added.\n");
      const result = await copy(checkout, ARCHITECT_POLICY);
      expect(copiedPaths(result)).toEqual([]);
      expectProblem(result, "ARCH_WRITE_REQUEST_CHANGED", "request.md of REQ-010 changed in the main checkout while the architect ran; nothing was copied");
      expect(await readdir(checkout.folder)).toEqual(["request.md"]);
      expect(await readFile(join(checkout.folder, "request.md"), "utf8")).toBe(`${REQUEST_TEXT}A line a human added.\n`);
    });
  });

  it("REQ-030/S-4/AC-4 a destination folder or file that is a link is refused, followed by nothing, under the policy's code", async () => {
    for (const policy of [ARCHITECT_POLICY, undefined]) {
      await withCheckout(async (checkout) => {
        await symlink(checkout.outside, join(checkout.folder, "adr"), "dir");
        const result = await copy(checkout, policy);
        expect(copiedPaths(result)).toEqual([]);
        expectProblem(result, policy === undefined ? "SPEC_WRITE_COPY_UNSAFE" : "ARCH_WRITE_COPY_UNSAFE", `${REQ}/adr`);
        expect(problemLines(result).some((line: string) => line.includes(REGULAR)), problemLines(result).join("\n")).toBe(true);
        expect(await readdir(checkout.outside)).toEqual([]);
        expect((await readdir(checkout.folder)).sort()).toEqual(["adr", "request.md"]);
      });
    }
    await withCheckout(async (checkout) => {
      const destination = join(checkout.folder, "architecture.md");
      await symlink(checkout.canary, destination);
      const result = await copy(checkout, ARCHITECT_POLICY);
      expect(copiedPaths(result)).toEqual([]);
      expectProblem(result, "ARCH_WRITE_COPY_UNSAFE", `${REQ}/architecture.md ${REGULAR}`);
      expect(await readFile(checkout.canary, "utf8")).toBe(`${CANARY}\n`);
      expect(await readlink(destination)).toBe(checkout.canary);
      expect((await readdir(checkout.folder)).sort()).toEqual(["architecture.md", "request.md"]);
    });
    await withCheckout(async (checkout) => {
      await rm(checkout.folder, { recursive: true });
      await writeFile(join(checkout.outside, "request.md"), REQUEST_TEXT);
      await symlink(checkout.outside, checkout.folder, "dir");
      const result = await copy(checkout, ARCHITECT_POLICY);
      expect(copiedPaths(result)).toEqual([]);
      expectProblem(result, "ARCH_WRITE_COPY_UNSAFE", REGULAR);
      expect(await readdir(checkout.outside)).toEqual(["request.md"]);
    });
    await withCheckout(async (checkout) => {
      await writeFile(join(checkout.parent, "case-probe"), "");
      const caseInsensitive = await lstat(join(checkout.parent, "CASE-PROBE")).then(
        () => true,
        () => false,
      );
      const files: readonly StagedFile[] = [
        { path: `${REQ}/stories/S-1.md`, bytes: Buffer.from("x") },
        { path: `${REQ}/Stories/S-2.md`, bytes: Buffer.from("y") },
      ];
      const result: Copied = await copyStaged({ root: checkout.root, request: "REQ-010", files, started: fingerprintText(REQUEST_TEXT) });
      if (caseInsensitive) {
        expectProblem(result, "SPEC_WRITE_COPY_UNSAFE", REGULAR);
      }
      if (result.problems.length > 0) {
        expect(copiedPaths(result)).toEqual([]);
        expect(await readdir(checkout.folder)).toEqual(["request.md"]);
      }
    });
  });
});
