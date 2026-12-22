import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { boxCodesIn, boxDirAt, cleanDirs, fakeBoxDeps, freshDir, healthy, runBox, statusAt, UNREACHABLE } from "../../support/box-host-ports.ts";
import type { BoxRunCall } from "../../support/box-host-ports.ts";

afterEach(cleanDirs);

function upCalls(calls: readonly BoxRunCall[], boxDir: string): BoxRunCall[] {
  return calls.filter((call) => call.command === join(boxDir, "host/box-up.sh"));
}

function statusCalls(calls: readonly BoxRunCall[]): BoxRunCall[] {
  return calls.filter((call) => call.command.endsWith("host/box-status.sh"));
}

const DIRTY_ENV = {
  PATH: "/usr/bin:/bin",
  HOME: "/Users/dev",
  SHELLOPTS: "braceexpand",
  BASH_ENV: "/nonexistent/planted-bash-env",
  "BASH_FUNC_read%%": "() { echo planted; }",
  FACTORY_BOX_REACH: "r.list",
  FACTORY_BOX_NAME: "x",
};

describe("fx box up", () => {
  it("REQ-051/S-2/AC-1 passes exactly the listed options to box-up.sh, capture false, with a clean environment", async () => {
    const boxDir = await boxDirAt(4);
    const { deps, calls } = fakeBoxDeps(boxDir, { statuses: [UNREACHABLE, healthy("4")], change: { env: DIRTY_ENV, cwd: "/w" } });
    const ran = await runBox(deps, ["up", "--with-ollama", "--forward-agent", "--status-token", "-", "--new-inbox-key"]);
    expect(ran.exit).toBe(0);
    const ups = upCalls(calls, boxDir);
    expect(ups).toHaveLength(1);
    const call = ups[0];
    expect(call?.args).toEqual(["--with-ollama", "--forward-agent", "--status-token", "-", "--new-inbox-key"]);
    expect(call?.options.capture).toBe(false);
    const names = Object.keys(call?.options.env ?? {});
    expect(["SHELLOPTS", "BASH_ENV", "BASH_FUNC_read%%"].filter((name) => names.includes(name))).toEqual([]);
    expect(call?.options.env["FACTORY_BOX_NAME"]).toBe("x");
    expect(call?.options.env["FACTORY_BOX_REACH"]).toBe("/w/r.list");
  });

  it("REQ-051/S-2/AC-1 makes a relative --status-token file absolute against the caller's folder", async () => {
    const boxDir = await boxDirAt(4);
    const { deps, calls } = fakeBoxDeps(boxDir, { statuses: [UNREACHABLE, healthy("4")], change: { env: DIRTY_ENV, cwd: "/w" } });
    const ran = await runBox(deps, ["up", "--status-token", "tok.txt"]);
    expect(ran.exit).toBe(0);
    expect(upCalls(calls, boxDir).map((call) => call.args)).toEqual([["--status-token", "/w/tok.txt"]]);
  });

  it("REQ-051/S-2/AC-1 a wrong argument, a --status-token without a value, and --json exit 2 with the usage and run nothing", async () => {
    const boxDir = await boxDirAt(4);
    const cases: [readonly string[], boolean][] = [
      [["up", "ollama"], false],
      [["up", "--bad"], false],
      [["up", "--status-token"], false],
      [["up", "--status-token", "--with-ollama"], false],
      [["up"], true],
      [["upgrade"], true],
      [["shell"], true],
      [["up", "--json"], false],
      [["upgrade", "--json"], false],
    ];
    for (const [args, json] of cases) {
      const { deps, calls } = fakeBoxDeps(boxDir, { statuses: [UNREACHABLE, healthy("4")], change: { env: DIRTY_ENV, cwd: "/w" } });
      const ran = await runBox(deps, args, json);
      expect({ args, json, exit: ran.exit, calls: calls.length }).toEqual({ args, json, exit: 2, calls: 0 });
      expect(`${ran.stdout}${ran.stderr}`).toContain("usage:");
      expect(`${ran.stdout}${ran.stderr}`).toContain(`fx box ${args[0] ?? ""}`);
    }
  });

  it("REQ-051/S-2/AC-2 a box ahead of the repository exits 1 with BOX_AHEAD and never calls box-up.sh", async () => {
    const boxDir = await boxDirAt(4);
    const { deps, calls } = fakeBoxDeps(boxDir, { statuses: [healthy("5")] });
    const ran = await runBox(deps, ["up"]);
    expect(ran.exit).toBe(1);
    expect(boxCodesIn(ran)).toContain("BOX_AHEAD");
    expect(upCalls(calls, boxDir)).toEqual([]);
  });

  it("REQ-051/S-2/AC-2 returns the code of a failing box-up.sh and reads no second status", async () => {
    const boxDir = await boxDirAt(4);
    const { deps, calls } = fakeBoxDeps(boxDir, { statuses: [healthy("4")], upCode: 3 });
    const ran = await runBox(deps, ["up"]);
    expect(ran.exit).toBe(3);
    expect(upCalls(calls, boxDir)).toHaveLength(1);
    expect(statusCalls(calls)).toHaveLength(1);
  });

  it("REQ-051/S-2/AC-3 a failing userns probe after box-up.sh exits 1 with BOX_USERNS", async () => {
    const boxDir = await boxDirAt(4);
    const broken = { code: 0, stdout: statusAt("4", { "userns (bwrap)": "bwrap: setting up uid map: Permission denied" }), stderr: "" };
    const { deps, calls } = fakeBoxDeps(boxDir, { statuses: [UNREACHABLE, broken] });
    const ran = await runBox(deps, ["up"]);
    expect(ran.exit).toBe(1);
    expect(boxCodesIn(ran)).toContain("BOX_USERNS");
    expect(statusCalls(calls)).toHaveLength(2);
  });

  it("REQ-051/S-2/AC-3 a bubblewrap too old after box-up.sh exits 1 with BOX_BWRAP_OLD", async () => {
    const boxDir = await boxDirAt(4);
    const old = { code: 0, stdout: statusAt("4", { bwrap: "bubblewrap 0.9.0" }), stderr: "" };
    const { deps } = fakeBoxDeps(boxDir, { statuses: [UNREACHABLE, old] });
    const ran = await runBox(deps, ["up"]);
    expect(ran.exit).toBe(1);
    expect(boxCodesIn(ran)).toContain("BOX_BWRAP_OLD");
  });

  it("REQ-051/S-2/AC-1 an empty --status-token value exits 2 with the usage and runs nothing", async () => {
    const boxDir = await boxDirAt(4);
    const { deps, calls } = fakeBoxDeps(boxDir, { statuses: [UNREACHABLE, healthy("4")], change: { env: DIRTY_ENV, cwd: "/w" } });
    const ran = await runBox(deps, ["up", "--status-token", ""]);
    expect(ran.exit).toBe(2);
    expect(calls).toEqual([]);
    expect(`${ran.stdout}${ran.stderr}`).toContain("usage:");
  });
});

describe("fx box upgrade", () => {
  it("REQ-051/S-2/AC-4 a box behind, or at the version with userns failing, runs box-up.sh with no argument and exits 0", async () => {
    const boxDir = await boxDirAt(4);
    const userns = { code: 0, stdout: statusAt("4", { "userns (bwrap)": "FAIL" }), stderr: "" };
    for (const before of [healthy("3"), userns]) {
      const { deps, calls } = fakeBoxDeps(boxDir, { statuses: [before, healthy("4")] });
      const ran = await runBox(deps, ["upgrade"]);
      expect(ran.exit).toBe(0);
      expect(upCalls(calls, boxDir).map((call) => call.args)).toEqual([[]]);
      expect(upCalls(calls, boxDir)[0]?.options.capture).toBe(false);
    }
  });

  it("REQ-051/S-2/AC-4 a healthy box at the version exits 0, says the recipe is applied and runs no box-up.sh", async () => {
    const boxDir = await boxDirAt(4);
    const { deps, calls } = fakeBoxDeps(boxDir, { statuses: [healthy("4")] });
    const ran = await runBox(deps, ["upgrade"]);
    expect(ran.exit).toBe(0);
    expect(`${ran.stdout}${ran.stderr}`).toContain("recipe 4 already applied");
    expect(upCalls(calls, boxDir)).toEqual([]);
  });

  it("REQ-051/S-2/AC-4 a box ahead or unreachable exits 1 with its code and runs no box-up.sh", async () => {
    const boxDir = await boxDirAt(4);
    const cases: [typeof UNREACHABLE, string][] = [
      [healthy("5"), "BOX_AHEAD"],
      [UNREACHABLE, "BOX_UNREACHABLE"],
    ];
    for (const [before, code] of cases) {
      const { deps, calls } = fakeBoxDeps(boxDir, { statuses: [before, healthy("4")] });
      const ran = await runBox(deps, ["upgrade"]);
      expect({ code, exit: ran.exit }).toEqual({ code, exit: 1 });
      expect(boxCodesIn(ran)).toContain(code);
      expect(upCalls(calls, boxDir)).toEqual([]);
    }
  });

  it("REQ-051/S-2/AC-4 an argument exits 2 with the usage and runs nothing", async () => {
    const boxDir = await boxDirAt(4);
    const { deps, calls } = fakeBoxDeps(boxDir, { statuses: [healthy("3"), healthy("4")] });
    const ran = await runBox(deps, ["upgrade", "now"]);
    expect(ran.exit).toBe(2);
    expect(`${ran.stdout}${ran.stderr}`).toContain("usage:");
    expect(`${ran.stdout}${ran.stderr}`).toContain("fx box upgrade");
    expect(calls).toEqual([]);
  });
});

describe("fx box up and shell never run a program planted in the caller's folder", () => {
  it("REQ-051/S-2/AC-6 every call gets cwd boxDir and a PATH without relative or empty entries", async () => {
    const boxDir = await boxDirAt(4);
    const caller = await freshDir("fx-box-caller-");
    const planted = join(caller, "limactl");
    await writeFile(planted, "#!/bin/sh\nexit 0\n");
    await chmod(planted, 0o755);
    const env = { PATH: ".::node_modules/.bin:/fake/bin:/usr/bin", HOME: "/Users/dev" };

    const up = fakeBoxDeps(boxDir, { statuses: [healthy("4")], change: { env, cwd: caller } });
    expect((await runBox(up.deps, ["up"])).exit).toBe(0);
    expect(up.calls.map((call) => call.command)).toEqual([join(boxDir, "host/box-status.sh"), join(boxDir, "host/box-up.sh"), join(boxDir, "host/box-status.sh")]);

    const shell = fakeBoxDeps(boxDir, { statuses: [healthy("4")], change: { env, cwd: caller } });
    expect((await runBox(shell.deps, ["shell", "--", "true"])).exit).toBe(0);
    expect(shell.calls.map((call) => [call.command, call.args])).toEqual([["limactl", ["shell", "factory", "--", "true"]]]);

    for (const call of [...up.calls, ...shell.calls]) {
      expect({ command: call.command, cwd: call.options.cwd, path: call.options.env["PATH"] }).toEqual({
        command: call.command,
        cwd: boxDir,
        path: "/fake/bin:/usr/bin",
      });
    }
  });
});
