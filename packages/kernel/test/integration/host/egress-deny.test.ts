import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runSandboxed } from "../../../src/loop/sandboxed.ts";

let parent = "";
let root = "";
let worktree = "";
let server: Server | undefined;
let port = 0;
let connections = 0;

function git(args: readonly string[], cwd: string): void {
  execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd, stdio: "ignore" });
}

/** A `node -e` client that prints `client-started`, then `connected` or the connect error's code, with a 3 s limit. */
function client(): string {
  return [
    'console.log("client-started");',
    `const s=require("node:net").connect({host:"127.0.0.1",port:${String(port)}});`,
    's.on("connect",()=>{console.log("connected");s.destroy();process.exit(0);});',
    's.on("error",(e)=>{console.log("connect-error "+e.code);process.exit(0);});',
    'setTimeout(()=>{console.log("connect-timeout");process.exit(0);},3000);',
  ].join("");
}

describe.runIf(process.platform === "linux")("REQ-045/S-3 egress is denied on Linux", () => {
  beforeAll(async () => {
    parent = await realpath(await mkdtemp(join(await realpath(tmpdir()), "fx-egress-")));
    root = join(parent, "demo");
    await mkdir(join(root, ".factory"), { recursive: true });
    await writeFile(join(root, ".factory/project.yaml"), "format: 1\nproject:\n  id: demo\n  autonomy_level: L0\n  repositories:\n    - { url: TO_BE_SET, main_branch: main }\ncomponents:\n  c:\n    path: c\n    stack_profile: profiles/node-ts.yaml\n");
    await writeFile(join(root, "README.md"), "demo\n");
    git(["init", "-q", "-b", "main"], root);
    git(["add", "-A"], root);
    git(["commit", "-q", "-m", "initial"], root);
    worktree = join(parent, "demo.worktrees", "W");
    git(["worktree", "add", "-q", "-b", "story", worktree], root);
    worktree = await realpath(worktree);
    server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      if (server === undefined) resolve();
      else server.close(() => { resolve(); });
    });
    if (parent !== "") await rm(parent, { recursive: true, force: true });
  });

  it("REQ-045/S-3/AC-6 a sandboxed client runs but cannot reach a loopback server of the host, while an unsandboxed one can", async () => {
    const control = spawnSync(process.execPath, ["-e", client()], { encoding: "utf8", timeout: 10_000 });
    expect(control.stdout, control.stderr).toContain("connected");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(connections).toBe(1);
    const result = await runSandboxed(`${process.execPath} -e`, [client()], worktree, { root });
    expect(result.code, result.output).not.toBe(126);
    expect(result.output).not.toContain("ENGINE_SANDBOX_");
    expect(result.output).toContain("client-started");
    expect(result.output).toMatch(/ECONNREFUSED|ENETUNREACH/);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(connections).toBe(1);
  }, 60_000);
});
