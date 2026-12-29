import { appendFile, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { exists } from "./schedule-lease.ts";
import { git } from "./story-repo.ts";

/** REQ-080: a `clean` filter of a repository that writes each tab as a space, and leaves a mark when it runs. */

export interface HidingFilter {
  /** Whether the filter ran since the mark was last taken away. */
  readonly ran: () => Promise<boolean>;
  /** Turns the first space of `file` of `folder` into a tab, which the filter hides, and returns the new content. */
  readonly edit: (folder: string, file: string) => Promise<string>;
  /** A plain `git status`, as a person runs it: it stores the new state of the file in the index, and answers clean. */
  readonly plainStatus: (folder: string) => Promise<void>;
}

/** Sets the filter `hide` in the configuration of `repository`, on the files `pattern` of its `info/attributes`. */
export async function hidingFilter(repository: string, pattern: string): Promise<HidingFilter> {
  const mark = join(repository, "..", `hide-ran-${String(process.hrtime.bigint())}`);
  await git(["config", "filter.hide.clean", `touch '${mark}'; tr '\\t' ' '`], repository);
  await appendFile(join(repository, ".git", "info", "attributes"), `${pattern} filter=hide\n`);
  return {
    ran: () => exists(mark),
    async edit(folder, file) {
      const path = join(folder, file);
      // The same size as before, or git reports the file without reading it.
      await writeFile(path, (await readFile(path, "utf8")).replace(" ", "\t"));
      // An old date: git trusts the stored state of a file only when the index is newer than the file.
      await utimes(path, new Date("2026-01-01T00:00:00Z"), new Date("2026-01-01T00:00:00Z"));
      return readFile(path, "utf8");
    },
    async plainStatus(folder) {
      const shown = await git(["status", "--porcelain"], folder);
      if (shown !== "" || !(await exists(mark))) throw new Error(`the filter does not hide the edit: ${shown}`);
      await rm(mark);
    },
  };
}

/** Sets a `process` filter `seen` that only leaves the mark, in the file `config` that git is given as its global one. */
export async function processFilter(config: string, repository: string, pattern: string): Promise<{ readonly ran: () => Promise<boolean> }> {
  const mark = `${config}-ran`;
  await writeFile(config, `[filter "seen"]\n\tprocess = touch '${mark}'\n`);
  await appendFile(join(repository, ".git", "info", "attributes"), `${pattern} filter=seen\n`);
  return { ran: () => exists(mark) };
}
