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
  readonly agentTools?: { readonly bwrap: string | null; readonly socat: string | null };
}

interface SandboxInput {
  readonly platform: string;
  readonly sandboxExec: boolean;
  readonly home: string;
  readonly uid: number;
  readonly workdir: string;
  readonly readablePaths: readonly string[];
  readonly writablePaths: readonly string[];
  readonly protectedPaths?: readonly string[];
  readonly destinations?: Readonly<Record<string, "plain" | "link" | "missing">>;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly tempDir: string;
  readonly linux?: LinuxFacts;
}

type SandboxResult = { readonly argv?: readonly string[]; readonly problems?: readonly Problem[] };

interface SettingsInput {
  readonly workdir: string;
  readonly root: string;
  readonly hiddenPaths: readonly string[];
  readonly readablePaths: readonly string[];
  readonly platform: string;
  readonly uid: number | undefined;
}

const { commandSandbox, commandProfile, sandboxSettings } = sandbox as unknown as {
  readonly commandSandbox: (input: SandboxInput) => SandboxResult;
  readonly commandProfile: (input: Omit<SandboxInput, "platform" | "sandboxExec" | "workdir" | "argv" | "env" | "tempDir">) => string;
  readonly sandboxSettings: (input: SettingsInput) => { readonly network: unknown };
};

const TOOL = { uid: 0, mode: 0o100755, file: true };
const LINUX_FACTS: LinuxFacts = {
  bwrap: { path: "/usr/bin/bwrap", ...TOOL },
  socat: { path: "/usr/bin/socat", ...TOOL },
  version: "bubblewrap 0.9.0",
  probe: { code: 0, output: "n1\n", nonce: "n1" },
  agentTools: { bwrap: "/usr/bin/bwrap", socat: "/usr/bin/socat" },
};

const LISTS = {
  home: "/home/u",
  uid: 1000,
  workdir: "/home/u/wt",
  readablePaths: ["/opt/node"],
  writablePaths: ["/home/u/wt", "/tmp/fx-cmd-1"],
  protectedPaths: ["/home/u/wt/.git"],
  destinations: { "/home/u/wt/.git": "plain" as const },
  argv: ["node", "client.js"],
  env: { PATH: "/usr/bin:/bin" },
  tempDir: "/tmp/fx-cmd-1",
};

const NETWORK = { allowedDomains: [], strictAllowlist: true, allowUnixSockets: [], allowAllUnixSockets: false, allowLocalBinding: false };

/** The Linux argv; asserted first in every test so none passes before the Linux branch exists. */
function linuxArgv(): readonly string[] {
  const result = commandSandbox({ ...LISTS, platform: "linux", sandboxExec: false, linux: LINUX_FACTS });
  expect(result.problems ?? []).toEqual([]);
  const argv = result.argv ?? [];
  expect(argv[0]).toBe("/usr/bin/bwrap");
  expect(argv).toContain("--unshare-all");
  expect(argv).not.toContain("--share-net");
  return argv;
}

describe("REQ-045/S-3 the egress policy", () => {
  it("REQ-045/S-3/AC-7 the Linux argv unshares the network and the macOS profile allows no network", () => {
    linuxArgv();
    const darwin = commandSandbox({ ...LISTS, platform: "darwin", sandboxExec: true });
    expect(darwin.problems ?? []).toEqual([]);
    const profile = darwin.argv?.[2] ?? "";
    expect(profile).toBe(commandProfile(LISTS));
    expect(profile).toContain("(deny default)");
    expect(profile.split("\n").filter((line) => line.trimStart().startsWith("(allow network"))).toEqual([]);
  });

  it("REQ-045/S-3/AC-7 the Linux argv unshares the network and both platforms' settings keep the closed network block", () => {
    linuxArgv();
    for (const platform of ["linux", "darwin"]) {
      const settings = sandboxSettings({ workdir: "/w", root: "/r", hiddenPaths: ["/tmp/claude-1000"], readablePaths: ["/r/node_modules"], platform, uid: 1000 });
      expect(settings.network, platform).toStrictEqual(NETWORK);
    }
  });
});
