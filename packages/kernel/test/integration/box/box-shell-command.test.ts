import { afterEach, describe, expect, it } from "vitest";
import { boxCodesIn, boxDirAt, cleanDirs, fakeBoxDeps, runBox } from "../../support/box-host-ports.ts";

afterEach(cleanDirs);

describe("fx box shell", () => {
  it("REQ-051/S-2/AC-5 runs exactly limactl shell <name> [-- command], capture false, and nothing else", async () => {
    const boxDir = await boxDirAt(4);
    const cases: [Record<string, string>, readonly string[], readonly string[]][] = [
      [{ PATH: "/usr/bin:/bin" }, ["shell"], ["shell", "factory"]],
      [{ PATH: "/usr/bin:/bin", FACTORY_BOX_NAME: "box-2" }, ["shell"], ["shell", "box-2"]],
      [{ PATH: "/usr/bin:/bin" }, ["shell", "--", "ls", "-l"], ["shell", "factory", "--", "ls", "-l"]],
    ];
    for (const [env, args, expected] of cases) {
      const { deps, calls } = fakeBoxDeps(boxDir, { change: { env } });
      const ran = await runBox(deps, args);
      expect(ran.exit).toBe(0);
      expect(calls.map((call) => [call.command, call.args, call.options.capture])).toEqual([["limactl", expected, false]]);
    }
  });

  it("REQ-051/S-2/AC-5 an argument before --, a bare --, and an invalid box name run nothing", async () => {
    const boxDir = await boxDirAt(4);
    for (const args of [["shell", "--forward-agent"], ["shell", "--"]]) {
      const { deps, calls } = fakeBoxDeps(boxDir);
      const ran = await runBox(deps, args);
      expect({ args, exit: ran.exit, calls: calls.length }).toEqual({ args, exit: 2, calls: 0 });
      expect(`${ran.stdout}${ran.stderr}`).toContain("usage:");
      expect(`${ran.stdout}${ran.stderr}`).toContain("fx box shell");
    }
    for (const name of ["-x", "a b"]) {
      const { deps, calls } = fakeBoxDeps(boxDir, { change: { env: { PATH: "/usr/bin:/bin", FACTORY_BOX_NAME: name } } });
      const ran = await runBox(deps, ["shell"]);
      expect({ name, exit: ran.exit, codes: boxCodesIn(ran), calls: calls.length }).toEqual({ name, exit: 1, codes: ["BOX_NAME_INVALID"], calls: 0 });
    }
  });

  it("REQ-051/S-2/AC-5 returns the code of limactl, and a missing limactl gives BOX_LIMACTL_MISSING", async () => {
    const boxDir = await boxDirAt(4);
    const five = await runBox(fakeBoxDeps(boxDir, { otherCode: 5 }).deps, ["shell"]);
    expect(five.exit).toBe(5);

    const missing = await runBox(fakeBoxDeps(boxDir, { otherCode: 127 }).deps, ["shell"]);
    expect(missing.exit).toBe(1);
    expect(boxCodesIn(missing)).toContain("BOX_LIMACTL_MISSING");
  });
});
