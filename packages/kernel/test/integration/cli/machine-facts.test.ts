import { availableParallelism } from "node:os";
import { describe, expect, it } from "vitest";
import { readMachineFacts } from "../../../src/loop/machine-facts.ts";
import { realPorts } from "../../../src/loop/schedule-ports.ts";
import { MAIN } from "../../support/story-repo.ts";

// The configuration of the integration tests sets the marker, with which nothing is measured.
Reflect.deleteProperty(process.env, "FX_MACHINE");

describe("REQ-086/S-2 the facts of the machine", () => {
  it("REQ-086/S-2/AC-6 are the cores, the load and whether memory is short, also through the ports of a real run", async () => {
    const ports = realPorts({ execPath: process.execPath, script: MAIN });
    for (const facts of [await readMachineFacts(), await ports.machine?.()]) {
      expect(facts?.cores).toBe(availableParallelism());
      expect(facts?.load).toBeGreaterThanOrEqual(0);
      expect(typeof facts?.memoryShort).toBe("boolean");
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
