import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBoxCommand } from "../../src/cli/commands/box.ts";

export type BoxDeps = Parameters<typeof createBoxCommand>[0];

export interface BoxRunCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: { readonly env: Readonly<Record<string, string | undefined>>; readonly cwd: string; readonly capture: boolean };
}

export interface BoxRan {
  readonly exit: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface BoxAnswer {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** The output of `box-status.sh` for a healthy box at `version`, with `change` replacing whole lines by label. */
export function statusAt(version: string, change: Readonly<Record<string, string>> = {}): string {
  const lines: [string, string][] = [
    ["recipe version", version],
    ["recipe started", version],
    ["firewall", "active"],
    ["node", "v24.11.1"],
    ["bwrap", "bubblewrap 0.13.1"],
    ["userns (bwrap)", "ok"],
    ["ollama (host)", "not reachable"],
    ["openrouter", "200 in 0.31s"],
    ["sudo for dev", "no"],
  ];
  return `${lines.map(([label, value]) => `${label} : ${change[label] ?? value}`).join("\n")}\n`;
}

export const UNREACHABLE: BoxAnswer = { code: 1, stdout: "", stderr: "limactl: instance not found" };

export function healthy(version: string): BoxAnswer {
  return { code: 0, stdout: statusAt(version), stderr: "" };
}

/** Temporary folders made by `freshDir`, removed by `cleanDirs`. */
const dirs: string[] = [];

export async function freshDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

export async function cleanDirs(): Promise<void> {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
}

/** A box folder whose `versions.env` is at `version`. */
export async function boxDirAt(version: number): Promise<string> {
  const dir = await freshDir("fx-box-dir-");
  await writeFile(join(dir, "versions.env"), `# the box recipe\nRECIPE_VERSION=${String(version)}\nPNPM_VERSION=10.0.0\n`);
  return dir;
}

/**
 * Fake ports around `boxDir`. Each call of `box-status.sh` takes the next answer of `statuses` (the last one repeats);
 * `box-up.sh` returns `upCode`, and any other command (`limactl`) returns `otherCode`. Every call is recorded in `calls`.
 */
export function fakeBoxDeps(
  boxDir: string,
  setup: { readonly statuses?: readonly BoxAnswer[]; readonly upCode?: number; readonly otherCode?: number; readonly change?: Partial<BoxDeps> } = {},
) {
  const calls: BoxRunCall[] = [];
  const statuses = setup.statuses ?? [healthy("4")];
  let read = 0;
  const deps: BoxDeps = {
    platform: "darwin",
    env: { PATH: "/usr/bin:/bin", HOME: "/Users/dev" },
    home: "/Users/dev",
    cwd: boxDir,
    boxDir,
    inBox: () => Promise.resolve(false),
    run: (command: string, args: readonly string[], options: BoxRunCall["options"]) => {
      calls.push({ command, args, options });
      if (command.endsWith("host/box-status.sh")) {
        const answer = statuses[Math.min(read, statuses.length - 1)] ?? healthy("4");
        read += 1;
        return Promise.resolve(answer);
      }
      const code = command.endsWith("host/box-up.sh") ? (setup.upCode ?? 0) : (setup.otherCode ?? 0);
      return Promise.resolve({ code, stdout: "", stderr: "" });
    },
    ...setup.change,
  };
  return { deps, calls };
}

export async function runBox(deps: BoxDeps, args: readonly string[], json = false): Promise<BoxRan> {
  let stdout = "";
  let stderr = "";
  const exit = await createBoxCommand(deps).run({
    args,
    json,
    stdout: (text: string) => (stdout += text),
    stderr: (text: string) => (stderr += text),
  });
  return { exit, stdout, stderr };
}

export function boxCodesIn(ran: BoxRan): string[] {
  return [...`${ran.stdout}${ran.stderr}`.matchAll(/\bBOX_[A-Z_]+\b/g)].map((match) => match[0]);
}
