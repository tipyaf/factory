import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import * as sandbox from "../../../src/story/sandbox.ts";

interface ToolFacts {
  readonly path: string;
  readonly uid: number;
  readonly mode: number;
  readonly file: boolean;
}

interface LinuxFacts {
  readonly bwrap: ToolFacts | null;
  readonly socat: ToolFacts | null;
  readonly version: string | null;
  readonly probe: { readonly code: number; readonly output: string; readonly nonce: string } | null;
  readonly agentTools?: { readonly bwrap: string | null; readonly socat: string | null; readonly unsafeEntry?: string };
}

interface SandboxInput {
  readonly platform: string;
  readonly sandboxExec: boolean;
  readonly linux?: LinuxFacts;
}

type Use = "agent" | "command";

const { sandboxProblems } = sandbox as unknown as {
  readonly sandboxProblems: (input: SandboxInput, use: Use) => Problem[];
};

const BWRAP: ToolFacts = { path: "/usr/bin/bwrap", uid: 0, mode: 0o100755, file: true };
const SOCAT: ToolFacts = { path: "/usr/bin/socat", uid: 0, mode: 0o100755, file: true };

const A: LinuxFacts = {
  bwrap: BWRAP,
  socat: SOCAT,
  version: "bubblewrap 0.9.0",
  probe: { code: 0, output: "n1\n", nonce: "n1" },
  agentTools: { bwrap: "/usr/bin/bwrap", socat: "/usr/bin/socat" },
};
const J: LinuxFacts = { ...A, version: "bubblewrap 0.12.0" };
const O: LinuxFacts = { ...J, socat: { ...SOCAT, path: "/usr/bin/socat1" }, agentTools: { bwrap: "/usr/bin/bwrap", socat: "/usr/bin/socat1" } };

const onLinux = (linux: LinuxFacts | undefined, use: Use): Problem[] =>
  sandboxProblems(linux === undefined ? { platform: "linux", sandboxExec: false } : { platform: "linux", sandboxExec: false, linux }, use);

const codes = (problems: readonly Problem[]): string[] => problems.map((item) => item.code);
const messages = (problems: readonly Problem[]): string[] => problems.map((item) => item.message);

describe("REQ-045/S-1 the Linux sandbox is accepted only with root-owned tools and a passing probe", () => {
  it("REQ-045/S-1/AC-1 accepts root-owned tools in /usr/bin with a probe that printed its nonce, for commands", () => {
    expect(onLinux(A, "command")).toEqual([]);
    expect(onLinux(J, "command")).toEqual([]);
    expect(onLinux(O, "command")).toEqual([]);
  });

  it("REQ-045/S-1/AC-1 refuses commands for a missing, unsafe or relocated tool and for a probe that failed, did not run or forged its output", () => {
    const missingBwrap = onLinux({ ...A, bwrap: null }, "command");
    expect(codes(missingBwrap)).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
    expect(missingBwrap[0]?.message).toContain("/usr/bin/bwrap is missing");

    const missingSocat = onLinux({ ...A, socat: null }, "command");
    expect(codes(missingSocat)).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
    expect(missingSocat[0]?.message).toContain("/usr/bin/socat is missing");

    for (const bwrap of [{ ...BWRAP, uid: 501 }, { ...BWRAP, mode: 0o100775 }]) {
      const unsafe = onLinux({ ...A, bwrap }, "command");
      expect(codes(unsafe), JSON.stringify(bwrap)).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
      expect(unsafe[0]?.message).toContain("/usr/bin/bwrap");
      expect(unsafe[0]?.message).toContain("must be owned by root and not writable by others");
    }

    const refused = onLinux({ ...A, probe: { code: 1, output: "bwrap: setting up uid map: Permission denied", nonce: "n1" } }, "command");
    expect(codes(refused)).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
    const refusedMessage = refused[0]?.message ?? "";
    expect(refusedMessage.startsWith("the /usr/bin/bwrap probe failed with code 1: bwrap: setting up uid map: Permission denied")).toBe(true);
    expect(refusedMessage).toContain("/etc/apparmor.d/factory-bwrap");

    const notRun = onLinux({ ...A, probe: null }, "command");
    expect(codes(notRun)).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
    expect(messages(notRun)).toEqual(["the /usr/bin/bwrap probe did not run"]);

    const noFacts = onLinux(undefined, "command");
    expect(codes(noFacts)).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
    expect(messages(noFacts)).toEqual(["the Linux sandbox facts were not gathered"]);

    const forged = onLinux({ ...A, probe: { code: 0, output: "", nonce: "n1" } }, "command");
    expect(codes(forged)).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
    expect(messages(forged)).toEqual(["the /usr/bin/bwrap probe did not print its nonce"]);

    const outside = onLinux({ ...A, socat: { ...SOCAT, path: "/home/u/socat" } }, "command");
    expect(codes(outside)).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
    expect(messages(outside)).toEqual(["/usr/bin/socat resolves to /home/u/socat, outside /usr/bin"]);
  });

  it("REQ-045/S-1/AC-1 runs an agent only on bubblewrap >= 0.12.0 that its PATH lookup finds in /usr/bin", () => {
    expect(onLinux(J, "agent")).toEqual([]);
    expect(onLinux(O, "agent")).toEqual([]);

    const cases: readonly (readonly [string, LinuxFacts, string])[] = [
      ["(a)", A, "agents need bubblewrap >= 0.12.0 on Linux (CVE-2026-87766); found bubblewrap 0.9.0; commands still run"],
      ["version null", { ...A, version: null }, "agents need bubblewrap >= 0.12.0 on Linux (CVE-2026-87766); found no version; commands still run"],
      ["(k)", { ...J, agentTools: { bwrap: "/usr/local/bin/bwrap", socat: "/usr/bin/socat" } }, "Claude Code would run /usr/local/bin/bwrap, not /usr/bin/bwrap"],
      ["(l)", { ...J, agentTools: { bwrap: "/usr/bin/bwrap", socat: null } }, "Claude Code would run no socat, not /usr/bin/socat"],
      ["(m)", { bwrap: J.bwrap, socat: J.socat, version: J.version, probe: J.probe }, "the agent's PATH lookup of bwrap and socat was not gathered"],
      [
        "(n)",
        { ...J, agentTools: { bwrap: "/usr/bin/bwrap", socat: "/usr/bin/socat", unsafeEntry: "./node_modules/.bin" } },
        `the agent's PATH has the empty or relative entry "./node_modules/.bin" before bwrap or socat; Claude Code would look there from the agent's folder`,
      ],
    ];
    for (const [name, linux, message] of cases) {
      const problems = onLinux(linux, "agent");
      expect(codes(problems), name).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
      expect(messages(problems), name).toEqual([message]);
    }
  });
});

describe("REQ-045/S-1 other platforms are refused and macOS is unchanged", () => {
  it("REQ-045/S-1/AC-2 refuses another platform, naming it, and keeps macOS as it is, for both uses", () => {
    for (const use of ["agent", "command"] as const) {
      expect(sandboxProblems({ platform: "darwin", sandboxExec: true }, use), use).toEqual([]);
      for (const platform of ["win32", "freebsd"]) {
        const problems = sandboxProblems({ platform, sandboxExec: true }, use);
        expect(codes(problems), `${platform} ${use}`).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
        expect(problems[0]?.message).toContain(platform);
        expect(problems[0]?.message).toContain("the macOS or Linux sandbox");
      }
      const noSeatbelt = sandboxProblems({ platform: "darwin", sandboxExec: false }, use);
      expect(codes(noSeatbelt), use).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
      expect(noSeatbelt[0]?.message).toContain("/usr/bin/sandbox-exec");
    }
  });
});
