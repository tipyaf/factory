import { describe, expect, it } from "vitest";
import { spawnCommand } from "../../../src/loop/sandboxed.ts";

describe("UN-49 a command is over when its process exits", () => {
  it("UN-49 a command without a limit does not wait for a process it left behind, which still holds its output", async () => {
    // The process left behind writes its pid, then holds stdout and stderr far longer than the command lives.
    const result = await spawnCommand("sh", ["-c", "sleep 20 & echo $!; exit 3"], process.cwd());
    const left = Number(result.output.trim());
    expect(result.code).toBe(3);
    // The result came while that process was still there: `kill` throws for a pid that is gone.
    expect(process.kill(left, 0)).toBe(true);
    process.kill(left, "SIGKILL");
  });
});
