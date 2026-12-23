import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { execute } from "../../../src/engine/process.ts";

const MINUTE_MS = 60_000;

/** A monotonic clock that jumps once by an hour, half a second after its first reading, as after a sleep of the machine. */
function jumpingClock(): () => number {
  const first = performance.now();
  return () => {
    const time = performance.now();
    return time - first < 500 ? time : time + 60 * MINUTE_MS;
  };
}

function node(script: string): { command: string; args: string[]; cwd: string; stdin: string; env: Record<string, string>; detached: boolean; reap: boolean } {
  return { command: process.execPath, args: ["-e", script], cwd: tmpdir(), stdin: "", env: { PATH: process.env["PATH"] ?? "" }, detached: false, reap: false };
}

const TWO_SECONDS = "setTimeout(() => console.log('done'), 2000)";

describe("REQ-061/S-1 the limits of a process", () => {
  it("REQ-061/S-1/AC-4 a clock that jumps by an hour does not end a process of two seconds", async () => {
    const end = await execute({ ...node(TWO_SECONDS), limits: { timeMs: MINUTE_MS, outputBytes: 1_048_576 }, now: jumpingClock() });
    expect(end).toMatchObject({ code: 0, stdout: "done\n", stderr: "", left: false, limit: null });

    // The same jump still counts five seconds.
    const stopped = await execute({ ...node(TWO_SECONDS), limits: { timeMs: 4000, outputBytes: 1_048_576 }, now: jumpingClock() });
    expect(stopped).toMatchObject({ stdout: "", left: false, limit: "RUN_TIME_LIMIT" });
  });
});
