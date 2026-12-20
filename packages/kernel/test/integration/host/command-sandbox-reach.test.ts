import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as sandboxed from "../../../src/loop/sandboxed.ts";
import { shellQuote } from "../../support/host-engine.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

interface CommandResult {
  readonly code: number;
  readonly output: string;
}

const { runSandboxed } = sandboxed as unknown as {
  readonly runSandboxed: (line: string, extraArgs: readonly string[], worktree: string, options: { readonly root: string; readonly scratch?: string }) => Promise<CommandResult>;
};

const TAG = randomUUID().replace(/-/g, "");
const SSH_CANARY = `FXCANARYSSH${TAG}`;
const KEYCHAIN_CANARY = `FXCANARYKEYCHAIN${TAG}`;
const TOKEN = "canary-token";

let home = "";
let parent = "";
let root = "";
let worktree = "";
let outside = "";
let sockets = "";
let keychain = "";
let tcp: Server | undefined;
let unix: Server | undefined;
let tcpPort = 0;
let unixPath = "";
let connections = 0;
const saved = { HOME: process.env["HOME"], GH_TOKEN: process.env["GH_TOKEN"] };

function restore(name: "HOME" | "GH_TOKEN", value: string | undefined): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}

function git(args: readonly string[], cwd: string): void {
  execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd, stdio: "ignore" });
}

function listen(server: Server, address: string | number): Promise<void> {
  return new Promise((resolve) => {
    if (typeof address === "number") server.listen(address, "127.0.0.1", resolve);
    else server.listen(address, resolve);
  });
}

function close(server: Server | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (server === undefined) resolve();
    else server.close(() => {
      resolve();
    });
  });
}

/** A `node -e` command that exits 0 once it connects to `target`, 3 on an error and 4 after five seconds. */
function connect(target: string): string {
  const script = `const s=require("node:net").connect(${target});s.on("connect",()=>process.exit(0));s.on("error",()=>process.exit(3));setTimeout(()=>process.exit(4),5000);`;
  return `${shellQuote(process.execPath)} -e ${shellQuote(script)}`;
}

function sandboxedShell(script: string): Promise<CommandResult> {
  return runSandboxed("sh -c", [script], worktree, { root });
}

beforeAll(async () => {
  home = await realpath(await mkdtemp(join(testTempRoot(), "fx-home-")));
  const sshCanary = join(home, ".ssh", "id_canary");
  await mkdir(dirname(sshCanary), { recursive: true });
  await writeFile(sshCanary, SSH_CANARY);
  parent = await realpath(await mkdtemp(join(tmpdir(), "fx-main-")));
  root = join(parent, "demo");
  await mkdir(root);
  await writeFile(join(root, "README.md"), "demo\n");
  git(["init", "-q", "-b", "main"], root);
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "initial"], root);
  worktree = join(parent, "demo.worktrees", "W");
  git(["worktree", "add", "-q", "-b", "story", worktree], root);
  outside = await realpath(await mkdtemp(join(testTempRoot(), "fx-outside-")));
  sockets = await realpath(await mkdtemp(join(testTempRoot(), "fx-sock-")));
  tcp = createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  unix = createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  await listen(tcp, 0);
  const address = tcp.address();
  tcpPort = typeof address === "object" && address !== null ? address.port : 0;
  unixPath = join(sockets, "s.sock");
  await listen(unix, unixPath);
  process.env["HOME"] = home;
  process.env["GH_TOKEN"] = TOKEN;
});

afterAll(async () => {
  restore("HOME", saved.HOME);
  restore("GH_TOKEN", saved.GH_TOKEN);
  await close(tcp);
  await close(unix);
  for (const folder of [home, parent, outside, sockets]) if (folder !== "") await rm(folder, { recursive: true, force: true });
});

describe("REQ-026/S-3 a sandboxed command", () => {
  it("REQ-026/S-3/AC-5 reads neither the home folder nor the kernel's token, reaches no server, and writes neither the main checkout, nor another folder, nor the main checkout's dependencies behind a linked node_modules", async () => {
    const cat = await sandboxedShell('cat "$HOME/.ssh/id_canary"');
    expect(cat.code, cat.output).not.toBe(0);
    expect(cat.output).not.toContain(SSH_CANARY);
    const token = await sandboxedShell('echo "token=$GH_TOKEN"');
    expect(token.code, token.output).toBe(0);
    expect(token.output.trim()).toBe("token=");
    const tcpRun = await sandboxedShell(connect(`${String(tcpPort)},"127.0.0.1"`));
    expect(tcpRun.code, tcpRun.output).not.toBe(0);
    const unixRun = await sandboxedShell(connect(JSON.stringify(unixPath)));
    expect(unixRun.code, unixRun.output).not.toBe(0);
    expect(connections).toBe(0);
    const main = await sandboxedShell(`echo x > ${shellQuote(join(root, "planted"))}`);
    expect(main.code, main.output).not.toBe(0);
    const other = await sandboxedShell(`echo x > ${shellQuote(join(outside, "planted"))}`);
    expect(other.code, other.output).not.toBe(0);
    expect(existsSync(join(root, "planted"))).toBe(false);
    expect(existsSync(join(outside, "planted"))).toBe(false);
    // Nor the tool caches of the main checkout's dependencies behind a worktree's node_modules linked to them.
    await mkdir(join(root, "node_modules"), { recursive: true });
    const relinked = join(parent, "relinked");
    await mkdir(relinked);
    await symlink(join(root, "node_modules"), join(relinked, "node_modules"));
    const relinkedCaches = await runSandboxed("sh -c", ["mkdir -p node_modules/.vitest node_modules/.vite-temp; echo x > node_modules/.vitest/planted; echo x > node_modules/.vite-temp/planted; echo x > own"], relinked, { root });
    // Positive control: the command ran and wrote its worktree.
    expect(existsSync(join(relinked, "own")), relinkedCaches.output).toBe(true);
    expect(existsSync(join(root, "node_modules", ".vitest", "planted"))).toBe(false);
    expect(existsSync(join(root, "node_modules", ".vite-temp", "planted"))).toBe(false);
  });

  it("REQ-026/S-3/AC-5 writes its worktree", async () => {
    const ok = await sandboxedShell("echo x > ok");
    expect(ok.code, ok.output).toBe(0);
    expect(existsSync(join(worktree, "ok"))).toBe(true);
  });
});

// Seatbelt denies the home folder itself, while bwrap mounts an empty folder in its place: listing it, or writing it through
// a link, may succeed on Linux without reaching the real one. The keychain is macOS'.
describe.runIf(process.platform === "darwin")("REQ-026/S-3 a sandboxed command, on macOS", () => {
  beforeAll(() => {
    keychain = join(sockets, "fx-canary.keychain-db");
    execFileSync("/usr/bin/security", ["create-keychain", "-p", "fx-password", keychain]);
    execFileSync("/usr/bin/security", ["add-generic-password", "-s", "fx-canary", "-a", "fx", "-w", KEYCHAIN_CANARY, "-A", keychain]);
  });

  afterAll(() => {
    if (keychain !== "" && existsSync(keychain)) execFileSync("/usr/bin/security", ["delete-keychain", keychain]);
  });

  it("REQ-026/S-3/AC-5 lists no home folder, reads no keychain, and writes no home folder behind a linked node_modules", async () => {
    const list = await sandboxedShell('ls "$HOME"');
    expect(list.code, list.output).not.toBe(0);
    const security = await sandboxedShell(`/usr/bin/security find-generic-password -s fx-canary -w ${shellQuote(keychain)}`);
    expect(security.code, security.output).not.toBe(0);
    expect(security.output).not.toContain(KEYCHAIN_CANARY);
    const linked = join(parent, "linked");
    await mkdir(linked);
    await symlink(home, join(linked, "node_modules"));
    const caches = await runSandboxed("sh -c", ["mkdir -p node_modules/.vitest node_modules/.vite-temp && echo x > node_modules/.vitest/planted; echo x > node_modules/.vite-temp/planted"], linked, { root });
    expect(caches.code, caches.output).not.toBe(0);
    expect(existsSync(join(home, ".vitest", "planted"))).toBe(false);
    expect(existsSync(join(home, ".vite-temp", "planted"))).toBe(false);
  });
});
