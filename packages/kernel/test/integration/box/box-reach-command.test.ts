import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { closeSync, constants, openSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { boxCodesIn, boxDirAt, cleanDirs, fakeBoxDeps, freshDir, runBox } from "../../support/box-host-ports.ts";

const USAGE = "usage: fx box reach list | add <ip:port> | remove <ip:port> [--json]";

afterEach(cleanDirs);

/** Fake box ports around a fresh temporary home; `env` is added to the environment. */
async function reachWorld(env: Readonly<Record<string, string>> = {}) {
  const home = await freshDir("fx-box-reach-home-");
  const cwd = await freshDir("fx-box-reach-cwd-");
  const boxDir = await boxDirAt(4);
  const folder = join(home, ".config", "factory-box");
  const file = join(folder, "reach.list");
  const { deps } = fakeBoxDeps(boxDir, { change: { home, cwd, env: { PATH: "/usr/bin:/bin", HOME: home, ...env } } });
  return { deps, home, cwd, folder, file };
}

async function reachFileAt(file: string, text: string): Promise<void> {
  await mkdir(join(file, ".."), { recursive: true, mode: 0o700 });
  await writeFile(file, text, { mode: 0o600 });
}

/** The one JSON document of `stdout`; throws when stdout is not exactly one document. */
function oneDocument(stdout: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(stdout);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`not a JSON object: ${stdout}`);
  return parsed as Record<string, unknown>;
}

describe("fx box reach add and remove", () => {
  it("REQ-051/S-3/AC-2 the first add creates the folder (0700) and the file (0600) with that one line", async () => {
    const world = await reachWorld();
    const ran = await runBox(world.deps, ["reach", "add", "10.0.0.5:5432"]);
    expect(ran.exit).toBe(0);
    expect((await stat(world.folder)).mode & 0o777).toBe(0o700);
    expect((await stat(world.file)).mode & 0o777).toBe(0o600);
    expect(await readFile(world.file, "utf8")).toBe("10.0.0.5:5432\n");
    expect(await readdir(world.folder)).toEqual(["reach.list"]);
  });

  it("REQ-051/S-3/AC-2 a present pair and a bad pair change nothing; the gateway pair is appended with the warning", async () => {
    const world = await reachWorld();
    const text = "# my db\n\n10.0.0.5:5432 # pg\n10.0.0.6:80\n";
    await reachFileAt(world.file, text);

    const present = await runBox(world.deps, ["reach", "add", "10.0.0.5:5432"]);
    expect(present.exit).toBe(0);
    expect(await readFile(world.file, "utf8")).toBe(text);

    const bad = await runBox(world.deps, ["reach", "add", "bad"]);
    expect(bad.exit).toBe(1);
    expect(boxCodesIn(bad)).toContain("BOX_REACH_INVALID");
    expect(await readFile(world.file, "utf8")).toBe(text);

    const gateway = await runBox(world.deps, ["reach", "add", "192.168.5.2:11434"]);
    expect(gateway.exit).toBe(0);
    expect(gateway.stdout).toContain("warning: this is your computer's loopback port 11434");
    expect(gateway.stdout).toContain("fx box up");
    expect(await readFile(world.file, "utf8")).toBe(`${text}192.168.5.2:11434\n`);
    expect(await readdir(world.folder)).toEqual(["reach.list"]);
  });

  it("REQ-051/S-3/AC-2 remove drops only the matching line; an absent pair exits 1 with BOX_REACH_ABSENT", async () => {
    const world = await reachWorld();
    await reachFileAt(world.file, "# my db\n\n10.0.0.5:5432 # pg\n10.0.0.6:80\n");

    const removed = await runBox(world.deps, ["reach", "remove", "10.0.0.5:5432"]);
    expect(removed.exit).toBe(0);
    expect(await readFile(world.file, "utf8")).toBe("# my db\n\n10.0.0.6:80\n");

    const absent = await runBox(world.deps, ["reach", "remove", "10.9.9.9:1"]);
    expect(absent.exit).toBe(1);
    expect(boxCodesIn(absent)).toContain("BOX_REACH_ABSENT");
    expect(await readFile(world.file, "utf8")).toBe("# my db\n\n10.0.0.6:80\n");
    expect(await readdir(world.folder)).toEqual(["reach.list"]);
  });
});

describe("fx box reach on a link, a folder, a listed file and another path", () => {
  it("REQ-051/S-3/AC-3 a reach file that is a link is refused with BOX_REACH_UNSAFE and its target is unchanged", async () => {
    const world = await reachWorld();
    const target = join(await freshDir("fx-box-reach-target-"), "other.txt");
    await writeFile(target, "keep me\n");
    await mkdir(world.folder, { recursive: true, mode: 0o700 });
    await symlink(target, world.file);
    for (const args of [["reach", "list"], ["reach", "add", "10.0.0.1:1"]]) {
      const ran = await runBox(world.deps, args);
      expect({ args, exit: ran.exit }).toEqual({ args, exit: 1 });
      expect(boxCodesIn(ran)).toContain("BOX_REACH_UNSAFE");
    }
    expect(await readFile(target, "utf8")).toBe("keep me\n");
    expect((await readdir(world.folder)).sort()).toEqual(["reach.list"]);
  });

  it("REQ-051/S-3/AC-3 a folder in place of the reach file is refused with BOX_REACH_UNSAFE", async () => {
    const world = await reachWorld();
    await mkdir(world.file, { recursive: true });
    for (const args of [["reach", "list"], ["reach", "add", "10.0.0.1:1"]]) {
      const ran = await runBox(world.deps, args);
      expect({ args, exit: ran.exit }).toEqual({ args, exit: 1 });
      expect(boxCodesIn(ran)).toContain("BOX_REACH_UNSAFE");
    }
    expect(await readdir(world.file)).toEqual([]);
  });

  it("REQ-051/S-3/AC-3 list prints the entries only, as written, and changes nothing", async () => {
    const world = await reachWorld();
    const text = "# hosts\n\n10.0.0.1:1 # db\n   \n# 10.0.0.9:9\n10.0.0.2:2\n";
    await reachFileAt(world.file, text);
    const ran = await runBox(world.deps, ["reach", "list"]);
    expect(ran.exit).toBe(0);
    expect(ran.stdout.split("\n").filter((line) => line !== "")).toEqual(["10.0.0.1:1 # db", "10.0.0.2:2"]);
    expect(await readFile(world.file, "utf8")).toBe(text);
  });

  it("REQ-051/S-3/AC-3 FACTORY_BOX_REACH relative to cwd is the file add writes, not the default one", async () => {
    const world = await reachWorld({ FACTORY_BOX_REACH: "r.list" });
    const ran = await runBox(world.deps, ["reach", "add", "10.0.0.1:1"]);
    expect(ran.exit).toBe(0);
    expect(await readFile(join(world.cwd, "r.list"), "utf8")).toBe("10.0.0.1:1\n");
    expect(await readdir(world.home)).toEqual([]);
  });
});

describe("fx box reach usage and --json", () => {
  it("REQ-051/S-3/AC-4 wrong usage exits 2 with the reach usage on stderr, nothing on stdout, the file unchanged", async () => {
    const world = await reachWorld();
    await reachFileAt(world.file, "10.0.0.1:1 # db\n");
    const cases: string[][] = [["reach"], ["reach", "show"], ["reach", "add"], ["reach", "add", "10.0.0.2:2", "10.0.0.3:3"], ["reach", "remove"]];
    for (const args of cases) {
      for (const json of [false, true]) {
        const ran = await runBox(world.deps, args, json);
        expect({ args, json, exit: ran.exit, stdout: ran.stdout }).toEqual({ args, json, exit: 2, stdout: "" });
        expect(ran.stderr).toContain(USAGE);
      }
    }
    expect(await readFile(world.file, "utf8")).toBe("10.0.0.1:1 # db\n");
    expect(await readdir(world.folder)).toEqual(["reach.list"]);
  });

  it("REQ-051/S-3/AC-4 list --json prints exactly one document with the pairs and changed false", async () => {
    const world = await reachWorld();
    await reachFileAt(world.file, "10.0.0.1:1 # db\n");
    const ran = await runBox(world.deps, ["reach", "list", "--json"]);
    expect(ran.exit).toBe(0);
    const doc = oneDocument(ran.stdout);
    expect(doc["ok"]).toBe(true);
    expect(doc["file"]).toBe(world.file);
    expect(doc["pairs"]).toEqual(["10.0.0.1:1"]);
    expect(doc["changed"]).toBe(false);
  });

  it("REQ-051/S-3/AC-4 add with json in the context prints one document and the gateway warning on stderr only", async () => {
    const world = await reachWorld();
    await reachFileAt(world.file, "10.0.0.1:1 # db\n");
    const ran = await runBox(world.deps, ["reach", "add", "192.168.5.2:11434"], true);
    expect(ran.exit).toBe(0);
    const doc = oneDocument(ran.stdout);
    expect(doc["ok"]).toBe(true);
    expect(doc["file"]).toBe(world.file);
    expect(doc["pairs"]).toEqual(["10.0.0.1:1", "192.168.5.2:11434"]);
    expect(doc["changed"]).toBe(true);
    expect(ran.stdout).not.toContain("warning");
    expect(ran.stderr).toContain("warning: this is your computer's loopback port 11434");
    expect(await readFile(world.file, "utf8")).toBe("10.0.0.1:1 # db\n192.168.5.2:11434\n");
  });
});

describe("fx box reach review findings", () => {
  it("REQ-051/S-3/AC-2 add keeps a non-UTF-8 byte of another line byte for byte", async () => {
    const world = await reachWorld();
    const before = Buffer.from([...Buffer.from("# caf"), 0xe9, ...Buffer.from("\n10.0.0.6:80\n")]);
    await mkdir(world.folder, { recursive: true, mode: 0o700 });
    await writeFile(world.file, before, { mode: 0o600 });
    const ran = await runBox(world.deps, ["reach", "add", "10.0.0.5:5432"]);
    expect(ran.exit).toBe(0);
    const after = await readFile(world.file);
    expect(after.toString("hex")).toBe(Buffer.concat([before, Buffer.from("10.0.0.5:5432\n")]).toString("hex"));
  });

  it("REQ-051/S-3/AC-3 a FIFO in place of the reach file is refused with BOX_REACH_UNSAFE, without a hang", async () => {
    const world = await reachWorld();
    await mkdir(world.folder, { recursive: true, mode: 0o700 });
    await promisify(execFile)("mkfifo", [world.file]);
    // An open that waits for a writer gets one: a failure, not a hang, as in box-guard.test.ts. It is tried every 5 s and
    // it opens only while a reader holds the FIFO, so a slow run is not taken for a blocked one.
    let waitedForWriter = false;
    const writer = setInterval(() => {
      try {
        closeSync(openSync(world.file, constants.O_WRONLY | constants.O_NONBLOCK));
        waitedForWriter = true;
      } catch {
        // ENXIO: nobody waits at the FIFO.
      }
    }, 5_000);
    try {
      for (const args of [["reach", "list"], ["reach", "add", "10.0.0.1:1"]]) {
        const ran = await runBox(world.deps, args);
        expect({ args, exit: ran.exit }).toEqual({ args, exit: 1 });
        expect(boxCodesIn(ran)).toContain("BOX_REACH_UNSAFE");
      }
    } finally {
      clearInterval(writer);
    }
    expect(waitedForWriter).toBe(false);
    expect((await stat(world.file)).isFIFO()).toBe(true);
    expect(await readdir(world.folder)).toEqual(["reach.list"]);
  });

  it("REQ-051/S-3/AC-4 --json after a refused pair of a readable file reports the pairs of the file", async () => {
    const world = await reachWorld();
    await reachFileAt(world.file, "10.0.0.6:80\n");
    const ran = await runBox(world.deps, ["reach", "add", "bad"], true);
    expect(ran.exit).toBe(1);
    const doc = oneDocument(ran.stdout);
    expect(doc["ok"]).toBe(false);
    expect(doc["file"]).toBe(world.file);
    expect(doc["pairs"]).toEqual(["10.0.0.6:80"]);
    expect(doc["changed"]).toBe(false);
    expect(await readFile(world.file, "utf8")).toBe("10.0.0.6:80\n");
  });

  it("REQ-051/S-3/AC-4 --json on a reach refused inside an agent run prints the reach document", async () => {
    const world = await reachWorld({ FX_AGENT_RUN: "1" });
    const ran = await runBox(world.deps, ["reach", "list"], true);
    expect(ran.exit).not.toBe(0);
    const doc = oneDocument(ran.stdout);
    expect(doc["ok"]).toBe(false);
    expect(doc["file"]).toBe(world.file);
    expect(doc["pairs"]).toEqual([]);
    expect(doc["changed"]).toBe(false);
    expect(boxCodesIn(ran)).toContain("BOX_AGENT_RUN");
  });
});
