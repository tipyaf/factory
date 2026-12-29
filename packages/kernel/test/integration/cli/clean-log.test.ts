import { mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { aroundArchiveLine, logText } from "../../support/clean-log.ts";
import { withCleanRepo } from "../../support/clean-repo.ts";
import { output } from "../../support/schedule-guard.ts";
import { snapshot } from "../../support/schedule-lease.ts";
import { fx } from "../../support/story-repo.ts";

const REFUSED = "CLEAN_LOG_REFUSED";
const AGENT = { FX_AGENT_RUN: "1" };

interface LogWorld {
  readonly root: string;
  /** The folder of the log, beside the repository. */
  readonly folder: string;
  readonly file: string;
}

/** A repository to run the command in, and a folder beside it that holds only the log. */
async function withLogBeside(content: string, fn: (world: LogWorld) => Promise<void>): Promise<void> {
  await withCleanRepo({ stories: [] }, async ({ root }) => {
    const folder = join(root, "..", "logs");
    await mkdir(folder);
    const file = join(folder, "log.md");
    await writeFile(file, content);
    await fn({ root, folder, file });
  });
}

describe("fx clean log", () => {
  it("REQ-080/S-4/AC-1 says how many entries stay and move, and writes nothing", async () => {
    await withLogBeside(logText(new Date()).all, async ({ root, folder, file }) => {
      const before = await snapshot(folder);
      // The list is not refused inside an agent run.
      for (const env of [{}, AGENT]) {
        const result = await fx(["clean", "log", file], root, env);
        expect(result.code, output(result)).toBe(0);
        expect(result.stdout).toMatch(/\b1 entry stays\b/i);
        expect(result.stdout).toMatch(/\b2 (?:entries )?move\b/i);
      }
      const longer = await fx(["clean", "log", file, "--keep-days", "11"], root);
      expect(longer.code, output(longer)).toBe(0);
      expect(longer.stdout).toMatch(/\b3 entries stay\b/i);
      expect(longer.stdout).toMatch(/\b0 (?:entries )?move\b/i);
      expect(await snapshot(folder)).toEqual(before);
    });
  });

  it("REQ-080/S-4/AC-1 a missing file, a wrong number of days or another argument is wrong usage, and writes nothing", async () => {
    await withLogBeside(logText(new Date()).all, async ({ root, folder, file }) => {
      const before = await snapshot(folder);
      const wrong = [[], [file, "--keep-days"], ...["0", "-1", "1.5", "7d", ""].map((days) => [file, "--keep-days", days]), [file, "zzz"], [file, "--force"]];
      for (const args of wrong) {
        const result = await fx(["clean", "log", ...args, "--apply"], root);
        expect.soft(result.code, `${args.join(" ")}: ${output(result)}`).toBe(2);
        expect.soft(output(result), args.join(" ")).toContain("fx clean log <file>");
      }
      expect(await snapshot(folder)).toEqual(before);
    });
  });

  it("REQ-080/S-4/AC-2 --apply archives every byte, and the file keeps the header and the entry of today", async () => {
    const log = logText(new Date());
    await withLogBeside(log.all, async ({ root, folder, file }) => {
      const result = await fx(["clean", "log", file, "--apply"], root);
      expect(result.code, output(result)).toBe(0);

      const archives = (await readdir(folder)).filter((name) => name !== "log.md");
      expect(archives).toHaveLength(1);
      const archive = archives[0] ?? "";
      expect(archive).toMatch(/^log\.md\.\d{8}T\d{6}Z\.archive$/);
      expect((await readFile(join(folder, archive))).equals(Buffer.from(log.all))).toBe(true);
      expect(aroundArchiveLine(await readFile(file, "utf8"))).toEqual({ before: log.header, archive, after: log.today });
    });
  });

  it("REQ-080/S-4/AC-5 refuses a link, a file of the state, a file with no entry and an agent run, and changes no file", async () => {
    const { all } = logText(new Date());
    await withLogBeside(all, async ({ root, folder, file }) => {
      const link = join(folder, "link.md");
      await symlink(file, link);
      const noEntry = join(folder, "notes.md");
      await writeFile(noEntry, "# Notes\n\nNo entry here.\n");
      const state = join(root, ".factory", "state");
      await mkdir(state, { recursive: true });
      const inState = join(state, "log.md");
      await writeFile(inState, all);

      const cases: readonly (readonly [string, string, string, Readonly<Record<string, string>>?])[] = [
        ["a link", link, REFUSED],
        ["a file of the state", inState, REFUSED],
        ["no entry", noEntry, REFUSED],
        ["an agent run", file, "ACTOR_AGENT_RUN", AGENT],
      ];
      const before = [await snapshot(folder), await snapshot(state)];
      for (const [why, target, code, env] of cases) {
        const result = await fx(["clean", "log", target, "--apply"], root, env);
        expect.soft(result.code, `${why}: ${output(result)}`).toBe(1);
        expect.soft(output(result), why).toContain(code);
        expect([await snapshot(folder), await snapshot(state)], why).toEqual(before);
      }
    });
  });

  it("REQ-080/S-4/AC-5 refuses a path that leads under .factory through a linked folder, a folder and a path with no file", async () => {
    const { all } = logText(new Date());
    await withLogBeside(all, async ({ root, folder }) => {
      const state = join(root, ".factory", "state");
      await mkdir(state, { recursive: true });
      await writeFile(join(state, "log.md"), all);
      await symlink(state, join(folder, "linked"));

      const before = [await snapshot(folder), await snapshot(state)];
      const targets = { "a linked folder": join(folder, "linked", "log.md"), "a folder": folder, "no file": join(folder, "absent.md") };
      for (const [why, target] of Object.entries(targets)) {
        for (const apply of [[], ["--apply"]]) {
          const result = await fx(["clean", "log", target, ...apply], root);
          expect.soft(result.code, `${why}: ${output(result)}`).toBe(1);
          expect.soft(output(result), why).toContain(REFUSED);
        }
        expect([await snapshot(folder), await snapshot(state)], why).toEqual(before);
      }
    });
  });
});
