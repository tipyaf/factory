import { describe, expect, it } from "vitest";
import { spawnCommand } from "../../../src/loop/sandboxed.ts";

describe("UN-49 a command is over when its process exits", () => {
  it("UN-49 a command without a limit does not wait for a process it left behind, which still holds its output", async () => {
    // The command prints the pid of a process it leaves behind, which holds stdout and stderr far longer than the command lives.
    // node starts it, not a shell: a shell name written here is a source for the SAST rule shell-through-helper.
    const script = 'const c = require("node:child_process").spawn("sleep", ["20"], { stdio: "inherit" }); c.unref(); process.stdout.write(String(c.pid), () => process.exit(3));';
    const result = await spawnCommand(process.execPath, ["-e", script], process.cwd());
    const left = Number(result.output.trim());
    expect(result.code).toBe(3);
    // The result came while that process was still there: `kill` throws for a pid that is gone.
    expect(process.kill(left, 0)).toBe(true);
    process.kill(left, "SIGKILL");
  });
});
