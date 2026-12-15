import { describe, expect, it } from "vitest";
import { createRegistry, type Command, type CommandIo } from "../../../src/cli/registry.ts";
import { runCli } from "../../../src/cli/run.ts";
import type { Problem } from "../../../src/spec/read.ts";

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

function noProblems(): Problem[] {
  return [];
}

const PNPM_MISSING = "pnpm is not on the PATH. Fix: install pnpm or add its folder to the PATH";

interface ToolchainFixture {
  readonly registry: ReturnType<typeof createRegistry>;
  readonly ran: (readonly string[])[];
  readonly checked: (readonly string[])[];
  readonly checkToolchain: (args: readonly string[]) => Problem[];
}

function missingPnpm(): ToolchainFixture {
  const registry = createRegistry();
  const ran: (readonly string[])[] = [];
  const checked: (readonly string[])[] = [];
  registry.register({
    name: "story",
    summary: "Story command",
    run: (context) => {
      ran.push(context.args);
      return 0;
    },
  });
  const checkToolchain = (args: readonly string[]): Problem[] => {
    checked.push([...args]);
    return [{ code: "TOOLCHAIN_TOOL_MISSING", message: PNPM_MISSING, line: 1 }];
  };
  return { registry, ran, checked, checkToolchain };
}

describe("REQ-001/S-4 the fx command-line entry point", () => {
  it("REQ-001/S-4/AC-2 help lists registered commands", async () => {
    const registry = createRegistry();
    registry.register(demo(() => 0));
    const io = captureIo();
    const code = await runCli(["help"], { registry, io, version: "0.0.0", checkToolchain: noProblems });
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
    await runCli(["--json", "demo"], { registry, io: captureIo(), version: "0.0.0", checkToolchain: noProblems });
    await runCli(["demo"], { registry, io: captureIo(), version: "0.0.0", checkToolchain: noProblems });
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
    await runCli(["--json", "demo", "a", "b"], { registry, io: captureIo(), version: "0.0.0", checkToolchain: noProblems });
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
    const code = await runCli(["demo"], { registry, io, version: "0.0.0", checkToolchain: noProblems });
    expect(io.err.join("")).toContain("boom");
    expect(code).toBe(2);
  });

  it("REQ-001/S-4/AC-5 a command's own exit code is returned", async () => {
    const registry = createRegistry();
    registry.register(demo(() => Promise.resolve(1)));
    const code = await runCli(["demo"], { registry, io: captureIo(), version: "0.0.0", checkToolchain: noProblems });
    expect(code).toBe(1);
  });
});

describe("REQ-037/S-2 runCli checks the tools of the command", () => {
  it("REQ-037/S-2/AC-3 a missing tool stops the command with 2 and the report on stderr", async () => {
    const { registry, ran, checked, checkToolchain } = missingPnpm();
    const io = captureIo();
    const code = await runCli(["story", "red", "REQ-001/S-1"], { registry, io, version: "0.0.0", checkToolchain });
    expect(code).toBe(2);
    expect(ran).toEqual([]);
    expect(checked).toEqual([["story", "red", "REQ-001/S-1"]]);
    expect(io.err.join("")).toBe(`fx cannot run here: 1 problem(s)\n- ${PNPM_MISSING}\n`);
  });

  it("REQ-037/S-2/AC-3 with --json only the problems document goes to stdout", async () => {
    const { registry, ran, checked, checkToolchain } = missingPnpm();
    const io = captureIo();
    const code = await runCli(["--json", "story", "red", "REQ-001/S-1"], { registry, io, version: "0.0.0", checkToolchain });
    expect(code).toBe(2);
    expect(ran).toEqual([]);
    expect(checked).toEqual([["story", "red", "REQ-001/S-1"]]);
    expect(io.out.join("")).toBe(
      `{"problems":[{"code":"TOOLCHAIN_TOOL_MISSING","message":"${PNPM_MISSING}","line":1}]}\n`,
    );
  });

  it("REQ-037/S-2/AC-3 help, an empty line, --version and an unknown command skip the check", async () => {
    const { registry, checked, checkToolchain } = missingPnpm();
    const codes: number[] = [];
    for (const argv of [["story", "red", "REQ-001/S-1"], ["help"], [], ["--version"], ["nope"]]) {
      codes.push(await runCli(argv, { registry, io: captureIo(), version: "0.0.0", checkToolchain }));
    }
    expect(codes).toEqual([2, 0, 0, 0, 2]);
    expect(checked).toEqual([["story", "red", "REQ-001/S-1"]]);
  });
});
