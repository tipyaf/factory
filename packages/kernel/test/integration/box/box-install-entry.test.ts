import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const KERNEL = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const FILES = ["src/check/box-install.ts", "src/loop/box-install.ts", "src/cli/box-install-main.ts"];
const USAGE = "usage: node box-install-main.ts <work> <store>";

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs `fn` with AC-6's folder `C` (copies of the three files only) and always removes it afterwards. */
async function withCopies<T>(fn: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(await realpath(tmpdir()), "fx-box-install-entry-"));
  try {
    for (const file of FILES) {
      await mkdir(dirname(join(root, file)), { recursive: true });
      await copyFile(join(KERNEL, file), join(root, file));
    }
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** Runs the copied entry with `args`, cwd `root` and only the test's PATH. */
function runEntry(root: string, args: readonly string[]): Run {
  const result = spawnSync(process.execPath, [join(root, "src/cli/box-install-main.ts"), ...args], {
    cwd: root,
    env: { PATH: process.env["PATH"] ?? "" },
    encoding: "utf8",
    timeout: 60_000,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Every entry under `root`, files and folders, sorted. */
async function entries(root: string): Promise<string[]> {
  return (await readdir(root, { recursive: true })).map((entry) => entry.split("\\").join("/")).sort();
}

const ONLY_COPIES = ["src", "src/check", "src/check/box-install.ts", "src/cli", "src/cli/box-install-main.ts", "src/loop", "src/loop/box-install.ts"];

describe("box-install-main", () => {
  it("REQ-048/S-4/AC-6 prints the usage and exits 2 with no argument or three, with Node's modules only", async () => {
    await withCopies(async (root) => {
      for (const args of [[], ["a", "b", "c"]]) {
        const run = runEntry(root, args);
        expect(run.status, args.join(" ")).toBe(2);
        expect(run.stdout).toBe("");
        expect(run.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
        expect(run.stderr).toContain(USAGE);
        expect(await entries(root)).toEqual(ONLY_COPIES);
      }
    });
  });

  it("REQ-048/S-4/AC-6 refuses relative paths before it makes anything", async () => {
    await withCopies(async (root) => {
      const run = runEntry(root, ["rel", "rel"]);
      expect(run.status).toBe(2);
      expect(run.stdout).toBe("");
      expect(run.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
      expect(run.stderr).toContain(process.platform === "linux" ? "BOX_INSTALL_INVALID" : "BOX_INSTALL_PLATFORM");
      expect(await entries(root)).toEqual(ONLY_COPIES);
    });
  });

  it("REQ-048/S-4/AC-6 holds no dynamic import in the three files", async () => {
    await withCopies(async (root) => {
      for (const file of FILES) {
        expect(await readFile(join(root, file), "utf8"), file).not.toContain("import(");
      }
    });
  });
});
