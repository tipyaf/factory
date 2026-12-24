import { execFileSync, spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { removeCommandTempDir, runSandboxed } from "../../../src/loop/sandboxed.ts";
import { exists } from "../../../src/loop/util.ts";

async function withTempFolder(fn: (folder: string) => Promise<void>): Promise<void> {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "fx-temp-dir-")));
  try {
    await fn(folder);
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

/** Writes new files in `folder` without a pause for half a second, as a process that a command left behind does. */
const WRITER = `
const { mkdirSync, writeFileSync } = require("node:fs");
const end = Date.now() + 500;
for (let n = 0; Date.now() < end; n += 1) {
  try { writeFileSync(process.argv[1] + "/late-" + n, "x"); } catch { process.exit(0); }
  if (n === 0) console.log("writing");
}
`;

describe("REQ-064/S-1 the temporary folder of a command", () => {
  it("REQ-064/S-1/AC-4 is removed although a process left behind still writes in it", async () => {
    await withTempFolder(async (parent) => {
      const folder = join(parent, "command");
      await mkdir(folder);
      await writeFile(join(folder, "report.json"), "{}");
      const writer = spawn(process.execPath, ["-e", WRITER, folder], { stdio: ["ignore", "pipe", "ignore"] });
      const ended = new Promise((resolve) => writer.once("close", resolve));
      await new Promise((resolve) => writer.stdout.once("data", resolve));
      await removeCommandTempDir(folder);
      expect(await exists(folder)).toBe(false);
      await ended;
      expect(await exists(folder)).toBe(false);
    });
  });

  it("REQ-064/S-1/AC-4 does not hold the command for long when it cannot be removed", async () => {
    await withTempFolder(async (parent) => {
      const folder = join(parent, "command");
      const files = ["a", "b", "c"].map((name) => join(folder, name));
      await mkdir(folder);
      for (const file of files) await writeFile(file, "");
      const refused = async (path: string): Promise<number> => {
        const start = Date.now();
        await removeCommandTempDir(path);
        return Date.now() - start;
      };
      execFileSync("/usr/bin/chflags", ["uchg", ...files]);
      try {
        // Under the two seconds of the retries: a refused right is not tried again.
        expect(await refused(folder)).toBeLessThan(2_000);
        expect(await exists(folder)).toBe(true);
      } finally {
        execFileSync("/usr/bin/chflags", ["nouchg", ...files]);
      }
      // A path below a file: an error that no wait changes, and that is no refusal of a right.
      expect(await refused(join(folder, "a", "below"))).toBeLessThan(10_000);
    });
  });

  it("REQ-064/S-1/AC-4 never hides the result of the command when it cannot be removed", async () => {
    await withTempFolder(async (root) => {
      const script = 'mkdir "$TMPDIR/locked" && touch "$TMPDIR/locked/file" && chmod 000 "$TMPDIR/locked" && echo "folder=$TMPDIR" && exit 3';
      const result = await runSandboxed("sh -c", [script], root, { root });
      const folder = /^folder=(.+)$/m.exec(result.output)?.[1] ?? "";
      expect(folder, result.output).not.toBe("");
      await chmod(join(folder, "locked"), 0o700);
      await rm(join(folder, "locked"), { recursive: true });
      expect(result.code).toBe(3);
      // Inside a sandbox already, the command made no folder of its own: $TMPDIR is this run's, and removing it takes every later test file with it.
      const ownFolder = (await realpath(folder).catch(() => folder)) !== (await realpath(tmpdir()));
      if (ownFolder && folder.includes("fx-cmd-")) await rm(folder, { recursive: true, force: true });
    });
  });
});
