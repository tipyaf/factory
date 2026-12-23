/** A sandboxed command of a story cannot reach the API's socket (REQ-060, ruling H4), on macOS and on Linux. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runSandboxed } from "@factory/kernel/src/loop/sandboxed.ts";
import { git, write } from "../../support/import-home.ts";
import { importedHome, startServer, stopServer, type Served } from "../../support/served.ts";

const PROJECT = "format: 1\nproject:\n  id: demo\n  autonomy_level: L0\n  repositories:\n    - { url: TO_BE_SET, main_branch: main }\ncomponents:\n  c:\n    path: c\n    stack_profile: profiles/node-ts.yaml\nstory_loop:\n  max_green_runs: 3\n";
const PROFILE = 'format: 1\nrunners:\n  unit: { command: "pnpm vitest run {files}" }\n';

const folders: string[] = [];
let served: Served | null = null;

afterEach(async () => {
  if (served !== null) await stopServer(served, "SIGTERM");
  served = null;
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A program that asks the socket for a route: it prints ANSWERED, or REFUSED with the system's error code. */
function client(socket: string): string {
  const ask = `require("node:http").get({ socketPath: ${JSON.stringify(socket)}, path: "/api/status" }, (r) => { console.log("ANSWERED " + r.statusCode); process.exit(0); })`;
  return `${ask}.on("error", (e) => { console.log("REFUSED " + e.code); process.exit(0); })`;
}

describe("the API's socket and the command sandbox", () => {
  it("answers a process of the user, and no command in a story's sandbox", async () => {
    const { home } = await importedHome();
    const parent = realpathSync(mkdtempSync(join(tmpdir(), "core-box-")));
    folders.push(home, parent);
    served = await startServer(home);
    const root = join(parent, "demo");
    write(root, ".factory/project.yaml", PROJECT);
    write(root, ".factory/profiles/node-ts.yaml", PROFILE);
    write(root, "c/src/index.ts", "export const c = 1;\n");
    git(root, "init", "--quiet", "--initial-branch=main");
    git(root, "add", "--all");
    git(root, "commit", "--quiet", "--no-verify", "--message", "initial");
    const tree = join(parent, "demo.worktrees", "s");
    git(root, "worktree", "add", "--quiet", "-b", "s", tree);
    write(tree, "ask.cjs", client(served.socket));

    expect(execFileSync(process.execPath, [join(tree, "ask.cjs")], { encoding: "utf8" })).toBe("ANSWERED 200\n");
    const boxed = await runSandboxed(process.execPath, [join(realpathSync(tree), "ask.cjs")], realpathSync(tree), { root });
    expect(boxed.output).toMatch(/REFUSED (EPERM|EACCES|ENOENT)/);
    expect(boxed.output).not.toContain("ANSWERED");
  });
});
