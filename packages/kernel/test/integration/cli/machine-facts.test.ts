import { availableParallelism, loadavg } from "node:os";
import { describe, expect, it } from "vitest";
import { memoryText, readMachineFacts } from "../../../src/loop/machine-facts.ts";
import { realPorts } from "../../../src/loop/schedule-ports.ts";
import type { MachineFacts } from "../../../src/story/schedule-plan.ts";
import { realHomeHidden } from "../../support/machine-turn.ts";
import { MAIN } from "../../support/story-repo.ts";

// The configuration of the integration tests sets the marker, with which nothing is measured.
Reflect.deleteProperty(process.env, "FX_MACHINE");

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
  it("REQ-086/S-2/AC-6 are the cores, the load and whether memory is short, also through the ports of a real run", async () => {
    const ports = realPorts({ execPath: process.execPath, script: MAIN });
    for (const read of [readMachineFacts, () => ports.machine?.()]) {
      const { facts, load } = await withLoad(read);
      expect(facts?.cores).toBe(availableParallelism());
      expect(facts?.load).toBe(load);
      expect(typeof facts?.memoryShort).toBe("boolean");
    }
  });

  it("REQ-086/S-2/AC-6 the system gives the text that tells whether memory is short", async () => {
    // The pressure level of macOS is 1 (normal), 2 (warning) or 4 (critical).
    const form = process.platform === "darwin" ? /^[124]\n$/ : /^MemTotal:\s+\d+ kB$[^]*^MemAvailable:\s+\d+ kB$/m;
    const text = await memoryText(process.platform);
    // The sandbox of a command, which hides the home folder, refuses this value of macOS; the schedulers run outside it.
    if (process.platform === "darwin" && (await realHomeHidden())) expect(text).toBeUndefined();
    else expect(text).toMatch(form);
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
