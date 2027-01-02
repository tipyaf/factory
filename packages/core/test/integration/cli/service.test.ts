import { waitingMessage } from "@factory/kernel/src/story/machine-turn.ts";
import { turnWaitLine } from "@factory/kernel/src/story/schedule-lines.ts";
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { dataFolder, MARKER, treeOf, writeList } from "../../support/import-home.ts";
import { addRecord, type Answer, cleanServices, fxEvents, IDLE, isAlive, linesWith, namesOf, planOf, release, resultOf, runsEnded, serviceHome, soon, startService } from "../../support/service-home.ts";

const WAITS = "waits for a person: ";

afterEach(cleanServices);

function entry(request: string, stage: string | null, code: string, detail?: string) {
  return { request, stage, decision: "wait", reasons: [detail === undefined ? { code } : { code, detail }], groups: [] };
}

/** An answer of `fx` that ends well, whatever a person must do. */
function answer(entries: readonly unknown[], started: readonly unknown[] = []): Answer {
  return { exit: 0, document: resultOf({ plan: planOf(entries), started }) };
}

/** What follows `waits for a person: ` in each line. */
function waitsIn(text: string): string[] {
  return linesWith(text, WAITS).map((line) => line.slice(line.indexOf(WAITS) + WAITS.length).trim());
}

describe("REQ-074/S-7 core service", () => {
  it("REQ-074/S-7/AC-2 runs the scheduler at the start and after a change, never two at once, and stays up", async () => {
    const home = await serviceHome({ answers: [IDLE] });
    const service = startService(home, [home.one], { FX_ACTOR: "somebody", FACTORY_SCHEDULED_BY: "a-made-up-token" });
    await runsEnded(home, service, 1);
    addRecord(home.one, "added");
    const checkout = treeOf(home.one);
    await runsEnded(home, service, 2);
    await pause(5_000);

    // Each start follows the end of the run before it.
    expect(namesOf(home)).toEqual(["start", "end", "start", "end"]);
    const starts = fxEvents(home).filter(({ event }) => event === "start").map(({ args, cwd, actor, scheduledBy }) => ({ args, cwd, actor, scheduledBy }));
    const expected = { args: ["schedule", "run", "--open-pr", "--json"], cwd: home.one, actor: "orchestrator", scheduledBy: null };
    expect(starts).toEqual([expected, expected]);
    expect(isAlive(service.pid), service.output()).toBe(true);
    expect(treeOf(home.one)).toEqual(checkout);

    // The output of the scheduler is in private files.
    const folder = join(dataFolder(home.home), "service");
    const files = readdirSync(folder).map((name) => join(folder, name));
    expect([folder, ...files].filter((path) => (lstatSync(path).mode & 0o077) !== 0)).toEqual([]);
    expect(files.some((path) => readFileSync(path, "utf8").includes('"outcome":"idle"'))).toBe(true);
  });

  it("REQ-074/S-7/AC-6 refuses a checkout that is not listed, a missing argument and a refused list, and leaves nothing", async () => {
    const home = await serviceHome({ answers: [IDLE] });
    const list = join(dataFolder(home.home), "checkouts.yaml");
    const sound = readFileSync(list, "utf8");
    const cases = [
      { args: [join(home.home, "work")], text: sound, status: 1, code: /\b[A-Z][A-Z_]{3,}\b/ },
      { args: [], text: sound, status: 2, code: /\bUSAGE\b/ },
      { args: [home.one], text: "format: 2\n", status: 1, code: /\bLIST_INVALID\b/ },
    ];
    for (const { args, text, status, code } of cases) {
      writeFileSync(list, text);
      const before = treeOf(home.home);
      const service = startService(home, args);
      await soon(service, () => { expect(service.child.exitCode).toBe(status); });
      await soon(service, () => { expect(service.output()).toMatch(code); });
      expect(treeOf(home.home)).toEqual(before);
    }
    expect(fxEvents(home)).toEqual([]);
  });

  it("REQ-074/S-7/AC-6 refuses to start inside an agent run, and leaves nothing", async () => {
    const home = await serviceHome({ answers: [IDLE] });
    const before = treeOf(home.home);
    const service = startService(home, [home.one], { FX_AGENT_RUN: "1" });
    await soon(service, () => { expect(service.child.exitCode).toBe(1); });
    await soon(service, () => { expect(service.output()).toMatch(/\bSCHEDULE_AGENT_RUN\b/); });
    expect(treeOf(home.home)).toEqual(before);
    expect(fxEvents(home)).toEqual([]);
  });

  it("REQ-074/S-7/AC-7 names each request that waits for a person once, and says when there is nothing to do", async () => {
    const waiting = [
      entry("REQ-901", "build", "held"),
      entry("REQ-902", "specs", "blocked", "failed"),
      entry("REQ-903", "design", "human", `${MARKER} a question`),
      entry("REQ-904", "acceptance", "failed", "REQ-904"),
      // Every stage of a request that waits for its merge is done: the plan names none.
      entry("REQ-905", null, "merge"),
      entry("REQ-906", "build", "after", "REQ-908 (ignored)"),
      entry("REQ-907", "build", "after", "REQ-901"),
    ];
    const delivered = ["REQ-901", "REQ-902"].map((request) => ({ request, stage: null, decision: "delivered", reasons: [], groups: [] }));
    const stage = "specs";
    const started = [{ request: "REQ-902", stage, command: ["gate", stage, "REQ-902"] }];
    const home = await serviceHome({ answers: [answer(waiting), answer(waiting), answer(waiting, started), answer(delivered)] });
    const service = startService(home);
    const printed: string[] = [];
    for (const run of [1, 2, 3, 4]) {
      const before = printed.join("").length;
      if (run > 1) addRecord(home.one, `run ${String(run)}`);
      await runsEnded(home, service, run);
      printed.push(service.output().slice(before));
    }

    const [first = "", second = "", third = "", fourth = ""] = printed;
    const lines = waitsIn(first).sort();
    expect(lines.filter((line) => !line.startsWith("REQ-905"))).toEqual(["REQ-901 build held", "REQ-902 specs blocked", "REQ-903 design human", "REQ-904 acceptance failed", "REQ-906 build after"]);
    expect(lines).toHaveLength(6);
    expect(lines.find((line) => line.startsWith("REQ-905"))).toMatch(/^REQ-905 (\S+ )?merge$/);
    expect([second, third, fourth].map(waitsIn)).toEqual([[], ["REQ-902 specs blocked"], []]);
    expect(printed.map((text) => linesWith(text, "nothing to do").length)).toEqual([0, 0, 0, 1]);
    // The detail of a reason is free text: it is never printed.
    expect(service.output()).not.toContain(MARKER);
  });

  it("REQ-074/S-7/AC-7 never prints a request, a stage or a code that has not its form", async () => {
    const forged = `\n${WAITS}REQ-902 build held`;
    const entries = [entry(`REQ-901${forged}`, "build", "held"), entry("REQ-901", `build${forged}`, "held"), entry("REQ-901", "build", `held${forged}`), entry("\u001b[2JREQ-901", "build", "blocked")];
    const home = await serviceHome({ answers: entries.map((bad) => answer([bad])) });
    const service = startService(home);
    for (const run of entries.keys()) {
      if (run > 0) addRecord(home.one, `run ${String(run)}`);
      await runsEnded(home, service, run + 1);
    }
    expect(service.output()).not.toContain("REQ-902");
    expect(service.output()).not.toContain("\u001b");
    expect(isAlive(service.pid), service.output()).toBe(true);
  });

  it("REQ-086/S-1/AC-1 prints while the scheduler runs who holds the turn that a stage waits for, and no other line of it", async () => {
    // The lines are those of the kernel, for a known and an unknown holder.
    const lineOf = (message: string): string => turnWaitLine({ request: "REQ-901", stage: "acceptance" }, `${message}\n`) ?? "no line";
    const first = lineOf(waitingMessage({ pid: 12, command: "fx request check REQ-010", checkout: "/tmp/é", time: "2027-01-01T10:00:00.000Z" }));
    const second = lineOf(waitingMessage(undefined));
    const bad = ["", "started REQ-901 acceptance: free text", `x ${first}`, `${first} x`, first.replace("REQ-901", "REQ-x"), first.replace("/tmp/é", "/tmp/\u001b[2J"), first.replace("/tmp/é", "/tmp/\u202ea"), lineOf("waiting for the machine turn: free text")];
    // The second line comes in two parts.
    const errors = [`${[...bad, first, ...bad].join("\n")}\n${second.slice(0, 30)}`, `${second.slice(30)}\n`];
    const home = await serviceHome({ answers: [IDLE], hold: true, errors });
    const service = startService(home);
    const told = () => { expect(linesWith(service.output(), "machine turn").map((line) => line.slice(line.indexOf(" ") + 1))).toEqual([first, second]); };
    // Printed as the lines come, four times a second: a service that prints them later, or never, fails here.
    await soon(service, told, 100, 30_000);
    expect(namesOf(home)).toEqual(["start"]);
    release(home);
    await runsEnded(home, service, 1);
    expect(linesWith(service.output(), "machine turn")).toHaveLength(2);
    expect(service.output()).not.toContain("free text");
  });

  it("REQ-074/S-7/AC-6 refuses a data folder inside the checkout, and writes nothing there", async () => {
    const home = await serviceHome({ answers: [IDLE] });
    const data = join(home.one, "data");
    mkdirSync(data, { mode: 0o700 });
    writeList(data, [home.one]);
    const before = treeOf(home.home);
    const service = startService(home, [home.one, "--data", data]);
    await soon(service, () => { expect(service.child.exitCode).toBe(1); });
    // The code `core import` gives for the same folder.
    await soon(service, () => { expect(service.output()).toMatch(/\bDATA_PATH_IN_GIT\b/); });
    expect(treeOf(home.home)).toEqual(before);
    expect(fxEvents(home)).toEqual([]);
  });

  it("REQ-074/S-7/AC-7 names the request of its own run when a second service on the same data folder is refused meanwhile", async () => {
    const home = await serviceHome({ answers: [answer([entry("REQ-901", "build", "held")])], hold: true });
    const first = startService(home);
    await soon(first, () => { expect(namesOf(home)).toEqual(["start"]); });
    const second = startService(home);
    // The second service either ends at once or has its run refused for the lease.
    await soon(second, () => { expect(second.child.exitCode !== null || namesOf(home).includes("end")).toBe(true); });
    await pause(1_000);
    release(home);
    const firstRun = fxEvents(home)[0]?.pid;
    await soon(first, () => { expect(fxEvents(home).filter(({ event, pid }) => event === "end" && pid === firstRun)).toHaveLength(1); });
    await pause(2_000);

    expect(waitsIn(first.output()), first.output()).toEqual(["REQ-901 build held"]);
    expect(first.output()).not.toContain("SCHEDULE_LOCK");
  });
});
