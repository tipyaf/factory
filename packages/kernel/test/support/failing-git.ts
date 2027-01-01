import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";

/** The path of the real `git`. Not looked up with `run`: that helper takes paths, so no caller hands it a shell (CodeQL alert 4). */
export function realGit(): string {
  return execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
}

/**
 * Makes `dir` a folder whose only program is `git`, and that `git` the program itself. In the sandbox of the request check
 * `/usr/bin/git` of macOS, a launcher, cannot keep its cache: it looks for Xcode at each call, which takes seconds.
 */
export async function onlyGit(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  const program = join(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "git");
  await writeFile(join(dir, "git"), `#!/bin/sh\nexec '${program}' "$@"\n`, { mode: 0o755 });
  return dir;
}

/** An environment whose `git` runs the shell command `action` before a call that has the argument `argument`. */
async function gitThat(dir: string, argument: string, action: string): Promise<{ readonly PATH: string }> {
  await mkdir(dir, { recursive: true });
  const script = ["#!/bin/sh", `for item in "$@"; do [ "$item" = "${argument}" ] && ${action}; done`, `exec "${realGit()}" "$@"`, ""].join("\n");
  await writeFile(join(dir, "git"), script, { mode: 0o755 });
  return { PATH: `${dir}${delimiter}${process.env["PATH"] ?? ""}` };
}

/** An environment whose `git` ends with code 128 for a call that has the argument `argument`, and is the real one for any other. */
export async function failingGit(dir: string, argument: string): Promise<{ readonly PATH: string }> {
  return gitThat(dir, argument, "exit 128");
}

/** An environment whose `git` writes `text` in `file` before a call that has the argument `argument`, as a person may at that moment. */
export async function writingGit(dir: string, argument: string, file: string, text: string): Promise<{ readonly PATH: string }> {
  return gitThat(dir, argument, `printf '%s\\n' '${text}' > '${file}'`);
}
