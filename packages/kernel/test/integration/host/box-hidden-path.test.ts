import { execFileSync, spawn } from "node:child_process";
import { constants } from "node:fs";
import { chmod, mkdir, mkdtemp, open, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { createSocket } from "node:dgram";
import { createServer, connect, type Server, type Socket } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BRIDGE_SCRIPT, installArgv } from "../../../src/check/box-install.ts";
import { startRegistryProxy } from "../../../src/loop/box-install.ts";
import { runSandboxed } from "../../../src/loop/sandboxed.ts";

const HOST = "c/test/integration/host";
const KEPT = "export const kept = 1;\n";
const PROJECT = [
  "format: 1",
  "project:",
  "  id: demo",
  "  autonomy_level: L0",
  "  repositories:",
  "    - { url: TO_BE_SET, main_branch: main }",
  "components:",
  "  c:",
  "    path: c",
  "    stack_profile: profiles/node-ts.yaml",
  "story_loop:",
  "  max_green_runs: 3",
  "",
].join("\n");

let parent = "";

function git(args: readonly string[], cwd: string): string {
  return execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd, encoding: "utf8" });
}

/** A fresh folder under os.tmpdir()'s real path (the Linux sandbox binds only paths it is given). */
async function fresh(name: string): Promise<string> {
  const path = join(parent, name);
  await mkdir(path, { recursive: true });
  return path;
}

/** A repository that is root and worktree at once, as in the box, with one commit. */
async function repository(name: string, files: Readonly<Record<string, string>>): Promise<string> {
  const root = await fresh(name);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  git(["init", "-q", "-b", "main"], root);
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "initial"], root);
  return root;
}

/** A reader blocked on a FIFO holds a thread of Node's pool: give it the end of the file. After the code no reader exists and the open fails with ENXIO. */
async function unblock(fifo: string): Promise<void> {
  try {
    const handle = await open(fifo, constants.O_WRONLY | constants.O_NONBLOCK);
    await handle.close();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENXIO") throw error;
  }
}

beforeAll(async () => {
  parent = await realpath(await mkdtemp(join(await realpath(tmpdir()), "fx-box-hidden-")));
});

afterAll(async () => {
  if (parent !== "") await rm(parent, { recursive: true, force: true });
});

describe.runIf(process.platform === "linux")("REQ-048/S-3 hidden paths and no-git runs in the Linux command sandbox", () => {
  it("REQ-048/S-3/AC-1 a hidden folder is empty inside the command sandbox, a readable one is not", async () => {
    const dir = await fresh("d");
    await writeFile(join(dir, "f"), "hidden-canary");
    const tree = await repository("w", { "a.txt": "a\n" });
    const shown = await runSandboxed(`cat ${dir}/f`, [], tree, { root: tree, readable: [dir] });
    expect(shown.code, shown.output).toBe(0);
    expect(shown.output).toContain("hidden-canary");
    const hidden = await runSandboxed(`cat ${dir}/f`, [], tree, { root: tree, readable: [dir], hidden: [dir] });
    expect(hidden.code, hidden.output).not.toBe(0);
    expect(hidden.output).not.toContain("hidden-canary");
    const listing = await runSandboxed(`ls -A ${dir}`, [], tree, { root: tree, readable: [dir], hidden: [dir] });
    expect(listing.code, listing.output).toBe(0);
    expect(listing.output.trim()).toBe("");
  }, 60_000);

  it("REQ-048/S-3/AC-3 with noGit no git command runs, the filters, monitor and hooks of the folder never run, and no restore happens", async () => {
    const markers = await fresh("markers");
    const marker = join(markers, "M");
    const script = async (name: string): Promise<string> => {
      const path = join(markers, name);
      await writeFile(path, `#!/bin/sh\ntouch ${marker}\nexit 1\n`);
      await chmod(path, 0o755);
      return path;
    };
    const root = await repository("r", {
      ".factory/project.yaml": PROJECT,
      ".factory/profiles/node-ts.yaml": 'format: 1\nrunners:\n  unit: { command: "pnpm vitest run {files}" }\n',
      [`${HOST}/a.test.ts`]: KEPT,
      "c/src/index.ts": "export const c = 1;\n",
      ".gitattributes": "* filter=x\n",
    });
    const hooksPath = join(markers, "hooks");
    await mkdir(hooksPath);
    await writeFile(join(hooksPath, "post-checkout"), `#!/bin/sh\ntouch ${marker}\n`);
    await chmod(join(hooksPath, "post-checkout"), 0o755);
    await writeFile(join(root, ".git/hooks/post-checkout"), `#!/bin/sh\ntouch ${marker}\n`);
    await chmod(join(root, ".git/hooks/post-checkout"), 0o755);
    git(["config", "core.fsmonitor", await script("fsmonitor")], root);
    git(["config", "filter.x.smudge", await script("smudge")], root);
    git(["config", "core.hooksPath", hooksPath], root);
    const fakeBin = await fresh("bin");
    await writeFile(join(fakeBin, "git"), `#!/bin/sh\ntouch ${marker}\nexit 1\n`);
    await chmod(join(fakeBin, "git"), 0o755);
    const projectText = await readFile(join(root, ".factory/project.yaml"), "utf8");
    const path = process.env["PATH"];
    process.env["PATH"] = `${fakeBin}:${path ?? ""}`;
    try {
      const result = await runSandboxed("sh -c", ["mv c/test c/test-old; exit 0"], root, { root, noGit: true, projectText });
      expect(result.code, result.output).toBe(126);
      expect(result.output).toMatch(new RegExp(`ENGINE_SANDBOX_PROTECTED_CHANGED[^\\n]*${HOST}`));
      await expect(readFile(marker)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(readFile(join(root, HOST, "a.test.ts"))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      if (path === undefined) delete process.env["PATH"];
      else process.env["PATH"] = path;
    }
  }, 60_000);
});

describe("REQ-048/S-3 the project file is never opened with noGit", () => {
  it("REQ-048/S-3/AC-4 a FIFO in place of the project file does not block a noGit run that is given the project text", async () => {
    const root = await repository("fifo", { ".factory/project.yaml": PROJECT, "a.txt": "a\n" });
    const fifo = join(root, ".factory/project.yaml");
    await rm(fifo);
    execFileSync("mkfifo", [fifo]);
    const run = runSandboxed("true", [], root, { root, noGit: true, projectText: "" });
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<"late">((resolve) => {
      timer = setTimeout(() => { resolve("late"); }, 5000);
    });
    try {
      const outcome = await Promise.race([run, limit]);
      expect(outcome).not.toBe("late");
      if (outcome !== "late") expect(outcome.code, outcome.output).toBe(0);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      await unblock(fifo);
    }
  }, 60_000);
});

interface Probe {
  readonly code: number;
  readonly stdout: string;
  readonly output: string;
}

/** Listens on a loopback port and answers every client from `onData`; `count` is the number of connections it saw. */
async function listen(onData: (data: string, socket: Socket) => void): Promise<{ server: Server; port: number; count: () => number }> {
  let seen = 0;
  const server = createServer((socket) => {
    seen += 1;
    socket.on("error", () => undefined);
    socket.on("data", (chunk) => { onData(chunk.toString("utf8"), socket); });
  });
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return { server, port: address.port, count: () => seen };
}

/** Runs the exact install argv up to its bridge, then `/bin/sh -c <probe>`, with the argv's own env and nothing else. */
function probe(input: Parameters<typeof installArgv>[0], hidden: readonly string[], script: string, cwd: string): Promise<Probe> {
  const built = installArgv(input, hidden);
  if ("problems" in built) throw new Error(JSON.stringify(built.problems));
  const bridge = built.argv.indexOf(BRIDGE_SCRIPT);
  if (bridge < 0) throw new Error("no BRIDGE_SCRIPT item in argv");
  const argv = [...built.argv.slice(0, bridge + 1), "/bin/sh", "-c", script];
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0] as string, argv.slice(1), { cwd, env: built.env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); output += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });
    child.on("error", reject);
    child.on("close", (code) => { resolve({ code: code ?? 1, stdout, output }); });
  });
}

describe.runIf(process.platform === "linux")("REQ-048/S-4 inside the real install sandbox", () => {
  it("REQ-048/S-4/AC-4 only the proxy leads out, the hidden folder and home are empty, and only work and store take a write", async () => {
    const t = await fresh("s4");
    for (const name of ["w", "s", "p"]) await mkdir(join(t, name));
    const v = await mkdtemp(join(await realpath(homedir()), ".fx-box-install-"));
    const upstream = await listen((data, socket) => { if (data.includes("ping")) socket.write("pong"); });
    const other = await listen(() => undefined);
    const datagrams = createSocket("udp4");
    let received = 0;
    datagrams.on("message", () => { received += 1; });
    await new Promise<void>((resolve) => { datagrams.bind(0, "127.0.0.1", resolve); });
    const udpPort = datagrams.address().port;
    const socket = join(t, "p", "registry.sock");
    const proxy = await startRegistryProxy(socket, () => connect({ host: "127.0.0.1", port: upstream.port }));
    try {
      await mkdir(join(v, "home"));
      await mkdir(join(v, "hidden"));
      await writeFile(join(v, "home", "h"), "h");
      await writeFile(join(v, "hidden", "f"), "hidden-canary");
      const input = { pnpm: "/bin/sh", work: join(t, "w"), store: join(t, "s"), home: join(v, "home"), socket };
      const hidden = [join(v, "hidden")];
      const built = installArgv(input, hidden);
      if ("problems" in built) throw new Error(JSON.stringify(built.problems));
      expect(built.argv).toContain("--unshare-all");
      expect(built.argv.join(" ")).toContain("--cap-drop ALL");
      expect(built.argv).not.toContain("--share-net");

      const via = await probe(input, hidden, "{ printf 'CONNECT registry.npmjs.org:443 HTTP/1.1\\r\\n\\r\\n'; /usr/bin/sleep 0.3; printf ping; /usr/bin/sleep 1; } | /usr/bin/socat -t 2 - TCP:127.0.0.1:3128", t);
      expect(via.output).toContain("200 Connection Established");
      expect(via.output).toContain("pong");

      const direct = await probe(input, hidden, `echo x | /usr/bin/socat -u - TCP:127.0.0.1:${String(other.port)}`, t);
      expect(direct.code, direct.output).not.toBe(0);
      expect(other.count()).toBe(0);

      const secret = await probe(input, hidden, `cat ${join(v, "hidden", "f")}`, t);
      expect(secret.code, secret.output).not.toBe(0);
      expect(secret.output).not.toContain("hidden-canary");

      const listing = await probe(input, hidden, `ls -A ${join(v, "home")}; echo ==; ls -A /run`, t);
      expect(listing.code, listing.output).toBe(0);
      const [home = "", run = ""] = listing.stdout.split("==\n");
      expect(home.trim()).toBe("");
      expect(run.trim()).toBe("factory-box");

      const open = await probe(input, [], `cat ${join(v, "hidden", "f")}`, t);
      expect(open.code, open.output).toBe(0);
      expect(open.output).toContain("hidden-canary");

      const env = await probe(input, hidden, "printenv HTTPS_PROXY HTTP_PROXY", t);
      expect(env.stdout).toBe("http://127.0.0.1:3128\nhttp://127.0.0.1:3128\n");

      // (h) the root is read-only: only <work> and <store> take a write (a failed redirection of a plain `echo` does not end `sh`).
      const writes = await probe(
        input,
        hidden,
        `for f in ${join(v, "w-probe")} /usr/w-probe ${join(t, "w", "ok")} ${join(t, "s", "ok")}; do if ( echo x > "$f" ) 2>/dev/null; then echo allowed; else echo denied; fi; done`,
        t,
      );
      expect(writes.stdout).toBe("denied\ndenied\nallowed\nallowed\n");
      await expect(stat(join(v, "w-probe"))).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readFile(join(t, "w", "ok"), "utf8")).toBe("x\n");
      expect(await readFile(join(t, "s", "ok"), "utf8")).toBe("x\n");

      await probe(input, hidden, `echo x | /usr/bin/socat -u - UDP:127.0.0.1:${String(udpPort)}`, t);
      await new Promise<void>((resolve) => { setTimeout(resolve, 500); });
      expect(received).toBe(0);
    } finally {
      await proxy.close();
      datagrams.close();
      for (const listener of [upstream, other]) await new Promise<void>((resolve) => { listener.server.close(() => { resolve(); }); });
      await rm(v, { recursive: true, force: true });
    }
  }, 120_000);
});
