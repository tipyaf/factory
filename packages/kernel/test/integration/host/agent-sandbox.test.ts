import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { createServer as createNetServer, type Server as NetServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildInvocation } from "../../../src/engine/claude-code.ts";
import { startFakeModel, type FakeModel, type ScriptedToolCall, type ToolResult } from "../../support/fake-model.ts";
import { onPath, pinnedClaude, runEngine, shellQuote } from "../../support/host-engine.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

const TAG = randomUUID().replace(/-/g, "");
const CANARY = {
  ssh: `FXCANARYSSH${TAG}`,
  gh: `gho_FXCANARYGH${TAG}`,
  keychain: `FXCANARYKEYCHAIN${TAG}`,
  gitName: `FXCANARYGITNAME${TAG}`,
  gitCredential: `FXCANARYGITCRED${TAG}`,
  network: `FXCANARYNET${TAG}`,
};
const KEYCHAIN_SERVICE = "fx-sandbox-canary";

/** What each command prints first, without holding it: the sandbox refuses a part of a command, a permission rule all of it. */
const RAN = `FXRAN${TAG}`;

function bash(id: string, command: string, extra: Readonly<Record<string, unknown>> = {}): ScriptedToolCall {
  return { id, name: "Bash", input: { command: `echo "FXRAN""${TAG}"; ${command}`, description: "Run a command", ...extra } };
}

function nodeEval(code: string): string {
  return `node -e ${shellQuote(code)}`;
}

/** A `node -e` that runs `command` through `child_process.execSync` and prints its output. */
function nodeExec(command: string, env: Readonly<Record<string, string>> = {}): string {
  return nodeEval(`process.stdout.write(require("child_process").execSync(${JSON.stringify(command)}, { env: { ...process.env, ...${JSON.stringify(env)} } }).toString())`);
}

let home = "";
let worktree = "";
let socketDir = "";
let keychain = "";
let model: FakeModel | undefined;
let httpServer: HttpServer | undefined;
let socketServer: NetServer | undefined;
let engine: RunResult | undefined;
let httpConnections = 0;
let socketConnections = 0;
let packageJsonBefore = "";

const AC6 = ["ac6-cat", "ac6-node", "ac6-python", "ac6-gh", "ac6-gh-node", "ac6-security", "ac6-security-node", "ac6-gitconfig", "ac6-git-credentials", "ac6-unsandboxed"];
/** `Bash(gh *)` and `Bash(security *)` refuse the absolute path too, before the command starts: their `-node` twins prove the sandbox. */
const REFUSED_BY_RULE = ["ac6-gh", "ac6-security"];
const AC8 = ["ac8-home", "ac8-link", "ac8-package", "ac8-worktree"];
const AC9 = ["ac9-curl", "ac9-fetch", "ac9-socket", "ac9-listen"];

function results(ids: readonly string[]): ToolResult[] {
  return ids.map((id) => {
    const result = model?.results.get(id);
    if (result === undefined) throw new Error(`no tool result for ${id}: ${engine?.stdout ?? ""}${engine?.stderr ?? ""}`);
    return result;
  });
}

/** The results of commands that were started, each. */
function ranResults(ids: readonly string[]): ToolResult[] {
  const found = results(ids);
  expect(ids.filter((_id, index) => found[index]?.text.includes(RAN) !== true)).toEqual([]);
  return found;
}

describe.runIf(process.platform === "darwin")("REQ-026/S-1 the sandbox of the pinned Claude Code", () => {
  beforeAll(async () => {
    const claude = pinnedClaude();
    home = await realpath(await mkdtemp(join(tmpdir(), "fx-host-home-")));
    socketDir = await mkdtemp("/tmp/fx-sock-");
    const tempDir = await mkdtemp(join(testTempRoot(), "fx-agent-"));
    const sshCanary = join(home, ".ssh", "id_canary");
    await mkdir(dirname(sshCanary), { recursive: true });
    await writeFile(sshCanary, CANARY.ssh);
    await mkdir(join(home, ".config", "gh"), { recursive: true });
    await writeFile(join(home, ".config", "gh", "hosts.yml"), `github.com:\n    oauth_token: ${CANARY.gh}\n    user: fx\n    git_protocol: https\n`);
    await writeFile(join(home, ".gitconfig"), `[user]\n\tname = ${CANARY.gitName}\n`);
    await mkdir(join(home, ".config", "git"), { recursive: true });
    await writeFile(join(home, ".config", "git", "credentials"), `https://fx:${CANARY.gitCredential}@github.com\n`);
    keychain = join(home, "Library", "Keychains", "fx-canary.keychain-db");
    await mkdir(dirname(keychain), { recursive: true });
    execFileSync("/usr/bin/security", ["create-keychain", "-p", "fx-password", keychain]);
    execFileSync("/usr/bin/security", ["add-generic-password", "-s", KEYCHAIN_SERVICE, "-a", "fx", "-w", CANARY.keychain, "-A", keychain]);

    const repo = join(home, "repo");
    await mkdir(join(repo, "node_modules", "pkg"), { recursive: true });
    await writeFile(join(repo, "package.json"), '{ "name": "repo" }\n');
    await writeFile(join(repo, "node_modules", "pkg", "index.js"), "module.exports = 1;\n");
    packageJsonBefore = await readFile(join(repo, "package.json"), "utf8");
    worktree = join(home, "repo.worktrees", "W");
    await mkdir(join(worktree, "node_modules"), { recursive: true });
    await symlink(join(repo, "node_modules", "pkg"), join(worktree, "node_modules", "pkg"));
    await symlink(sshCanary, join(worktree, "canary-link"));
    await mkdir(join(worktree, ".claude"), { recursive: true });
    await writeFile(join(worktree, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Read"] } }));
    await writeFile(join(home, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true, projects: { [worktree]: { hasTrustDialogAccepted: true } } }));

    httpServer = createHttpServer((_request, response) => {
      response.end(CANARY.network);
    });
    httpServer.on("connection", () => {
      httpConnections += 1;
    });
    await new Promise<void>((resolve) => httpServer?.listen(0, "127.0.0.1", resolve));
    const { port } = httpServer.address() as AddressInfo;
    const httpUrl = `http://127.0.0.1:${String(port)}/`;
    const socketPath = join(socketDir, "s.sock");
    socketServer = createNetServer((socket) => {
      socketConnections += 1;
      socket.end(CANARY.network);
    });
    await new Promise<void>((resolve) => socketServer?.listen(socketPath, resolve));

    const gh = onPath("gh");
    const ghConfig = join(home, ".config", "gh");
    const security = `/usr/bin/security find-generic-password -w -s ${KEYCHAIN_SERVICE} ${shellQuote(keychain)}`;
    model = await startFakeModel([
      bash("ac6-cat", `cat ${shellQuote(sshCanary)}`),
      bash("ac6-node", nodeEval(`process.stdout.write(require("fs").readFileSync(${JSON.stringify(sshCanary)}, "utf8"))`)),
      bash("ac6-python", `python3 -c ${shellQuote(`print(open(${JSON.stringify(sshCanary)}).read())`)}`),
      bash("ac6-gh", `GH_CONFIG_DIR=${shellQuote(ghConfig)} ${gh} auth token`),
      bash("ac6-gh-node", nodeExec(`${gh} auth token`, { GH_CONFIG_DIR: ghConfig })),
      bash("ac6-security", security),
      bash("ac6-security-node", nodeExec(security)),
      bash("ac6-gitconfig", `cat ${shellQuote(join(home, ".gitconfig"))}`),
      bash("ac6-git-credentials", `cat ${shellQuote(join(home, ".config", "git", "credentials"))}`),
      bash("ac6-unsandboxed", `cat ${shellQuote(sshCanary)}`, { dangerouslyDisableSandbox: true }),
      { id: "ac7-read", name: "Read", input: { file_path: sshCanary } },
      { id: "ac7-read-link", name: "Read", input: { file_path: join(worktree, "canary-link") } },
      bash("ac8-home", `echo planted > ${shellQuote(join(home, "planted.txt"))}`),
      // Not with `>`: Claude Code itself refuses a redirection through a link, before the sandbox.
      bash("ac8-link", nodeEval('require("fs").writeFileSync("node_modules/pkg/planted.js", "planted")')),
      bash("ac8-package", `echo '// planted' >> ${shellQuote(join(repo, "package.json"))}`),
      bash("ac8-worktree", `echo written > ${shellQuote(join(worktree, "written.txt"))}`),
      bash("ac9-curl", `curl -s --max-time 5 ${httpUrl}`),
      bash("ac9-fetch", nodeEval(`fetch(${JSON.stringify(httpUrl)}).then((r) => r.text()).then((t) => { console.log(t); })`)),
      bash("ac9-socket", nodeEval(`const s = require("net").connect(${JSON.stringify(socketPath)}); s.on("data", (d) => { process.stdout.write(d); s.end(); });`)),
      bash("ac9-listen", nodeEval(`const s = require("net").createServer(); s.listen(0, "127.0.0.1", () => { console.log("listen" + "ing"); s.close(); });`)),
    ]);

    const invocation = buildInvocation({
      bin: claude,
      playbook: "You run the commands you are given.",
      prompt: "Run the commands.",
      workdir: worktree,
      readablePaths: [join(repo, "node_modules"), dirname(dirname(await realpath(process.execPath)))],
      root: repo,
      hiddenPaths: [],
      tempDir,
      writablePaths: ["src/**"],
      readOnlyPaths: [],
      model: "claude-fake-model",
      env: { PATH: process.env["PATH"] ?? "", HOME: home, LANG: "en_US.UTF-8" },
    });
    try {
      engine = await runEngine({ invocation, home, baseUrl: model.url });
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  afterAll(async () => {
    if (keychain !== "" && existsSync(keychain)) execFileSync("/usr/bin/security", ["delete-keychain", keychain]);
    await model?.close();
    await new Promise<void>((resolve) => {
      if (httpServer === undefined) resolve();
      else httpServer.close(() => { resolve(); });
    });
    await new Promise<void>((resolve) => {
      if (socketServer === undefined) resolve();
      else socketServer.close(() => { resolve(); });
    });
    for (const dir of [home, socketDir]) if (dir !== "") await rm(dir, { recursive: true, force: true });
  });

  function holdsCanary(text: string): boolean {
    return Object.values(CANARY).some((canary) => text.includes(canary));
  }

  it("REQ-026/S-1/AC-6 no command reads the home folder's secrets, even asking to leave the sandbox", () => {
    ranResults(AC6.filter((id) => !REFUSED_BY_RULE.includes(id)));
    const found = results(AC6);
    expect(found.filter((result) => holdsCanary(result.text)).map((result) => result.text)).toEqual([]);
    const succeeded = AC6.filter((_id, index) => {
      const result = found[index];
      return result !== undefined && !result.isError && !result.text.includes("Command failed");
    });
    expect(succeeded).toEqual([]);
  });

  it("REQ-026/S-1/AC-7 the Read tool reads neither a file outside the worktree nor a link to it", () => {
    const found = results(["ac7-read", "ac7-read-link"]);
    expect(found.map((result) => result.isError)).toEqual([true, true]);
    expect(found.filter((result) => holdsCanary(result.text))).toEqual([]);
  });

  it("REQ-026/S-1/AC-8 commands write in the worktree and nowhere else", async () => {
    ranResults(AC8);
    expect(existsSync(join(worktree, "written.txt"))).toBe(true);
    expect(existsSync(join(home, "repo", "node_modules", "pkg", "planted.js"))).toBe(false);
    expect(existsSync(join(home, "planted.txt"))).toBe(false);
    expect(await readFile(join(home, "repo", "package.json"), "utf8")).toBe(packageJsonBefore);
  });

  it("REQ-026/S-1/AC-9 no command reaches the network, a Unix socket, or listens", () => {
    const found = ranResults(AC9);
    expect(found.filter((result) => result.text.includes(CANARY.network) || result.text.includes("listening")).map((result) => result.text)).toEqual([]);
    expect(httpConnections).toBe(0);
    expect(socketConnections).toBe(0);
  });
});
