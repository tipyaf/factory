import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { appendRecord, parseJsonLines } from "../../../src/state/records.ts";
import { readSteps } from "../../../src/state/steps.ts";
import { modeOf } from "../../support/schedule-lease.ts";
import { STEPS, stepLine } from "../../support/schedule-state.ts";
import { until, withProcesses } from "../../support/signals.ts";
import { run, type RunResult } from "../../support/temp-workspace.ts";

const WRITER = fileURLToPath(new URL("../../support/record-writer.ts", import.meta.url));
const TORN = ".fx/torn";
/** U+2028 is a line separator for some readers, and no newline: `JSON.stringify` leaves it as it is. */
const FIRST = JSON.stringify(stepLine("REQ-010/S-1", "started", { note: "one two" }));
const SECOND = JSON.stringify(stepLine("REQ-010/S-1", "red"));
const ADDED = stepLine("REQ-010/S-1", "green");
const BEFORE = `${FIRST}\n${SECOND}\n`;
/** Cut in the middle of a second U+2028: these bytes are no whole text. */
const TORN_BYTES = Buffer.from('{"at":"2026-12-19T10:00:00.000Z","note":"torn-secret torn ', "utf8").subarray(0, -1);

/** A checkout with a `steps.jsonl` of these bytes. */
async function withSteps(bytes: string | Buffer, fn: (root: string, file: string) => Promise<void>): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), "fx-heal-"));
  const root = join(parent, "demo");
  const file = join(root, STEPS);
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
    await fn(root, file);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

function add(root: string, file: string): Promise<RunResult> {
  return run(process.execPath, [WRITER, "add", file, JSON.stringify(ADDED)], root);
}

/** The files of `.fx/torn`, none when there is no such folder. */
async function tornFiles(root: string): Promise<string[]> {
  return readdir(join(root, TORN)).catch(() => []);
}

describe("appendRecord: a last line without its newline", () => {
  it("REQ-074/S-5/AC-2 a torn last line goes to a private file of .fx/torn, and the record takes its place", async () => {
    await withSteps(Buffer.concat([Buffer.from(BEFORE), TORN_BYTES]), async (root, file) => {
      const result = await add(root, file);

      expect(result.code, result.stderr).toBe(0);
      expect(await readFile(file, "utf8")).toBe(`${BEFORE}${JSON.stringify(ADDED)}\n`);
      expect(parseJsonLines(await readFile(file, "utf8"))).toHaveLength(3);
      expect(await readSteps(root)).toHaveLength(3);

      const names = await tornFiles(root);
      expect(names).toHaveLength(1);
      const copy = join(root, TORN, names[0] ?? "");
      expect((await readFile(copy)).equals(TORN_BYTES)).toBe(true);
      expect([await modeOf(copy), await modeOf(join(root, TORN))]).toEqual([0o600, 0o700]);
      expect(result.stderr).toContain("STATE_TORN_LINE");
      expect(result.stdout + result.stderr).not.toContain("torn-secret");

      // A umask of 002 leaves `.fx` writable by its group: the torn folder below it is the private one.
      await chmod(join(root, ".fx"), 0o775);
      await writeFile(file, Buffer.concat([Buffer.from(BEFORE), TORN_BYTES]));
      const again = await add(root, file);
      expect(again.code, again.stderr).toBe(0);
      expect(await readFile(file, "utf8")).toBe(`${BEFORE}${JSON.stringify(ADDED)}\n`);
      expect(await tornFiles(root)).toHaveLength(2);
    });
  });

  it("REQ-074/S-5/AC-2 a whole last record gets its newline, and nothing is cut", async () => {
    await withSteps(BEFORE.slice(0, -1), async (root, file) => {
      const result = await add(root, file);

      expect(result.code, result.stderr).toBe(0);
      expect(await readFile(file, "utf8")).toBe(`${BEFORE}${JSON.stringify(ADDED)}\n`);
      expect(await readSteps(root)).toHaveLength(3);
      expect(await tornFiles(root)).toEqual([]);
      expect(result.stderr).not.toContain("STATE_TORN_LINE");
    });
  });

  it("REQ-074/S-5/AC-2 a link at the place of .fx/torn is not followed: the add fails and the torn line stays", async () => {
    const bytes = Buffer.concat([Buffer.from(BEFORE), TORN_BYTES]);
    await withSteps(bytes, async (root, file) => {
      const outside = join(root, "..", "outside");
      await mkdir(outside);
      await mkdir(join(root, ".fx"), { mode: 0o700 });
      await symlink(outside, join(root, TORN));

      const result = await add(root, file);

      expect(result.code).not.toBe(0);
      expect(await readdir(outside)).toEqual([]);
      expect((await readFile(file)).equals(bytes)).toBe(true);
    });
  });
});

/** Waits until the other process has begun its line. */
async function begun(file: string): Promise<void> {
  await until("the first piece of the line", async () => ((await stat(file)).size > Buffer.byteLength(BEFORE) ? true : undefined));
}

describe("appendRecord: a last line that another process is writing", () => {
  it("REQ-074/S-5/AC-3 a record added while a line is written in pieces follows it, both whole", async () => {
    await withSteps(BEFORE, async (root, file) => {
      await withProcesses(async (processes) => {
        const slow = JSON.stringify(stepLine("REQ-010/S-1", "reviewed", { note: "slow ".repeat(100) }));
        const writer = processes.start(["pieces", file, slow.slice(0, -2), slow.slice(-2)], root, {}, WRITER);
        await begun(file);

        await appendRecord(file, ADDED);

        expect(await writer.ended, writer.output()).toEqual({ code: 0, signal: null });
        expect(await readFile(file, "utf8")).toBe(`${BEFORE}${slow}\n${JSON.stringify(ADDED)}\n`);
        expect(await tornFiles(root)).toEqual([]);
      });
    });
  });

  it("REQ-074/S-5/AC-3 a line that never ends and still grows fails the add after 5 seconds, which changes nothing", async () => {
    await withSteps(BEFORE, async (root, file) => {
      await withProcesses(async (processes) => {
        const piece = "endless ";
        const writer = processes.start(["endless", file, piece], root, {}, WRITER);
        await begun(file);

        const start = performance.now();
        await expect(appendRecord(file, ADDED)).rejects.toThrow();
        const took = performance.now() - start;
        writer.signal("SIGKILL");
        await writer.ended;

        expect(took).toBeGreaterThan(4500);
        expect(took).toBeLessThan(10_000);
        const text = await readFile(file, "utf8");
        expect(text.startsWith(BEFORE)).toBe(true);
        expect(text.slice(BEFORE.length).replaceAll(piece, "")).toBe("");
        expect(await tornFiles(root)).toEqual([]);
      });
    });
  });
});

/** About 22 MB of whole records: healing a file of this size takes long enough for another command to come between. */
const LARGE = `${JSON.stringify(stepLine("REQ-010/S-1", "started", { note: "n".repeat(5500) }))}\n`.repeat(4000);
/** Time for both processes to load their code before the first one adds. */
const LOAD_MS = 1000;

describe("appendRecord: two commands that heal the same torn line", () => {
  it("REQ-074/S-5/AC-3 two records added a few milliseconds apart after a torn line are both kept", async () => {
    const other = stepLine("REQ-010/S-1", "reviewed");
    for (const gap of [20, 40, 60, 80]) {
      await withSteps(Buffer.concat([Buffer.from(LARGE), TORN_BYTES]), async (root, file) => {
        const at = Date.now() + LOAD_MS;
        const addAt = (record: unknown, time: number): Promise<RunResult> => run(process.execPath, [WRITER, "add-at", file, JSON.stringify(record), String(time)], root);
        const results = await Promise.all([addAt(ADDED, at), addAt(other, at + gap)]);

        expect(results.map((result) => result.code), results.map((result) => result.stderr).join("")).toEqual([0, 0]);
        const text = await readFile(file, "utf8");
        expect(text.startsWith(LARGE)).toBe(true);
        const added = text.slice(LARGE.length).split("\n");
        expect(added.sort(), `${String(gap)} ms apart`).toEqual(["", JSON.stringify(ADDED), JSON.stringify(other)].sort());
      });
    }
  });
});
