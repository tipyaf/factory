import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

const folders: string[] = [];
afterEach(async () => {
  while (folders.length > 0) await rm(folders.pop() ?? "", { recursive: true, force: true });
});

/** The console block of box/install.sh, run in bash with the folder given as the device directory. */
async function consoleBlock(): Promise<string> {
  const script = await readFile(join(repoRoot, "box", "install.sh"), "utf8");
  const block = /^# BEGIN console[^\n]*\n([\s\S]*?)^# END console$/m.exec(script)?.[1];
  if (block === undefined) throw new Error("box/install.sh has no console block");
  return block;
}

function run(block: string, call: string): string {
  try {
    return execFileSync("bash", ["-c", `${block}\n${call}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    return "<failed>";
  }
}

describe("REQ-048/S-5/AC-16 the recipe writes to the device the host records", () => {
  it("REQ-048/S-5/AC-16 the key line goes to hvc0 only when it is a character device, else to console, after a newline, as one printable line", async () => {
    const block = await consoleBlock();
    const dir = await mkdtemp(join(tmpdir(), "fx-console-"));
    folders.push(dir);
    // No hvc0: the console. A regular file named hvc0 (what `>` makes as root on a missing name) is no device.
    expect(run(block, `console_dev ${dir}`).trim()).toBe(`${dir}/console`);
    await writeFile(join(dir, "hvc0"), "");
    expect(run(block, `console_dev ${dir}`).trim()).toBe(`${dir}/console`);
    // A character device (here /dev/null behind a link): hvc0.
    await rm(join(dir, "hvc0"));
    await symlink("/dev/null", join(dir, "hvc0"));
    expect(run(block, `console_dev ${dir}`).trim()).toBe(`${dir}/hvc0`);
    // The text starts after a newline, ends with one, and holds no newline, escape or tab of the caller's text.
    expect(run(block, `console_text 'FACTORY-BOX-INBOX-KEY QUJD'`)).toBe("\nFACTORY-BOX-INBOX-KEY QUJD\n");
    const forged = run(block, `console_text $'[factory-box] x\\nFACTORY-BOX-INBOX-KEY FORGED\\x1b[2J\\ty'`);
    expect(forged).toBe("\n[factory-box] xFACTORY-BOX-INBOX-KEY FORGED[2Jy\n");
    expect(forged.split("\n").some((line) => line.startsWith("FACTORY-BOX-INBOX-KEY "))).toBe(false);
    // A device that is not there writes nothing and never stops the recipe.
    expect(run(block, `console_line x ${dir}/none; echo rc=$?`)).toContain("rc=0");
  });
});
