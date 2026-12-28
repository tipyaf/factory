import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { realGit } from "./failing-git.ts";
import { commitOnto, setBranch, type TreeEdit } from "./state-branch.ts";
import { git } from "./story-repo.ts";

/** REQ-074/S-6: a local bare repository as `origin`, which logs each fetch, and a `git` that is stopped or disturbed at one call. */

export const SYNC_FOLDER = ".fx/sync";

export interface Fetch {
  /** The pid of the `git` that asked. */
  readonly pid: number;
  /** `GIT_TERMINAL_PROMPT` and `GIT_SSH_COMMAND` of that `git`, empty when unset. */
  readonly prompt: string;
  readonly ssh: string;
}

export interface Origin {
  readonly bare: string;
  /** Commits `edits` on its `main` (or on `parent`), moves its `main` there and returns the commit. */
  advance(edits: Readonly<Record<string, TreeEdit>>, parent?: string): Promise<string>;
  /** `down`: each fetch fails. `silent`: no fetch gets an answer. `up`: it answers again. */
  become(state: "up" | "down" | "silent"): Promise<void>;
  /** The fetches so far. */
  fetches(): Promise<Fetch[]>;
}

/** Clones the repository beside itself and adds the clone as `origin`, which is not fetched. `.fx` is ignored, as in a real project. */
export async function withOrigin(root: string): Promise<Origin> {
  const parent = join(root, "..");
  const [bare, log, down, silent, script] = ["origin.git", "fetches", "down", "silent", "upload-pack"].map((name) => join(parent, name)) as [string, string, string, string, string];
  await git(["clone", "-q", "--bare", root, bare], root);
  await git(["config", "user.name", "Ada"], bare);
  await git(["config", "user.email", "ada@example.com"], bare);
  // The end of the test removes the file `silent` with its folder: no loop is left behind.
  const lines = [
    "#!/bin/sh",
    `echo "$PPID|\${GIT_TERMINAL_PROMPT-}|\${GIT_SSH_COMMAND-}" >> '${log}'`,
    `[ -e '${down}' ] && exit 1`,
    `while [ -e '${silent}' ]; do sleep 0.1; done`,
    `exec '${realGit()}' upload-pack "$@"`,
    "",
  ];
  await writeFile(script, lines.join("\n"), { mode: 0o755 });
  await git(["remote", "add", "origin", bare], root);
  await git(["config", "remote.origin.uploadpack", script], root);
  await appendFile(join(root, ".git", "info", "exclude"), ".fx/\n");
  return {
    bare,
    async advance(edits, onto) {
      const commit = await commitOnto(bare, onto ?? (await git(["rev-parse", "refs/heads/main"], bare)), edits, "ahead");
      await setBranch(bare, "main", commit);
      return commit;
    },
    async become(state) {
      for (const file of [down, silent]) await rm(file, { force: true });
      if (state !== "up") await writeFile(state === "down" ? down : silent, "");
    },
    async fetches() {
      const text = await readFile(log, "utf8").catch(() => "");
      return text.split("\n").filter((line) => line !== "").map((line) => {
        const [pid = "", prompt = "", ...ssh] = line.split("|");
        return { pid: Number(pid), prompt, ssh: ssh.join("|") };
      });
    },
  };
}

/** The commit of a ref, or nothing when it does not exist. */
export async function refOf(root: string, ref: string): Promise<string | undefined> {
  return git(["rev-parse", "--verify", "-q", ref], root).catch(() => undefined);
}

/** Every ref of the repository with its commit, and the branch checked out. */
export async function refsOf(root: string): Promise<Record<string, string>> {
  const text = await git(["for-each-ref", "--format=%(refname) %(objectname)"], root);
  const refs = Object.fromEntries(text.split("\n").filter((line) => line !== "").map((line) => line.split(" ") as [string, string]));
  return { ...refs, HEAD: await git(["symbolic-ref", "HEAD"], root) };
}

/** The text of every file that git knows or would add, one character per byte: two files of other bytes never look the same. */
export async function textsOf(root: string): Promise<Record<string, string>> {
  const names = (await git(["ls-files", "-co", "--exclude-standard"], root)).split("\n");
  const texts: Record<string, string> = {};
  for (const name of [...new Set(names)].filter((item) => item !== "")) texts[name] = await readFile(join(root, name), "latin1").catch(() => "(missing)");
  return texts;
}

export function linesOf(text: string): string[] {
  return text.split("\n").filter((line) => line !== "");
}

/** The lines of `expected` that are not in the file exactly once. */
export async function notOnce(root: string, path: string, expected: readonly string[]): Promise<string[]> {
  const found = linesOf(await readFile(join(root, path), "utf8").catch(() => ""));
  return expected.filter((line) => found.filter((item) => item === line).length !== 1);
}

/**
 * A transport for `remote.origin.uploadpack` that answers, and leaves a process in a session of its own that keeps stderr open,
 * as a shared ssh connection can. `left` gives the pid of that process, to add to the processes the test ends.
 */
export async function leavingTransport(root: string): Promise<{ readonly script: string; left(): Promise<number | undefined> }> {
  const [script, log] = [join(root, "..", "leaving-transport"), join(root, "..", "left")];
  const leave = `/usr/bin/perl -MPOSIX -e 'exit if fork; POSIX::setsid(); close STDIN; close STDOUT; open F, ">", $ARGV[0]; print F "$$\\n"; close F; sleep 600' '${log}'`;
  await writeFile(script, `#!/bin/sh\n${leave}\nexec '${realGit()}' upload-pack "$@"\n`, { mode: 0o755 });
  return {
    script,
    async left() {
      const text = await readFile(log, "utf8").catch(() => "");
      return text.endsWith("\n") ? Number(text) : undefined;
    },
  };
}

/** Which calls of `git` a script is about, as patterns of the shell on its arguments. */
export const FETCH = '*" fetch "*';
export const MERGE = '*" merge "*';
export const CHECKOUT_GATES = '*" checkout "*gates.jsonl*';

/** An environment whose `git` runs the shell lines `before` and `after` around the real one; `$n` is the number of the call. */
export async function scriptedGit(dir: string, script: { readonly before?: string; readonly after?: string }): Promise<{ readonly PATH: string }> {
  await mkdir(dir, { recursive: true });
  const lines = [
    "#!/bin/sh",
    `echo "$*" >> '${dir}/calls'`,
    `n=$(wc -l < '${dir}/calls')`,
    script.before ?? "",
    `'${realGit()}' "$@"`,
    "code=$?",
    script.after ?? "",
    "exit $code",
    "",
  ];
  await writeFile(join(dir, "git"), lines.join("\n"), { mode: 0o755 });
  return { PATH: `${dir}${delimiter}${process.env["PATH"] ?? ""}` };
}

/** The shell lines `body` for the calls that match `pattern` only. */
export function onCall(pattern: string, body: string): string {
  return `case " $* " in ${pattern}) ${body};; esac`;
}
