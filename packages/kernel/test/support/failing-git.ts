import { mkdir, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { run } from "./temp-workspace.ts";

/** An environment whose `git` ends with code 128 for a call that has the argument `argument`, and is the real one for any other. */
export async function failingGit(dir: string, argument: string): Promise<{ readonly PATH: string }> {
  await mkdir(dir, { recursive: true });
  const real = (await run("sh", ["-c", "command -v git"], dir)).stdout.trim();
  const script = ["#!/bin/sh", `for item in "$@"; do [ "$item" = "${argument}" ] && exit 128; done`, `exec "${real}" "$@"`, ""].join("\n");
  await writeFile(join(dir, "git"), script, { mode: 0o755 });
  return { PATH: `${dir}${delimiter}${process.env["PATH"] ?? ""}` };
}
