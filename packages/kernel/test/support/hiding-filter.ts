import { appendFile, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { exists } from "./schedule-lease.ts";
import { git } from "./story-repo.ts";

/** REQ-080: a `clean` filter of a repository that writes each tab as a space, and leaves a mark when it runs. */

/** Writes a file whose name is not UTF-8 and returns that name; undefined where the file system refuses such a name. */
export async function latin1File(folder: string, content: string): Promise<Buffer | undefined> {
  const name = Buffer.from("caf\xe9.txt", "latin1");
  try {
    await writeFile(Buffer.concat([Buffer.from(`${folder}/`), name]), content);
  } catch (error) {
    // APFS answers EILSEQ; inside the command sandbox of macOS the same refusal is EPERM.
    const { code } = error as NodeJS.ErrnoException;
    if (code === "EILSEQ" || (code === "EPERM" && process.platform === "darwin")) return undefined;
    throw error;
  }
  return name;
}

export interface HidingFilter {
  /** Whether the filter ran since the mark was last taken away. */
  readonly ran: () => Promise<boolean>;
  /** Turns the first space of `file` of `folder` into a tab, which the filter hides, dates it `at`, and returns the new content. */
  readonly edit: (folder: string, file: string | Buffer, at?: Date) => Promise<string>;
  /** A plain `git status`, as a person runs it: it stores the new state of the file in the index, and answers clean. */
  readonly plainStatus: (folder: string) => Promise<void>;
  /** Takes the filter and its attribute away, as a person who stopped using it. */
  readonly unset: () => Promise<void>;
}

/** Sets the filter `name` in the configuration of `repository`, on the files `pattern` of its `info/attributes`. */
export async function hidingFilter(repository: string, pattern: string | Buffer, name = "hide"): Promise<HidingFilter> {
  const mark = join(repository, "..", `hide-ran-${String(process.hrtime.bigint())}`);
  const attributes = join(repository, ".git", "info", "attributes");
  await git(["config", `filter.${name}.clean`, `touch '${mark}'; tr '\\t' ' '`], repository);
  await appendFile(attributes, Buffer.concat([Buffer.from(pattern), Buffer.from(` filter=${name}\n`)]));
  return {
    ran: () => exists(mark),
    async edit(folder, file, at = new Date("2026-01-01T00:00:00Z")) {
      const path = Buffer.concat([Buffer.from(`${folder}/`), Buffer.from(file)]);
      // The same size as before, or git reports the file without reading it.
      const text = await readFile(path, "utf8");
      if (!text.includes(" ")) throw new Error(`${String(file)} has no space to edit`);
      await writeFile(path, text.replace(" ", "\t"));
      // An old date: git trusts the stored state of a file only when the index is newer than the file.
      await utimes(path, at, at);
      return readFile(path, "utf8");
    },
    async plainStatus(folder) {
      const shown = await git(["status", "--porcelain"], folder);
      if (shown !== "" || !(await exists(mark))) throw new Error(`the filter does not hide the edit: ${shown}`);
      await rm(mark);
    },
    async unset() {
      await git(["config", "--remove-section", `filter.${name}`], repository);
      await rm(attributes);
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
