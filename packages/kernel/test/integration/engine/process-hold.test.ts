import { chmod, mkdir, mkdtemp, open, readFile, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { folderSize } from "../../../src/engine/container-root.ts";
import { execute } from "../../../src/engine/process.ts";
import type { Problem } from "../../../src/spec/read.ts";

const MB = 1_048_576;
const PROMPT = "zz-prompt ".repeat(30_000);
const REFUSAL: Problem = { code: "CONTAINER_SANDBOX", message: "the nested sandbox does not start", line: 1 };

const temps: string[] = [];

afterEach(async () => {
  for (const temp of temps.splice(0)) await rm(temp, { recursive: true, force: true });
});

async function folder(): Promise<string> {
  const path = await realpath(await mkdtemp(join(tmpdir(), "fx-hold-")));
  temps.push(path);
  return path;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Writes a file whose bytes are on disk when the call returns. */
async function fill(path: string, bytes: number): Promise<void> {
  const handle = await open(path, "w");
  await handle.writeFile(Buffer.alloc(bytes, 1));
  await handle.sync();
  await handle.close();
}

/** Writes its pid and the signals it gets in `dir`, prints a line, then records what it reads; it ends by itself only once it has read something. */
function recorder(dir: string): string {
  return [
    'const fs = require("node:fs");',
    `const file = (name) => ${JSON.stringify(dir)} + "/" + name;`,
    'fs.writeFileSync(file("pid"), String(process.pid));',
    'fs.writeFileSync(file("received"), "");',
    'fs.writeFileSync(file("signals"), "");',
    'process.on("SIGTERM", () => { fs.appendFileSync(file("signals"), "SIGTERM "); });',
    "let bytes = 0;",
    'process.stdin.on("data", (chunk) => { bytes += chunk.length; fs.appendFileSync(file("received"), chunk); });',
    'process.stdin.on("end", () => { if (bytes > 0) { console.log("second"); clearInterval(timer); } });',
    "const timer = setInterval(() => {}, 1000);",
    'console.log("first");',
  ].join("\n");
}

function child(script: string, dir: string) {
  return { command: process.execPath, args: ["-e", script], cwd: dir, stdin: PROMPT, env: { PATH: process.env["PATH"] ?? "" }, detached: false, reap: false, limits: { timeMs: 60_000, outputBytes: MB } };
}

async function pidIn(dir: string): Promise<number> {
  return Number(await readFile(join(dir, "pid"), "utf8"));
}

describe("REQ-061/S-3 a run held until its first line is judged", () => {
  it("REQ-061/S-3/AC-5 canary: a refused first line, or none, sends no byte and ends the child", async () => {
    const dir = await folder();
    const end = await execute({ ...child(recorder(dir), dir), firstLine: () => Promise.resolve([REFUSAL]) });
    expect(end.refused).toEqual([REFUSAL]);
    expect(end.left).toBe(false);
    expect(await readFile(join(dir, "received"), "utf8")).toBe("");
    expect(alive(await pidIn(dir))).toBe(false);

    const lines: string[] = [];
    const silent = await execute({
      ...child("", dir),
      firstLine: (line: string) => {
        lines.push(line);
        return Promise.resolve([]);
      },
    });
    expect(silent.refused).toEqual([]);
    expect(lines).toEqual([]);
  });

  it("REQ-061/S-3/AC-5 an accepted first line is not in the output, and the whole stdin comes only after it", async () => {
    const dir = await folder();
    const lines: string[] = [];
    let held = "not read";
    const end = await execute({
      ...child(recorder(dir), dir),
      firstLine: async (line: string) => {
        lines.push(line);
        await sleep(500);
        held = await readFile(join(dir, "received"), "utf8");
        return [];
      },
    });
    expect(held).toBe("");
    expect(lines).toEqual(["first"]);
    expect(end).toMatchObject({ code: 0, stdout: "second\n", left: false, limit: null });
    expect(end.refused).toBeUndefined();
    expect(await readFile(join(dir, "received"), "utf8")).toBe(PROMPT);
  });

  it("REQ-061/S-3/AC-5 canary: a worktree above its limit stops the run through stop, without a signal of the kernel before it", async () => {
    const dir = await folder();
    const [work, outside] = [join(dir, "work"), join(dir, "outside")];
    await mkdir(join(work, "sub"), { recursive: true });
    await fill(join(work, "sub", "large"), 1.5 * MB);
    await fill(outside, 8 * MB);
    await symlink(outside, join(work, "link"));
    const size = await folderSize(work);
    expect(size).toBeGreaterThan(MB);
    expect(size).toBeLessThan(4 * MB);

    const atStop: { readonly up: boolean; readonly signals: string }[] = [];
    const end = await execute({
      ...child(recorder(dir), dir),
      stdin: "",
      check: async () => ((await folderSize(work)) > MB ? "RUN_WORKTREE_LIMIT" : null),
      stop: async () => {
        await sleep(200);
        atStop.push({ up: alive(await pidIn(dir)), signals: await readFile(join(dir, "signals"), "utf8") });
        return true;
      },
    });
    expect(end).toMatchObject({ left: false, limit: "RUN_WORKTREE_LIMIT" });
    expect(atStop).toEqual([{ up: true, signals: "" }]);
    expect(alive(await pidIn(dir)), "the process outlives the answer of stop").toBe(false);

    const closed = join(work, "closed");
    await mkdir(closed);
    await chmod(closed, 0o000);
    try {
      expect(await folderSize(work)).toBe(Infinity);
    } finally {
      await chmod(closed, 0o700);
    }
  });
});
