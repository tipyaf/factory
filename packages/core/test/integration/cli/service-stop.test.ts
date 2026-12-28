import { spawn } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startOf } from "../../support/process-start.ts";
import { addRecord, cleanServices, endLeftovers, fxEvents, IDLE, isAlive, linesWith, namesOf, release, serviceHome, soon, startService } from "../../support/service-home.ts";

afterEach(cleanServices);

describe("REQ-074/S-7 the stop of core service", () => {
  it("REQ-074/S-7/AC-4 a SIGTERM ends the scheduler first, then the service with exit 0", async () => {
    const home = await serviceHome({ answers: [IDLE], hold: true });
    const service = startService(home);
    await soon(service, () => { expect(namesOf(home)).toEqual(["start"]); });
    service.child.kill("SIGTERM");

    expect(await service.ended, service.output()).toEqual([0, null]);
    // Read as soon as the service has ended: the scheduler had ended before it, and nothing was started since.
    expect(fxEvents(home).map(({ event, by }) => [event, by])).toEqual([["start", undefined], ["end", "SIGTERM"]]);
  });

  it("REQ-074/S-7/AC-4 a SIGKILL leaves the scheduler to its own end, and a new service prints one refusal and stays up", async () => {
    const home = await serviceHome({ answers: [IDLE], hold: true });
    const killed = startService(home);
    await soon(killed, () => { expect(namesOf(home)).toEqual(["start"]); });
    const first = fxEvents(home)[0]?.pid ?? 0;
    killed.child.kill("SIGKILL");
    expect(await killed.ended).toEqual([null, "SIGKILL"]);

    const service = startService(home);
    await soon(service, () => { expect(service.output()).toContain("SCHEDULE_LOCK"); });
    await pause(2_000);
    // A change starts the scheduler again: the same refusal comes back and is not printed again.
    addRecord(home.one, "added");
    await soon(service, () => { expect(namesOf(home)).toEqual(["start", "start", "end", "start", "end"]); });
    await pause(2_000);
    expect(linesWith(service.output(), "SCHEDULE_LOCK")).toHaveLength(1);
    expect(isAlive(first)).toBe(true);

    release(home);
    await soon(service, () => { expect(fxEvents(home).filter(({ event, pid }) => event === "end" && pid === first).map(({ by }) => by)).toEqual(["itself"]); });
    expect(isAlive(service.pid), service.output()).toBe(true);
  });

  it("REQ-074/S-7/AC-4 a scheduler that does not end is named after 30 seconds, with exit 1", async () => {
    const home = await serviceHome({ answers: [IDLE], hold: true, ignoreTerm: true });
    const service = startService(home);
    await soon(service, () => { expect(namesOf(home)).toEqual(["start"]); });
    const start = performance.now();
    service.child.kill("SIGTERM");

    expect(await service.ended, service.output()).toEqual([1, null]);
    const waited = performance.now() - start;
    expect(waited).toBeGreaterThan(29_000);
    expect(waited).toBeLessThan(45_000);
    await soon(service, () => { expect(linesWith(service.output(), "SERVICE_CHILD_RUNNING")).toHaveLength(1); });
    const pid = fxEvents(home)[0]?.pid ?? 0;
    expect(linesWith(service.output(), "SERVICE_CHILD_RUNNING")[0]).toMatch(new RegExp(`\\b${String(pid)}\\b`));
    expect(namesOf(home)).toEqual(["start"]);
  });
});

describe("REQ-074/S-7 the cleanup of a test", () => {
  it("REQ-074/S-7 the cleanup ends the scheduler it recorded, and leaves alone a pid that has another start by then", async () => {
    const sleeper = spawn("sleep", ["30"], { detached: true, stdio: "ignore" });
    const ended = new Promise((resolve) => sleeper.once("exit", (_code, signal) => { resolve(signal); }));
    const pid = sleeper.pid ?? 0;
    expect(pid).toBeGreaterThan(0);
    try {
      endLeftovers([{ event: "start", pid, start: "another start" }]);
      await pause(200);
      expect(isAlive(pid), "another process under the same pid").toBe(true);

      endLeftovers([{ event: "start", pid, start: startOf(pid) }]);
      expect(await ended, "the process that was recorded").toBe("SIGKILL");
    } finally {
      sleeper.kill("SIGKILL");
    }
  });

  it("REQ-074/S-7 the start of a process is the same where the sandbox of the request check refuses ps", () => {
    const start = startOf(process.pid);
    expect(start).toMatch(/^\w{3} \w{3} +\d+ [\d:]{8} \d{4}$/);
    if (process.platform !== "darwin") return;
    // A `ps` that is not found fails to start, as a refused one does.
    vi.stubEnv("PATH", "/nonexistent");
    try {
      expect(startOf(process.pid).replace(/ +/g, " ")).toBe(start.replace(/ +/g, " "));
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
