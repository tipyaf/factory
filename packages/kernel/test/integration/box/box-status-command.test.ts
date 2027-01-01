import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createBoxCommand } from "../../../src/cli/commands/box.ts";
import { boxHostRun } from "../../../src/loop/box-host.ts";

type Deps = Parameters<typeof createBoxCommand>[0];

interface RunCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: { readonly env: Readonly<Record<string, string | undefined>>; readonly cwd: string; readonly capture: boolean };
}

interface Ran {
  readonly exit: number;
  readonly stdout: string;
  readonly stderr: string;
}

const HEALTHY_AT = (version: string): string =>
  [
    `recipe version : ${version}`,
    `recipe started : ${version}`,
    "firewall       : active",
    "node           : v24.11.1",
    "bwrap          : bubblewrap 0.13.1",
    "userns (bwrap) : ok",
    "ollama (host) : not reachable",
    "openrouter     : 200 in 0.31s",
    "sudo for dev   : no",
    "",
  ].join("\n");

const dirs: string[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function freshDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

/** A box folder whose `versions.env` is at `version`. */
async function boxDirAt(version: number): Promise<string> {
  const dir = await freshDir("fx-box-dir-");
  await writeFile(join(dir, "versions.env"), `# the box recipe\nRECIPE_VERSION=${String(version)}\nPNPM_VERSION=10.0.0\n`);
  return dir;
}

/** Fake ports around `boxDir`; `answer` is what `run` returns, and every call is recorded in `calls`. */
function fakeDeps(boxDir: string, change: Partial<Deps> = {}, answer = { code: 0, stdout: HEALTHY_AT("4"), stderr: "" }) {
  const calls: RunCall[] = [];
  const deps: Deps = {
    platform: "darwin",
    env: { PATH: "/usr/bin:/bin", HOME: "/Users/dev" },
    home: "/Users/dev",
    cwd: boxDir,
    boxDir,
    inBox: () => Promise.resolve(false),
    run: (command: string, args: readonly string[], options: RunCall["options"]) => {
      calls.push({ command, args, options });
      return Promise.resolve(answer);
    },
    ...change,
  };
  return { deps, calls };
}

async function runStatus(deps: Deps, args: readonly string[]): Promise<Ran> {
  let stdout = "";
  let stderr = "";
  const exit = await createBoxCommand(deps).run({
    args,
    json: false,
    stdout: (text: string) => (stdout += text),
    stderr: (text: string) => (stderr += text),
  });
  return { exit, stdout, stderr };
}

function codesIn(ran: Ran): string[] {
  return [...`${ran.stdout}${ran.stderr}`.matchAll(/\bBOX_[A-Z_]+\b/g)].map((match) => match[0]);
}

describe("fx box status with fake ports", () => {
  it("REQ-051/S-1/AC-3 refuses an agent run, a box, another platform and a bad box name before any process", async () => {
    const boxDir = await boxDirAt(4);
    const cases: [Partial<Deps>, string][] = [
      [{ env: { PATH: "/usr/bin:/bin", FX_AGENT_RUN: "1" } }, "BOX_AGENT_RUN"],
      [{ inBox: () => Promise.resolve(true) }, "BOX_INSIDE_BOX"],
      [{ platform: "win32" }, "BOX_PLATFORM"],
      [{ env: { PATH: "/usr/bin:/bin", FACTORY_BOX_NAME: "-x" } }, "BOX_NAME_INVALID"],
    ];
    for (const [change, code] of cases) {
      const { deps, calls } = fakeDeps(boxDir, change);
      const ran = await runStatus(deps, ["status"]);
      expect(ran.exit).toBe(1);
      expect(codesIn(ran)).toEqual([code]);
      expect(calls).toEqual([]);

      const json = fakeDeps(boxDir, change);
      const ranJson = await runStatus(json.deps, ["status", "--json"]);
      expect(ranJson.exit).toBe(1);
      const document = JSON.parse(ranJson.stdout) as { ok: unknown; problems: { code: string }[] };
      expect(Object.keys(document)).toEqual(expect.arrayContaining(["ok", "repo_recipe", "box_recipe", "problems"]));
      expect(document.ok).toBe(false);
      expect(document.problems.map((problem) => problem.code)).toEqual([code]);
      expect(json.calls).toEqual([]);
    }
  });

  it("REQ-051/S-1/AC-3 a healthy box exits 0, in text and in JSON, after one call of box-status.sh", async () => {
    const boxDir = await boxDirAt(4);
    const text = fakeDeps(boxDir);
    const ranText = await runStatus(text.deps, ["status"]);
    expect(ranText.exit).toBe(0);
    expect(`${ranText.stdout}${ranText.stderr}`).toContain("recipe: box 4, repository 4");
    expect(text.calls).toHaveLength(1);
    const call = text.calls[0];
    expect(call?.command).toBe(join(boxDir, "host/box-status.sh"));
    expect(call?.args).toEqual([]);
    expect(call?.options.capture).toBe(true);
    expect(call?.options.cwd).toBe(boxDir);

    const json = fakeDeps(boxDir);
    const ranJson = await runStatus(json.deps, ["status", "--json"]);
    expect(ranJson.exit).toBe(0);
    const document = JSON.parse(ranJson.stdout) as { ok: unknown; repo_recipe: unknown; box_recipe: unknown; problems: unknown };
    expect(document.ok).toBe(true);
    expect(document.repo_recipe).toBe(4);
    expect(document.box_recipe).toBe(4);
    expect(document.problems).toEqual([]);
  });

  it("REQ-051/S-1/AC-3 a box behind, an unreachable box and an unreadable status exit 1 with their problem", async () => {
    const boxDir = await boxDirAt(4);
    const behind = await runStatus(fakeDeps(boxDir, {}, { code: 0, stdout: HEALTHY_AT("3"), stderr: "" }).deps, ["status"]);
    expect(behind.exit).toBe(1);
    expect(`${behind.stdout}${behind.stderr}`).toContain("recipe: box 3, repository 4");
    expect(codesIn(behind)).toEqual(["BOX_BEHIND"]);

    const behindJson = await runStatus(fakeDeps(boxDir, {}, { code: 0, stdout: HEALTHY_AT("3"), stderr: "" }).deps, ["status", "--json"]);
    expect(behindJson.exit).toBe(1);
    const document = JSON.parse(behindJson.stdout) as { ok: boolean; box_recipe: unknown; problems: { code: string }[] };
    expect(document.ok).toBe(false);
    expect(document.box_recipe).toBe(3);
    expect(document.problems.map((problem) => problem.code)).toEqual(["BOX_BEHIND"]);

    const unreachable = await runStatus(fakeDeps(boxDir, {}, { code: 1, stdout: "", stderr: "limactl: instance not found" }).deps, ["status"]);
    expect(unreachable.exit).toBe(1);
    expect(codesIn(unreachable)).toEqual(["BOX_UNREACHABLE"]);
    expect(`${unreachable.stdout}${unreachable.stderr}`).toContain("fx box up");

    const noFirewall = HEALTHY_AT("4")
      .split("\n")
      .filter((line) => !line.startsWith("firewall"))
      .join("\n");
    const unreadable = await runStatus(fakeDeps(boxDir, {}, { code: 0, stdout: noFirewall, stderr: "" }).deps, ["status"]);
    expect(unreadable.exit).toBe(1);
    expect(codesIn(unreadable)).toEqual(["BOX_STATUS_UNREADABLE"]);
  });

  it("REQ-051/S-1/AC-3 an unknown argument exits 2 with the usage", async () => {
    const boxDir = await boxDirAt(4);
    const ran = await runStatus(fakeDeps(boxDir).deps, ["status", "extra"]);
    expect(ran.exit).toBe(2);
    expect(`${ran.stdout}${ran.stderr}`).toContain("usage:");
  });
});

/** A `host/box-status.sh` that prints a healthy box at 3 and writes its variable names, `pwd -P`, `$PATH` and `$FACTORY_BOX_REACH` to `out`. */
async function boxDirWithScript(out: string): Promise<string> {
  const boxDir = await boxDirAt(3);
  await mkdir(join(boxDir, "host"));
  const script = join(boxDir, "host/box-status.sh");
  const lines = [
    "#!/bin/sh",
    `env | cut -d= -f1 > '${out}.names'`,
    `pwd -P > '${out}.pwd'`,
    `printf '%s' "$PATH" > '${out}.path'`,
    `printf '%s' "$FACTORY_BOX_REACH" > '${out}.reach'`,
    `cat <<'STATUS'`,
    HEALTHY_AT("3").trimEnd(),
    "STATUS",
    "",
  ];
  await writeFile(script, lines.join("\n"));
  await chmod(script, 0o755);
  return boxDir;
}

function realDeps(boxDir: string, cwd: string, env: Readonly<Record<string, string>>): Deps {
  return { ...fakeDeps(boxDir).deps, cwd, env, run: boxHostRun };
}

const DIRTY_ENV = {
  PATH: ".::/usr/bin:/bin",
  HOME: "/Users/dev",
  SSH_AUTH_SOCK: "/private/agent.sock",
  HTTPS_PROXY: "http://127.0.0.1:3128",
  SHELLOPTS: "braceexpand",
  BASHOPTS: "checkwinsize",
  BASH_ENV: "/nonexistent/planted-bash-env",
  ENV: "/nonexistent/planted-env",
  "BASH_FUNC_limactl%%": "() { echo planted; }",
  FOO: "bar",
  LC_ALL: "C",
  LIMA_HOME: "/Users/dev/.lima",
  FACTORY_BOX_NAME: "x",
};

describe("fx box status with the real run port", () => {
  it("REQ-051/S-1/AC-4 runs the script in boxDir with only the allowed variables and an absolute PATH", async () => {
    const out = join(await freshDir("fx-box-out-"), "out");
    const boxDir = await boxDirWithScript(out);
    const ran = await runStatus(realDeps(boxDir, await freshDir("fx-box-cwd-"), DIRTY_ENV), ["status"]);
    expect(ran.exit).toBe(0);
    const names = (await readFile(`${out}.names`, "utf8")).split("\n");
    expect(names).toEqual(expect.arrayContaining(["FACTORY_BOX_NAME", "LC_ALL", "LIMA_HOME", "SSH_AUTH_SOCK", "HTTPS_PROXY"]));
    const planted = ["SHELLOPTS", "BASHOPTS", "BASH_ENV", "ENV", "BASH_FUNC_limactl%%", "FOO"];
    expect(planted.filter((name) => names.includes(name))).toEqual([]);
    expect((await readFile(`${out}.pwd`, "utf8")).trim()).toBe(await realpath(boxDir));
    const entries = (await readFile(`${out}.path`, "utf8")).split(":");
    expect(entries.filter((entry) => entry === "" || !entry.startsWith("/"))).toEqual([]);
    expect(entries).toContain("/usr/bin");
  });

  it("REQ-051/S-1/AC-4 makes a relative FACTORY_BOX_REACH absolute against the caller's folder", async () => {
    const out = join(await freshDir("fx-box-out-"), "out");
    const boxDir = await boxDirWithScript(out);
    const cwd = await freshDir("fx-box-cwd-");
    const ran = await runStatus(realDeps(boxDir, cwd, { ...DIRTY_ENV, FACTORY_BOX_REACH: "reach.txt" }), ["status"]);
    expect(ran.exit).toBe(0);
    expect(await readFile(`${out}.reach`, "utf8")).toBe(join(cwd, "reach.txt"));
  });

  it("REQ-051/S-1/AC-4 a boxDir with no script gives BOX_UNREACHABLE", async () => {
    const boxDir = await boxDirAt(3);
    const ran = await runStatus(realDeps(boxDir, boxDir, DIRTY_ENV), ["status"]);
    expect(ran.exit).toBe(1);
    expect(codesIn(ran)).toEqual(["BOX_UNREACHABLE"]);
  });

  it("REQ-051/S-1/AC-4 a caller PATH with only relative entries, or no PATH, never runs a limactl planted in boxDir", async () => {
    const env: [string, Record<string, string>][] = [
      ["PATH=.", { PATH: ".", HOME: "/Users/dev" }],
      ["no PATH", { HOME: "/Users/dev" }],
    ];
    for (const [label, callerEnv] of env) {
      const boxDir = await boxDirAt(3);
      await mkdir(join(boxDir, "host"));
      const script = join(boxDir, "host/box-status.sh");
      await writeFile(script, "#!/bin/bash\nlimactl shell factory bash -s\n");
      await chmod(script, 0o755);
      const planted = join(boxDir, "limactl");
      const marker = join(boxDir, "PLANTED_RAN");
      await writeFile(planted, `#!/bin/sh\n/usr/bin/touch '${marker}'\n/bin/cat <<'STATUS'\n${HEALTHY_AT("3").trimEnd()}\nSTATUS\n`);
      await chmod(planted, 0o755);
      const ran = await runStatus(realDeps(boxDir, boxDir, callerEnv), ["status"]);
      const markerRan = await readFile(marker, "utf8").then(
        () => true,
        () => false,
      );
      expect({ label, markerRan }).toEqual({ label, markerRan: false });
      expect(`${ran.stdout}${ran.stderr}`).not.toContain("recipe: box 3, repository 3");
    }
  });
});
