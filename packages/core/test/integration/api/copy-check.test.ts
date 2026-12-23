import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCopyCheck } from "../../../src/api/copy-check.ts";
import { GIT_TIMEOUT_MS, readGit } from "../../../src/import/git.ts";
import type { statusReport } from "../../../src/import/status.ts";
import { type FakeClock, fakeClock } from "../../support/fake-clock.ts";

type Report = ReturnType<typeof statusReport>;

const START = "2026-12-23T10:00:00.000Z";
const folders: string[] = [];

/** One call of the status function, which the test ends. */
interface Call {
  readonly end: (epoch: string) => void;
  readonly fail: () => void;
}

interface Bench {
  readonly clock: FakeClock;
  readonly check: ReturnType<typeof createCopyCheck>;
  readonly calls: readonly Call[];
  readonly setLastImport: (id: number) => void;
}

function reportOf(epoch: string): Report {
  return { state: "current", epoch, lastImport: null, checkouts: [], problems: [] };
}

function bench(): Bench {
  const clock = fakeClock(START);
  const calls: Call[] = [];
  let last = 1;
  const status = () =>
    new Promise<Report>((resolve, reject) => {
      calls.push({
        end: (epoch) => {
          resolve(reportOf(epoch));
        },
        fail: () => {
          reject(new Error("the status threw"));
        },
      });
    });
  const setLastImport = (id: number) => {
    last = id;
  };
  return { clock, calls, setLastImport, check: createCopyCheck({ status, lastImport: () => last, clock }) };
}

/** The start of a check, whatever form of time it has. */
function startOf(result: { readonly checkedAt: string | number | Date }): string {
  return new Date(result.checkedAt).toISOString();
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("REQ-060/S-2 the copy check", () => {
  it("REQ-060/S-2/AC-2 requests share one check, which is used again for 5000 ms from its start and for its import only", async () => {
    const { clock, check, calls, setLastImport } = bench();
    const waiting = [1, 2, 3, 4, 5].map(() => check.get());
    await setImmediate();
    expect(calls).toHaveLength(1);
    clock.advance(3000);
    calls[0]?.end("first");
    for (const result of await Promise.all(waiting)) {
      expect(startOf(result)).toBe(START);
      expect(result).toMatchObject({ importId: 1, report: reportOf("first") });
    }

    clock.advance(2000);
    expect((await check.get()).report).toEqual(reportOf("first"));
    expect(calls).toHaveLength(1);

    clock.advance(1);
    const second = check.get();
    await setImmediate();
    expect(calls).toHaveLength(2);
    // An import that ends during the check: its id was read before.
    setLastImport(2);
    calls[1]?.end("second");
    expect(await second).toMatchObject({ importId: 1, report: reportOf("second") });
    expect((await check.get(1)).report).toEqual(reportOf("second"));
    expect(calls).toHaveLength(2);

    const third = check.get();
    await setImmediate();
    expect(calls).toHaveLength(3);
    calls[2]?.end("third");
    expect(await third).toMatchObject({ importId: 2, report: reportOf("third") });
  });

  it("REQ-060/S-2/AC-2 a check that throws or never ends has no report, and a late result is ignored", async () => {
    const { clock, check, calls } = bench();
    const sound = check.get();
    await setImmediate();
    calls[0]?.end("sound");
    expect((await sound).report).toEqual(reportOf("sound"));

    clock.advance(5001);
    const thrown = check.get();
    await setImmediate();
    calls[1]?.fail();
    expect((await thrown).report).toBeNull();

    clock.advance(5001);
    let ended = false;
    const endless = check.get();
    void endless.then(() => {
      ended = true;
    });
    await setImmediate();
    expect(calls).toHaveLength(3);
    clock.advance(29_999);
    await setImmediate();
    expect(ended).toBe(false);
    clock.advance(1);
    expect((await endless).report).toBeNull();

    const next = check.get();
    await setImmediate();
    expect(calls).toHaveLength(4);
    calls[2]?.end("late");
    await setImmediate();
    calls[3]?.end("next");
    expect((await next).report).toEqual(reportOf("next"));
    expect((await check.get()).report).toEqual(reportOf("next"));
    expect(calls).toHaveLength(4);
  });

  it("REQ-060/S-2/AC-2 a git that ignores SIGTERM and never ends is killed at the limit", () => {
    expect(GIT_TIMEOUT_MS).toBe(30_000);
    const folder = mkdtempSync(join(tmpdir(), "core-git-"));
    folders.push(folder);
    // An ignored signal stays ignored after exec, so no child outlives the kill; the end is for a call without a limit.
    writeFileSync(join(folder, "git"), "#!/bin/sh\ntrap '' TERM\nexec sleep 20\n");
    chmodSync(join(folder, "git"), 0o700);
    vi.stubEnv("PATH", `${folder}${delimiter}${process.env["PATH"] ?? ""}`);
    const start = performance.now();
    const run = readGit(folder, ["rev-parse", "HEAD"], 200);
    const elapsed = performance.now() - start;
    expect(run.status).toBeNull();
    expect(elapsed).toBeGreaterThanOrEqual(150);
    expect(elapsed).toBeLessThan(5000);
  });
});
