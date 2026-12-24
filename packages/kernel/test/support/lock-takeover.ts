/**
 * A program: `<folder of a pull request> [writer]`. REQ-068/S-2/AC-5, the takeover of a stale lock beside two commands.
 *
 * As `writer` it is a command as any other: it takes the lock, reads the journal, works until the file `<folder>.go`
 * exists, then adds its line. It prints `inside` once it holds the lock, or the code of its refusal.
 *
 * Without `writer` it is the slow command: it finds the lock of a process that no longer runs, and another writer starts
 * after it read that lock and after it moved it. One more writer runs once all ended. It prints what the two writers
 * said, as a JSON list.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const folder = process.argv[2] ?? "";
const go = `${folder}.go`;
const lock = join(folder, "lock");

async function writer(): Promise<void> {
  const { appendLine, loadJournal, locked } = await import("../../src/loop/review-journal.ts");
  const done = await locked(folder, async () => {
    const journal = await loadJournal(folder);
    if ("problems" in journal) return journal;
    console.log("inside");
    while (!existsSync(go)) await sleep(10);
    await appendLine(journal, "answers", { head: "a1".repeat(20), answers: [] });
    return {};
  });
  if ("problems" in done) console.log(done.problems[0]?.code);
}

async function slow(): Promise<void> {
  const ends: Promise<unknown>[] = [];
  const said: string[] = [];
  /** Starts a writer; keeps its first words, or `waits` when it says nothing for five seconds. */
  const start = async (): Promise<void> => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), folder, "writer"], { stdio: ["ignore", "pipe", "inherit"] });
    ends.push(new Promise((next) => child.once("close", next)));
    const first = new Promise<string>((next) => child.stdout.once("data", (data: Buffer) => { next(String(data).trim()); }));
    said.push(await Promise.race([first, sleep(5000, "waits", { ref: false })]));
  };

  const dead = spawn(process.execPath, ["-e", ""]);
  await new Promise((next) => dead.once("close", next));
  await fsp.writeFile(lock, `${String(dead.pid)}\n`);

  const { readFile, rename } = fsp;
  let [read, moved] = [false, false];
  Object.assign(fsp, {
    readFile: async (...args: Parameters<typeof readFile>) => {
      const content = await readFile(...args);
      if (args[0] === lock && !read) {
        read = true;
        await start();
      }
      return content;
    },
    rename: async (...args: Parameters<typeof rename>) => {
      await rename(...args);
      if (args[0] === lock && !moved) {
        moved = true;
        await start();
      }
    },
  });
  syncBuiltinESMExports();
  const { locked } = await import("../../src/loop/review-journal.ts");
  await locked(folder, () => Promise.resolve({}));
  while (said.length < 2) await start();
  await fsp.writeFile(go, "");
  await Promise.all(ends);
  const both = [...said];
  // The lock is free again: one more writer adds its line, so there is a journal even when both were refused.
  await start();
  await Promise.all(ends);
  console.log(JSON.stringify(both));
}

await (process.argv[3] === "writer" ? writer() : slow());
