import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, STEPS } from "../../support/story-repo.ts";

describe("appendLine, the test helper that writes state records", () => {
  it("never shows a reader a file without the records already there", async () => {
    const root = await mkdtemp(join(tmpdir(), "fx-append-"));
    try {
      await appendLine(root, STEPS, { n: 0 });
      const writer = new AbortController();
      let reads = 0;
      const lost: string[] = [];
      const reader = (async () => {
        while (!writer.signal.aborted) {
          const text = await readFile(join(root, STEPS), "utf8");
          reads += 1;
          if (!text.startsWith('{"n":0}\n')) lost.push(text);
        }
      })();
      try {
        for (let n = 1; n <= 500; n += 1) await appendLine(root, STEPS, { n });
      } finally {
        writer.abort();
        await reader;
      }
      expect(reads).toBeGreaterThan(0);
      expect(lost.length, `${String(lost.length)} of ${String(reads)} reads lost the first record`).toBe(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
