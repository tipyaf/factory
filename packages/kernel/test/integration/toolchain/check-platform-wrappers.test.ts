import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

const NEW_TEST = "packages/x/test/integration/new.test.ts";
const NEW_MODULE = "packages/x/test/support/new-repo.ts";
// Built by a join so that this file holds no macOS marker itself.
const STORY_REPO_CALL = ["withStoryRepo", "("].join("");
const dirs: string[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

function guard(cwd: string): { readonly status: number | null; readonly output: string } {
  const result = spawnSync(process.execPath, ["scripts/check-platform-tests.ts"], { cwd, encoding: "utf8" });
  return { status: result.status, output: result.stdout + result.stderr };
}

async function put(root: string, file: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), text);
}

/** A copy of `scripts/` with a macOS list holding `listed`, one test file calling `withNewRepo(` and its support module. */
async function copyWithWrapper(listed: readonly string[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fx-platform-wrappers-"));
  dirs.push(dir);
  await cp(join(repoRoot, "scripts"), join(dir, "scripts"), { recursive: true });
  await writeFile(
    join(dir, "scripts", "macos-integration-tests.txt"),
    ["# Integration test files that need macOS.", ...listed, ""].join("\n"),
  );
  await put(dir, NEW_TEST, "it('runs', async () => {\n  await withNewRepo(async () => {});\n});\n");
  await put(dir, NEW_MODULE, `export async function withNewRepo(fn) {\n  await ${STORY_REPO_CALL}fn);\n}\n`);
  return dir;
}

describe("check-platform-tests wrappers", () => {
  it("REQ-049/S-6/AC-3 fails for a support wrapper caller left out of the list, passes once listed and on the repository", async () => {
    const result = guard(await copyWithWrapper([]));
    expect(result.status).toBe(1);
    expect(result.output).toContain(`needs macOS (withNewRepo( from ${NEW_MODULE})`);
    expect(result.output).toContain(NEW_TEST);

    expect(guard(await copyWithWrapper([NEW_TEST]))).toEqual({ status: 0, output: "" });
    expect(guard(repoRoot)).toEqual({ status: 0, output: "" });
  });
});
