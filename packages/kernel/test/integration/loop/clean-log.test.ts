import { appendFile, chmod, open, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { moveLog } from "../../../src/loop/clean-log.ts";
import { aroundArchiveLine, logText, withLog } from "../../support/clean-log.ts";
import { modeOf, snapshot } from "../../support/schedule-lease.ts";

const NOW = "2026-12-29T10:11:12.345Z";
const ARCHIVE = "log.md.20261229T101112Z.archive";
const LOG = logText(new Date(NOW));
const LATE = "2026-12-29T10:11Z [ben] written meanwhile\n";

describe("moveLog", () => {
  it("REQ-080/S-4/AC-2 keeps the mode of the file, and the bytes that are not UTF-8", async () => {
    const header = "# Log \xe9\r\n";
    const old = "2026-12-19T08:00Z old \xff\xfe\r\n";
    const recent = "2026-12-29T08:00Z recent \xc3\x28\r\n  no line end \x80";
    const bytes = Buffer.from(header + old + recent, "latin1");
    await withLog(bytes, async ({ folder, file }) => {
      // A mode that a usual umask would not give to a new file.
      await chmod(file, 0o620);
      const result = await moveLog({ file, now: NOW, keepDays: 7 });
      expect(result.ok, JSON.stringify(result)).toBe(true);
      expect(result.ok ? basename(result.archive ?? "") : "").toBe(ARCHIVE);

      expect((await readdir(folder)).sort()).toEqual(["log.md", ARCHIVE]);
      expect((await readFile(join(folder, ARCHIVE))).equals(bytes)).toBe(true);
      expect(aroundArchiveLine(await readFile(file, "latin1"))).toEqual({ before: header, archive: ARCHIVE, after: recent });
      expect(await modeOf(file)).toBe(0o620);
    });
  });

  it("REQ-080/S-4/AC-2 writes nothing when no entry is older than the delay", async () => {
    await withLog(LOG.all, async ({ folder, file }) => {
      const before = await snapshot(folder);
      expect(await moveLog({ file, now: NOW, keepDays: 11 })).toEqual({ ok: true, archive: null });
      expect(await snapshot(folder)).toEqual(before);
    });
  });

  it("REQ-080/S-4/AC-4 keeps the line of a writer that makes the file again after the rename", async () => {
    await withLog(LOG.all, async ({ folder, file }) => {
      const result = await moveLog({ file, now: NOW, keepDays: 7, afterRename: () => appendFile(file, LATE) });
      expect(result.ok, JSON.stringify(result)).toBe(true);
      expect(await readFile(join(folder, ARCHIVE), "utf8")).toBe(LOG.all);
      expect(aroundArchiveLine(await readFile(file, "utf8"))).toEqual({ before: LATE + LOG.header, archive: ARCHIVE, after: LOG.today });
    });
  });

  it("REQ-080/S-4/AC-4 the line of a writer that holds the old file open is in the archive", async () => {
    await withLog(LOG.all, async ({ folder, file }) => {
      const writer = await open(file, "a");
      try {
        const result = await moveLog({
          file,
          now: NOW,
          keepDays: 7,
          afterRename: async () => {
            await writer.write(LATE);
          },
        });
        expect(result.ok, JSON.stringify(result)).toBe(true);
      } finally {
        await writer.close();
      }
      expect(await readFile(join(folder, ARCHIVE), "utf8")).toBe(LOG.all + LATE);
    });
  });

  it("REQ-080/S-4/AC-5 refuses an archive name that is taken, and writes nothing", async () => {
    await withLog(LOG.all, async ({ folder, file }) => {
      await writeFile(join(folder, ARCHIVE), "an earlier archive\n");
      const before = await snapshot(folder);
      const result = await moveLog({ file, now: NOW, keepDays: 7 });
      expect(result.ok).toBe(false);
      expect(result.ok ? "" : result.reason.trim()).not.toBe("");
      expect(await snapshot(folder)).toEqual(before);
    });
  });
});
