import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { addRecord, cleanServices, IDLE, isAlive, linesWith, runsEnded, serviceHome, soon, startService } from "../../support/service-home.ts";

afterEach(cleanServices);

/** The command line of every process; undefined where the process table cannot be read, as in the macOS sandbox. */
function commandLines(): string[] | undefined {
  try {
    return execFileSync("/bin/ps", ["-axo", "args="], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n");
  } catch {
    return undefined;
  }
}

describe("REQ-074/S-7 the new code of core service", () => {
  it("REQ-074/S-7/AC-5 takes the new code with the same pid and one caffeinate, and stops for a new lockfile", async () => {
    const home = await serviceHome({ answers: [IDLE] });
    // A `caffeinate` found by its name records its call, then does its work.
    const [tools, calls] = [join(home.home, "tools"), join(home.home, "caffeinate-calls")];
    mkdirSync(tools);
    writeFileSync(join(tools, "caffeinate"), `#!/bin/sh\necho "$*" >> "${calls}"\nexec /usr/bin/caffeinate "$@"\n`, { mode: 0o755 });
    const service = startService(home, [home.one], { PATH: `${tools}:${process.env["PATH"] ?? ""}` });
    await runsEnded(home, service, 1);
    expect(service.output()).not.toContain("new-code");

    // The command entry of the core loads this file: the new code says which process it runs in.
    appendFileSync(join(home.installation, "packages", "kernel", "src", "check", "secrets.ts"), '\nprocess.stderr.write(`new-code ${String(process.pid)}.\\n`);\n');
    addRecord(home.one, "for the new code");
    await soon(service, () => { expect(linesWith(service.output(), `new-code ${String(service.pid)}.`)).toHaveLength(1); });
    // The new code starts the scheduler as a service that starts does.
    await runsEnded(home, service, 3);
    expect(isAlive(service.pid), service.output()).toBe(true);
    const watch = `caffeinate -i -w ${String(service.pid)}`;
    const watching = commandLines()?.filter((line) => line.endsWith(watch));
    if (watching !== undefined) expect(watching).toHaveLength(process.platform === "darwin" ? 1 : 0);
    const called = existsSync(calls) ? linesWith(readFileSync(calls, "utf8"), "-w") : [];
    expect(called.length).toBeLessThanOrEqual(1);

    appendFileSync(join(home.installation, "pnpm-lock.yaml"), "\n# changed\n");
    addRecord(home.one, "for the lockfile");
    expect(await service.ended, service.output()).toEqual([1, null]);
    await soon(service, () => { expect(service.output()).toContain("SERVICE_INSTALL_NEEDED"); });
    expect(linesWith(service.output(), `new-code ${String(service.pid)}.`)).toHaveLength(1);
  });
});
