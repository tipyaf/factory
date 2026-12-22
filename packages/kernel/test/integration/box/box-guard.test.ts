import { execFileSync } from "node:child_process";
import { closeSync, constants, openSync } from "node:fs";
import { chmod, lstat, mkdir, readFile, readdir, realpath, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { boxGuard, openRecord } from "../../../src/loop/box-guard.ts";
import { boxCodesIn, boxDirAt, cleanDirs, fakeBoxDeps, freshDir, runBox, type BoxDeps } from "../../support/box-host-ports.ts";

afterEach(cleanDirs);

type GuardDeps = Parameters<typeof boxGuard>[2];

const NOTE = "box guard record from FX_BOX_RISK_FILE";
const NOW = "2026-12-22T10:00:00.000Z";
const VALID = `${JSON.stringify({ format: 1, accepted_at: NOW })}\n`;
const CURRENT_UID = process.getuid?.() ?? 0;

async function realDir(prefix: string): Promise<string> {
  return realpath(await freshDir(prefix));
}

async function writeRecord(path: string, text: string, mode = 0o600): Promise<void> {
  await writeFile(path, text, { mode });
  await chmod(path, mode);
}

function defaultRecord(home: string): string {
  return join(home, ".config", "factory-box", "risk-accepted.json");
}

async function writeDefaultRecord(home: string): Promise<void> {
  await mkdir(join(home, ".config", "factory-box"), { recursive: true, mode: 0o700 });
  await writeRecord(defaultRecord(home), VALID);
}

interface Guarded {
  readonly codes: string[];
  readonly notes: number;
}

interface GuardCase {
  readonly env: Readonly<Record<string, string>>;
  readonly home: string;
  readonly tempRoot: string;
  readonly inBox?: GuardDeps["inBox"];
  readonly openRecord?: GuardDeps["openRecord"];
}

async function guard(change: GuardCase): Promise<Guarded> {
  const lines: string[] = [];
  const deps: GuardDeps = {
    uid: CURRENT_UID,
    inBox: () => Promise.resolve(false),
    openRecord,
    realpath: (path: string) => realpath(path),
    stderr: (line: string) => lines.push(line),
    ...change,
  };
  const problems = await boxGuard("story", ["run", "REQ-010/S-1"], deps);
  return { codes: problems.map((problem: { readonly code: string }) => problem.code), notes: lines.filter((line) => line.includes(NOTE)).length };
}

describe("boxGuard", () => {
  it("REQ-051/S-4/AC-2 a valid record named by FX_BOX_RISK_FILE under the temporary root lets story run through, with the note", async () => {
    const tempRoot = await realDir("fx-risk-root-");
    const home = await realDir("fx-risk-home-");
    const file = join(tempRoot, "risk-accepted.json");
    await writeRecord(file, VALID);
    expect(await guard({ env: { HOME: home, FX_BOX_RISK_FILE: file }, home, tempRoot })).toEqual({ codes: [], notes: 1 });
  });

  it("REQ-051/S-4/AC-2 a missing, linked, writable, unreadable, wrong-format, undated or foreign record under the root refuses, the default record unread", async () => {
    const tempRoot = await realDir("fx-risk-root-");
    const home = await realDir("fx-risk-home-");
    await writeDefaultRecord(home);
    const valid = join(tempRoot, "valid.json");
    await writeRecord(valid, VALID);
    const link = join(tempRoot, "link.json");
    await symlink(valid, link);
    const writable = join(tempRoot, "writable.json");
    await writeRecord(writable, VALID, 0o666);
    const groupWritable = join(tempRoot, "group-writable.json");
    await writeRecord(groupWritable, VALID, 0o620);
    const notJson = join(tempRoot, "not-json.json");
    await writeRecord(notJson, "accepted\n");
    const format2 = join(tempRoot, "format-2.json");
    await writeRecord(format2, `${JSON.stringify({ format: 2, accepted_at: NOW })}\n`);
    const undated = join(tempRoot, "undated.json");
    await writeRecord(undated, `${JSON.stringify({ format: 1 })}\n`);
    const foreign: Pick<GuardCase, "openRecord"> = {
      openRecord: async (path: string) => {
        const facts = await openRecord(path);
        return facts === undefined ? undefined : { ...facts, uid: CURRENT_UID + 1 };
      },
    };
    const cases: [string, string, Pick<GuardCase, "openRecord">][] = [
      ["missing", join(tempRoot, "missing.json"), {}],
      ["link", link, {}],
      ["mode 0666", writable, {}],
      ["mode 0620", groupWritable, {}],
      ["not JSON", notJson, {}],
      ["format 2", format2, {}],
      ["no accepted_at", undated, {}],
      ["other owner", valid, foreign],
    ];
    for (const [name, file, change] of cases) {
      const guarded = await guard({ env: { HOME: home, FX_BOX_RISK_FILE: file }, home, tempRoot, ...change });
      expect({ name, ...guarded }).toEqual({ name, codes: ["BOX_RISK_NOT_ACCEPTED"], notes: 1 });
    }
    // A FIFO with no writer must not hold the open. If it does, a writer comes after five seconds: a failure, not a hang.
    const fifo = join(tempRoot, "fifo.json");
    execFileSync("mkfifo", [fifo]);
    let waitedForWriter = false;
    const writer = setTimeout(() => {
      waitedForWriter = true;
      closeSync(openSync(fifo, constants.O_WRONLY | constants.O_NONBLOCK));
    }, 5_000);
    const piped = await guard({ env: { HOME: home, FX_BOX_RISK_FILE: fifo }, home, tempRoot });
    clearTimeout(writer);
    expect({ waitedForWriter, ...piped }).toEqual({ waitedForWriter: false, codes: ["BOX_RISK_NOT_ACCEPTED"], notes: 1 });
  });

  it("REQ-051/S-4/AC-2 a valid record named by the variable outside the root is ignored: refused, no note", async () => {
    const tempRoot = await realDir("fx-risk-root-");
    const home = await realDir("fx-risk-home-");
    const outside = await realDir("fx-risk-outside-");
    const file = join(outside, "risk-accepted.json");
    await writeRecord(file, VALID);
    expect(await guard({ env: { HOME: home, FX_BOX_RISK_FILE: file }, home, tempRoot })).toEqual({ codes: ["BOX_RISK_NOT_ACCEPTED"], notes: 0 });

    // A folder whose name only begins with the root's name, and a folder link under the root that leads outside.
    const root = join(tempRoot, "tmp");
    await mkdir(root);
    await mkdir(`${root}X`);
    const beside = join(`${root}X`, "risk-accepted.json");
    await writeRecord(beside, VALID);
    await symlink(outside, join(tempRoot, "folder-link"));
    const cases: [string, string, string][] = [
      ["name prefix", beside, root],
      ["folder link", join(tempRoot, "folder-link", "risk-accepted.json"), tempRoot],
    ];
    for (const [name, named, under] of cases) {
      const guarded = await guard({ env: { HOME: home, FX_BOX_RISK_FILE: named }, home, tempRoot: under });
      expect({ name, ...guarded }).toEqual({ name, codes: ["BOX_RISK_NOT_ACCEPTED"], notes: 0 });
    }
  });

  it("REQ-051/S-4/AC-2 inside a box story run goes through with no record", async () => {
    const tempRoot = await realDir("fx-risk-root-");
    const home = await realDir("fx-risk-home-");
    expect(await guard({ env: { HOME: home }, home, tempRoot, inBox: () => Promise.resolve(true) })).toEqual({ codes: [], notes: 0 });
  });
});

interface Asker {
  readonly prompts: string[];
  readonly change: Partial<BoxDeps>;
}

function asker(home: string, answer: string, change: Partial<BoxDeps> = {}): Asker {
  const prompts: string[] = [];
  return {
    prompts,
    change: {
      env: { PATH: "/usr/bin:/bin", HOME: home },
      home,
      interactive: true,
      confirm: (prompt: string) => {
        prompts.push(prompt);
        return Promise.resolve(answer);
      },
      now: () => NOW,
      ...change,
    },
  };
}

async function acceptRisk(home: string, answer: string, args: readonly string[] = ["accept-risk"], change: Partial<BoxDeps> = {}, json = false) {
  const ask = asker(home, answer, change);
  const { deps, calls } = fakeBoxDeps(await boxDirAt(4), { change: ask.change });
  const ran = await runBox(deps, args, json);
  return { ran, calls, prompts: ask.prompts };
}

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

describe("fx box accept-risk", () => {
  it("REQ-051/S-4/AC-3 refuses an agent run, a computer without a terminal and a box, without asking", async () => {
    const home = await realDir("fx-risk-home-");
    const cases: [Partial<BoxDeps>, string][] = [
      [{ env: { PATH: "/usr/bin:/bin", HOME: home, FX_AGENT_RUN: "1" } }, "BOX_AGENT_RUN"],
      [{ interactive: false }, "BOX_RISK_NOT_INTERACTIVE"],
      [{ inBox: () => Promise.resolve(true) }, "BOX_INSIDE_BOX"],
    ];
    for (const [change, code] of cases) {
      const { ran, prompts } = await acceptRisk(home, "accept", ["accept-risk"], change);
      expect({ code, exit: ran.exit, codes: boxCodesIn(ran), prompts: prompts.length }).toEqual({ code, exit: 1, codes: [code], prompts: 0 });
    }
    expect(await exists(join(home, ".config"))).toBe(false);
  });

  it("REQ-051/S-4/AC-3 an argument or --json exits 2 with the usage, asks nothing and writes nothing", async () => {
    const home = await realDir("fx-risk-home-");
    const cases: [readonly string[], boolean][] = [
      [["accept-risk", "now"], false],
      [["accept-risk"], true],
      [["accept-risk", "--json"], false],
    ];
    for (const [args, json] of cases) {
      const { ran, prompts } = await acceptRisk(home, "accept", args, {}, json);
      expect({ args, json, exit: ran.exit, prompts: prompts.length }).toEqual({ args, json, exit: 2, prompts: 0 });
      expect(`${ran.stdout}${ran.stderr}`).toContain("usage: fx box accept-risk");
    }
    expect(await exists(join(home, ".config"))).toBe(false);
  });

  it("REQ-051/S-4/AC-3 another answer writes nothing, and a record that is a link is refused with its target unchanged", async () => {
    const home = await realDir("fx-risk-home-");
    const no = await acceptRisk(home, "yes");
    expect(no.ran.exit).toBe(1);
    expect(boxCodesIn(no.ran)).toEqual(["BOX_RISK_NOT_CONFIRMED"]);
    expect(no.prompts).toHaveLength(1);
    expect(await exists(defaultRecord(home))).toBe(false);

    const linked = await realDir("fx-risk-home-");
    const target = join(await realDir("fx-risk-target-"), "target.txt");
    await writeFile(target, "the target\n");
    await mkdir(join(linked, ".config", "factory-box"), { recursive: true, mode: 0o700 });
    await symlink(target, defaultRecord(linked));
    const unsafe = await acceptRisk(linked, "accept");
    expect(unsafe.ran.exit).toBe(1);
    expect(boxCodesIn(unsafe.ran)).toEqual(["BOX_RISK_UNSAFE"]);
    expect(await readFile(target, "utf8")).toBe("the target\n");
    expect((await lstat(defaultRecord(linked))).isSymbolicLink()).toBe(true);
  });

  it("REQ-051/S-4/AC-3 accept writes a 0600 record in a 0700 folder, twice, which the guard accepts", async () => {
    const home = await realDir("fx-risk-home-");
    const tempRoot = await realDir("fx-risk-root-");
    const record = defaultRecord(home);
    for (let round = 0; round < 2; round += 1) {
      const { ran } = await acceptRisk(home, "accept");
      expect({ round, exit: ran.exit }).toEqual({ round, exit: 0 });
      expect(`${ran.stdout}${ran.stderr}`).toContain(`risk accepted on this computer: ${record} at ${NOW}`);
      expect((await stat(record)).mode & 0o777).toBe(0o600);
      expect((await stat(join(home, ".config", "factory-box"))).mode & 0o777).toBe(0o700);
      expect(await readdir(join(home, ".config", "factory-box"))).toEqual(["risk-accepted.json"]);
      const parsed = JSON.parse(await readFile(record, "utf8")) as { readonly format?: unknown; readonly accepted_at?: unknown };
      expect(parsed.format).toBe(1);
      expect(parsed.accepted_at).toBe(NOW);
      expect(await guard({ env: { HOME: home }, home, tempRoot })).toEqual({ codes: [], notes: 0 });
    }
  });
});
