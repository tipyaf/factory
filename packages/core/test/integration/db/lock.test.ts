import { type ChildProcess, fork } from "node:child_process";
import { once } from "node:events";
import { lstatSync, mkdirSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readEntry } from "../../../src/db/data-folder.ts";
import { takeLock } from "../../../src/db/database.ts";
import { makeHome } from "../../support/import-home.ts";

/** What another process does just after the first look at an entry. */
let afterFirstLook: (() => void) | null = null;

vi.mock("../../../src/db/data-folder.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../../src/db/data-folder.ts")>();
  return {
    ...original,
    readEntry: (path: string) => {
      const entry = original.readEntry(path);
      const act = afterFirstLook;
      afterFirstLook = null;
      act?.();
      return entry;
    },
  };
});

const CHILD = join(import.meta.dirname, "..", "..", "support", "hold-lock.ts");
const RACER = join(import.meta.dirname, "..", "..", "support", "race-lock.ts");
// Few pairs of starts meet at the exact moment: enough rounds make one certain to.
const RACES = 500;

const homes: string[] = [];
const children: ChildProcess[] = [];

function privateFolder(): string {
  const home = makeHome();
  homes.push(home);
  const folder = join(home, "data");
  mkdirSync(folder, { mode: 0o700 });
  return folder;
}

/** Starts a process that holds the lock of `folder`. */
async function holderOf(folder: string): Promise<ChildProcess> {
  const child = fork(CHILD, [folder], { execArgv: [], stdio: ["ignore", "ignore", "inherit", "ipc"] });
  children.push(child);
  const said = await Promise.race([
    once(child, "message").then(([message]: unknown[]) => message),
    once(child, "exit").then(([code]: unknown[]) => `the child ended with ${String(code)}`),
  ]);
  if (said !== "held") throw new Error(String(said));
  return child;
}

/** The next message of each child; a child that ends instead is an error. */
async function answersOf(racers: readonly ChildProcess[]): Promise<unknown[]> {
  return Promise.all(
    racers.map((racer) =>
      Promise.race([
        once(racer, "message").then(([message]: unknown[]) => message),
        once(racer, "exit").then(([code]: unknown[]) => {
          throw new Error(`the child ended with ${String(code)}`);
        }),
      ]),
    ),
  );
}

/** Sends the same order to each child and gives their answers. */
async function tell(racers: readonly ChildProcess[], order: number | "release"): Promise<unknown[]> {
  const answers = answersOf(racers);
  for (const racer of racers) racer.send(order);
  return answers;
}

function codesOf(problems: readonly Problem[]): string[] {
  return problems.map((problem) => problem.code);
}

/** The codes of a refused lock; none when it was given, and it is then released. */
function refusalOf(folder: string): string[] {
  const lock = takeLock(folder);
  if (!lock.ok) return codesOf(lock.problems);
  lock.release();
  return [];
}

afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-060/S-5 takeLock", () => {
  it("REQ-060/S-5/AC-2 a lock held by another process is refused at once, and free when that process is killed", async () => {
    const folder = privateFolder();
    const holder = await holderOf(folder);
    const start = performance.now();
    expect(refusalOf(folder)).toEqual(["SERVER_RUNNING"]);
    // The wait of the database is 5 seconds.
    expect(performance.now() - start).toBeLessThan(2000);

    const ended = once(holder, "exit");
    holder.kill("SIGKILL");
    await ended;
    expect(refusalOf(folder)).toEqual([]);

    // The file stays after the release, private and with no side file.
    const path = join(folder, "serve.lock");
    expect(lstatSync(path).mode & 0o777).toBe(0o600);
    expect(readEntry(path)).toMatchObject({ path, kind: "file", links: 1 });
    expect(readdirSync(folder)).toEqual(["serve.lock"]);
  });

  it("REQ-060/S-5/AC-2 a lock that is a symbolic link to a missing file is LOCK_UNSAFE and its target is not created", () => {
    const folder = privateFolder();
    const [path, target] = [join(folder, "serve.lock"), join(folder, "..", "target")];
    symlinkSync(target, path);
    expect(refusalOf(folder)).toEqual(["LOCK_UNSAFE"]);
    expect(readEntry(target)).toBeNull();
    expect(readEntry(path)).toMatchObject({ path, kind: "link" });
    expect(readlinkSync(path)).toBe(target);
  });

  it("REQ-060/S-5/AC-2 an entry made while the lock is taken is judged too: a private file is used, a link is LOCK_UNSAFE", () => {
    const [good, bad] = [privateFolder(), privateFolder()];
    afterFirstLook = () => {
      writeFileSync(join(good, "serve.lock"), "", { mode: 0o600 });
    };
    expect(refusalOf(good)).toEqual([]);

    const target = join(bad, "..", "target");
    writeFileSync(target, "", { mode: 0o600 });
    afterFirstLook = () => {
      symlinkSync(target, join(bad, "serve.lock"));
    };
    expect(refusalOf(bad)).toEqual(["LOCK_UNSAFE"]);
    expect(readdirSync(join(bad, "..")).sort()).toEqual(["data", "target"]);
  });

  it("REQ-060/S-5/AC-2 of two starts at the same moment, one always gets the lock and the other is refused", async () => {
    const folder = privateFolder();
    const racers = [0, 1].map(() => fork(RACER, [folder], { execArgv: [], stdio: ["ignore", "ignore", "inherit", "ipc"] }));
    children.push(...racers);
    expect(await answersOf(racers)).toEqual(["ready", "ready"]);
    for (let race = 1; race <= RACES; race += 1) {
      const answers = await tell(racers, Date.now() + 5);
      expect(answers.map(String).sort(), `race ${String(race)}`).toEqual(["SERVER_RUNNING", "held"]);
      await tell(racers, "release");
    }
  });
});
