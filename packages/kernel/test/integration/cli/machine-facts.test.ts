import { availableParallelism, loadavg } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { memoryText, readMachineFacts } from "../../../src/loop/machine-facts.ts";
import { realPorts } from "../../../src/loop/schedule-ports.ts";
import { memoryShort, type MachineFacts } from "../../../src/story/schedule-plan.ts";
import { realHomeHidden } from "../../support/machine-turn.ts";
import { MAIN } from "../../support/story-repo.ts";

// The configuration of the integration tests sets the marker, with which nothing is measured.
Reflect.deleteProperty(process.env, "FX_MACHINE");

const mac = process.platform === "darwin";

/** What the system says of memory instead of its own text, when a test sets it. */
const system = vi.hoisted((): { memory: string | undefined } => ({ memory: undefined }));

// macOS gives this text by a command, Linux by a file.
vi.mock("node:child_process", async (original) => {
  const real = await original<typeof import("node:child_process")>();
  const execFile = new Proxy(real.execFile, {
    apply(target, self, args: unknown[]) {
      if (system.memory === undefined || args[0] !== "/usr/sbin/sysctl") return Reflect.apply(target, self, args) as unknown;
      (args.at(-1) as (error: null, stdout: string) => void)(null, system.memory);
      return undefined;
    },
  });
  return { ...real, execFile };
});
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const readFile = (...args: Parameters<typeof real.readFile>) => (system.memory === undefined || args[0] !== "/proc/meminfo" ? real.readFile(...args) : Promise.resolve(system.memory));
  return { ...real, readFile };
});

/** The facts that `read` gives with the load of the last minute, which the system changes every few seconds: read again when it changed meanwhile. */
async function withLoad(read: () => Promise<MachineFacts | undefined> | undefined): Promise<{ readonly facts: MachineFacts | undefined; readonly load: number | undefined }> {
  for (;;) {
    const [before] = loadavg();
    const facts = await read();
    const [load] = loadavg();
    if (before === load) return { facts, load };
  }
}

describe("REQ-086/S-2 the facts of the machine", () => {
  it("REQ-086/S-2/AC-6 are the cores, the load and whether memory is short by the text of the system, also through the ports of a real run", async () => {
    const ports = realPorts({ execPath: process.execPath, script: MAIN });
    for (const read of [readMachineFacts, () => ports.machine?.()]) {
      const { facts, load } = await withLoad(read);
      expect(facts?.cores).toBe(availableParallelism());
      expect(facts?.load).toBe(load);
      expect(facts?.memoryShort).toBe(memoryShort(process.platform, await memoryText(process.platform)));
    }
    // The pressure level of macOS is 1 (normal), 2 (warning) or 4 (critical).
    const form = mac ? /^[124]\n$/ : /^MemTotal:\s+\d+ kB$[^]*^MemAvailable:\s+\d+ kB$/m;
    const text = await memoryText(process.platform);
    // The sandbox of a command, which hides the home folder, refuses this value of macOS; the schedulers run outside it.
    if (mac && (await realHomeHidden())) expect(text).toBeUndefined();
    else expect(text).toMatch(form);

    // The answer about memory is the one of the text that the system gives.
    try {
      for (const [short, said] of [[true, mac ? "4\n" : "MemTotal: 100 kB\nMemAvailable: 9 kB\n"], [false, mac ? "1\n" : "MemTotal: 100 kB\nMemAvailable: 90 kB\n"]] as const) {
        system.memory = said;
        expect((await readMachineFacts())?.memoryShort, said).toBe(short);
      }
    } finally {
      system.memory = undefined;
    }
  });

  it("REQ-086/S-2/AC-6 are not read with FX_MACHINE=skip", async () => {
    process.env["FX_MACHINE"] = "skip";
    try {
      expect(await readMachineFacts()).toBeUndefined();
    } finally {
      Reflect.deleteProperty(process.env, "FX_MACHINE");
    }
  });
});
