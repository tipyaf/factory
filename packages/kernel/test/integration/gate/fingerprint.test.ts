import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { nodeFs } from "../../../src/cli/node-fs.ts";
import { checkGateRecord, fingerprintAll, isGateValid } from "../../../src/gate/fingerprint.ts";

const STORY = ".factory/requests/REQ-010/stories/S-1.md";
const FILES = { [STORY]: "---\nid: S-1\n---\n## Behaviour\nOld.\n", "docs/x.md": "# X\n" };

async function withFiles<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-fp-"));
  try {
    for (const [path, text] of Object.entries(FILES)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("REQ-003/S-3 fingerprints and invalidation", () => {
  it("REQ-003/S-3/AC-3 an edited upstream file invalidates the gate", async () => {
    await withFiles(async (dir) => {
      const record = { fingerprints: await fingerprintAll(dir, Object.keys(FILES), nodeFs) };
      expect(Object.keys(record.fingerprints).sort()).toEqual(Object.keys(FILES).sort());
      expect(await isGateValid(record, dir, nodeFs)).toBe(true);
      await writeFile(join(dir, STORY), "---\nid: S-1\n---\n## Behaviour\nNew.\n");
      const problems = await checkGateRecord(record, dir, nodeFs);
      expect(problems.map((problem) => [problem.code, problem.path])).toEqual([["UPSTREAM_CHANGED", STORY]]);
      expect(await isGateValid(record, dir, nodeFs)).toBe(false);
    });
  });

  it("REQ-003/S-3/AC-4 a deleted upstream file invalidates the gate", async () => {
    await withFiles(async (dir) => {
      const record = { fingerprints: await fingerprintAll(dir, Object.keys(FILES), nodeFs) };
      await unlink(join(dir, "docs/x.md"));
      const problems = await checkGateRecord(record, dir, nodeFs);
      expect(problems.map((problem) => [problem.code, problem.path])).toEqual([["UPSTREAM_CHANGED", "docs/x.md"]]);
      expect(await isGateValid(record, dir, nodeFs)).toBe(false);
    });
  });
});
