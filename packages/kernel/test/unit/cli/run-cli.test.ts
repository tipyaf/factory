import { describe, expect, it } from "vitest";
import { createRegistry, type Command, type CommandIo } from "../../../src/cli/registry.ts";
import { runCli } from "../../../src/cli/run.ts";

interface CapturedIo extends CommandIo {
  readonly out: string[];
  readonly err: string[];
}

function captureIo(): CapturedIo {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, stdout: (text) => out.push(text), stderr: (text) => err.push(text) };
}

function demo(run: Command["run"]): Command {
  return { name: "demo", summary: "Demo command", run };
}

describe("REQ-001/S-4 the fx command-line entry point", () => {
  it("REQ-001/S-4/AC-2 help lists registered commands", async () => {
    const registry = createRegistry();
    registry.register(demo(() => 0));
    const io = captureIo();
    const code = await runCli(["help"], { registry, io, version: "0.0.0" });
    const lines = io.out.join("").split("\n");
    expect(lines.some((line) => line.includes("demo") && line.includes("Demo command"))).toBe(true);
    expect(code).toBe(0);
  });

  it("REQ-001/S-4/AC-4 the JSON flag reaches the command", async () => {
    const registry = createRegistry();
    const received: boolean[] = [];
    registry.register(
      demo((context) => {
        received.push(context.json);
        return 0;
      }),
    );
    await runCli(["--json", "demo"], { registry, io: captureIo(), version: "0.0.0" });
    await runCli(["demo"], { registry, io: captureIo(), version: "0.0.0" });
    expect(received).toEqual([true, false]);
  });

  it("REQ-001/S-4/AC-4 the command receives its own arguments", async () => {
    const registry = createRegistry();
    const received: (readonly string[])[] = [];
    registry.register(
      demo((context) => {
        received.push(context.args);
        return 0;
      }),
    );
    await runCli(["--json", "demo", "a", "b"], { registry, io: captureIo(), version: "0.0.0" });
    expect(received).toEqual([["a", "b"]]);
  });

  it("REQ-001/S-4/AC-5 an uncaught error exits with 2", async () => {
    const registry = createRegistry();
    registry.register(
      demo(() => {
        throw new Error("boom");
      }),
    );
    const io = captureIo();
    const code = await runCli(["demo"], { registry, io, version: "0.0.0" });
    expect(io.err.join("")).toContain("boom");
    expect(code).toBe(2);
  });

  it("REQ-001/S-4/AC-5 a command's own exit code is returned", async () => {
    const registry = createRegistry();
    registry.register(demo(() => Promise.resolve(1)));
    const code = await runCli(["demo"], { registry, io: captureIo(), version: "0.0.0" });
    expect(code).toBe(1);
  });
});
