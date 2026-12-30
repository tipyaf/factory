import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const WATCHER = join(import.meta.dirname, "../../watch-run.ts");
const VITEST = join(import.meta.dirname, "../../../node_modules/vitest/vitest.mjs");
const REPORTER = join(import.meta.dirname, "../../watch-reporter.ts");

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "fx-watch-test-"));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

/**
 * A fake run: it writes its pid, then does `work` until the file `release` is there, and ends with 7. It ends by itself
 * after 30 s too, so that a watcher that fails to stop it makes a test fail and not hang.
 */
const fakeRun = (work: "wait" | "spin"): string[] => {
  const release = JSON.stringify(join(folder, "release"));
  const check = `if (require("node:fs").existsSync(${release}) || Date.now() > end) process.exit(Date.now() > end ? 9 : 7);`;
  const body = work === "wait" ? `setInterval(() => { ${check} }, 100);` : `for (;;) { ${check} }`;
  return [process.execPath, "-e", `const end = Date.now() + 30_000; console.log(process.pid); ${body}`];
};

interface Watch {
  readonly child: ChildProcess;
  readonly pid: Promise<number>;
  readonly said: (text: string) => Promise<void>;
  readonly exit: Promise<number>;
  readonly record: () => Promise<Record<string, unknown>[]>;
}

function watch(flags: readonly string[], command: readonly string[]): Watch {
  const record = join(folder, "record.jsonl");
  const child = spawn(process.execPath, [WATCHER, "--record", record, "--interval-s", "0.2", ...flags, "--", ...command], { cwd: folder, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
  const seen = async (read: () => string, wanted: string): Promise<void> => {
    while (!read().includes(wanted)) {
      if (child.exitCode !== null) throw new Error(`the watcher ended without "${wanted}":\n${err}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  return {
    child,
    pid: seen(() => out, "\n").then(() => Number(out.split("\n")[0])),
    said: (text) => seen(() => err, text),
    exit: once(child, "exit").then(([code]) => code as number),
    record: async () => (await readFile(record, "utf8")).trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

const gone = async (pid: number): Promise<void> => {
  // Killed, then taken away by its parent or by the system: `kill` throws once the pid is gone.
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

describe("UN-49 the watcher stops a run for a proven cause only", () => {
  it("UN-49 it stops the run and records why when the owner of the run is gone", async () => {
    const owner = spawn("sleep", ["30"]);
    const watched = watch(["--owner", String(owner.pid)], fakeRun("wait"));
    const pid = await watched.pid;
    // The owner read the output of the watcher: its pipes close with it, and the watcher still has to stop the run.
    watched.child.stdout?.destroy();
    watched.child.stderr?.destroy();
    owner.kill("SIGKILL");
    expect(await watched.exit).toBe(3);
    await gone(pid);
    expect(await watched.record()).toMatchObject([{ kind: "stop", cause: "lost" }]);
  });

  it("UN-49 it stops the run when the commit it tests was replaced", async () => {
    const git = (...args: string[]): void => void execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { cwd: folder });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "one");
    const watched = watch(["--no-owner", "--ref", "main"], fakeRun("wait"));
    await watched.pid;
    git("commit", "-q", "--allow-empty", "-m", "two");
    expect(await watched.exit).toBe(3);
    expect(await watched.record()).toMatchObject([{ kind: "stop", cause: "useless result" }]);
  });

  it("UN-49 it stops the run when the free disk is under the floor", async () => {
    const watched = watch(["--no-owner", "--disk-floor-mb", "1e12"], fakeRun("wait"));
    expect(await watched.exit).toBe(3);
    expect(await watched.record()).toMatchObject([{ kind: "stop", cause: "danger" }]);
  });

  it("UN-49 a run that does not move is reported with its facts and goes on to its own end", async () => {
    const watched = watch(["--no-owner", "--still-looks", "3", "--cpu-floor-s", "0.15"], fakeRun("wait"));
    await watched.said("NO PROGRESS");
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
    const [report] = await watched.record();
    expect(report).toMatchObject({ kind: "NO PROGRESS" });
    expect(String(report?.["commands"])).toContain(String(await watched.pid));
  });

  it("UN-49 a run that uses the CPU while nothing ends is reported and not stopped", async () => {
    const watched = watch(["--no-owner", "--busy-looks", "3", "--cpu-floor-s", "0.02"], fakeRun("spin"));
    await watched.said("BUSY, NO TEST ENDS");
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
  });

  it("UN-49 the Vitest reporter writes how far a run is", async () => {
    await writeFile(join(folder, "vitest.config.mjs"), "export default { test: { globals: true } };\n");
    await writeFile(join(folder, "one.test.js"), 'it("one", () => {});\nit("two", () => {});\n');
    const progress = join(folder, "progress.json");
    execFileSync(process.execPath, [VITEST, "run", "--root", folder, `--reporter=${REPORTER}`], { cwd: folder, env: { ...process.env, FX_WATCH_PROGRESS: progress }, stdio: "pipe" });
    expect(JSON.parse(await readFile(progress, "utf8"))).toEqual({ filesTotal: 1, filesDone: 1, testsEnded: 2, running: [] });
  });
});
