import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

interface ToolFacts {
  readonly path: string;
  readonly uid: number;
  readonly mode: number;
  readonly file: boolean;
}

interface Lookup {
  readonly bwrap: string | null;
  readonly socat: string | null;
  readonly unsafeEntry?: string;
}

interface ChildReport {
  readonly sandboxExec: boolean;
  readonly linux:
    | {
        readonly bwrap: ToolFacts | null;
        readonly socat: ToolFacts | null;
        readonly version: string | null;
        readonly probe: { readonly code: number; readonly output: string; readonly nonce: string } | null;
      }
    | null;
  readonly probeArgs: readonly string[];
  readonly baseArgs: readonly string[];
  readonly onPath: Lookup;
  readonly relative: Lookup;
  readonly empty: Lookup;
  readonly linuxProblems: readonly { readonly code: string; readonly message: string }[];
}

const pathsModule = fileURLToPath(new URL("../../../src/engine/sandbox-paths.ts", import.meta.url));
const sandboxModule = fileURLToPath(new URL("../../../src/story/sandbox.ts", import.meta.url));

/** Run in a fresh `node` process so that the cached facts are gathered anew, with the fake `bwrap` first on `PATH`. */
const CHILD = `
const paths = await import(${JSON.stringify(pathsModule)});
const sandbox = await import(${JSON.stringify(sandboxModule)});
const facts = await paths.sandboxFacts();
const PATH = process.env.PATH ?? "";
const report = {
  sandboxExec: facts.sandboxExec,
  linux: facts.linux === undefined ? null : facts.linux,
  probeArgs: facts.probeArgs,
  baseArgs: sandbox.bwrapBaseArgs(),
  onPath: await paths.agentToolPaths(PATH),
  relative: await paths.agentToolPaths("bin:" + PATH),
  empty: await paths.agentToolPaths(":" + PATH),
  linuxProblems: sandbox.sandboxProblems({ platform: "linux", sandboxExec: facts.sandboxExec, linux: facts.linux }, "command"),
};
process.stdout.write(JSON.stringify(report));
`;

let parent = "";
let fakeBwrap = "";
let marker = "";
let report: ChildReport;

beforeAll(async () => {
  parent = await mkdtemp(join(await realpath(tmpdir()), "fx-probe-"));
  const bin = join(parent, "fake-bin");
  await mkdir(bin);
  marker = join(parent, "marker");
  fakeBwrap = join(bin, "bwrap");
  await writeFile(fakeBwrap, `#!/bin/sh\ntouch '${marker}'\nexit 0\n`);
  await chmod(fakeBwrap, 0o755);
  fakeBwrap = await realpath(fakeBwrap);
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", CHILD], {
    env: { ...process.env, PATH: `${bin}:${process.env["PATH"] ?? ""}` },
    encoding: "utf8",
    timeout: 60_000,
  });
  report = JSON.parse(output) as ChildReport;
});

afterAll(async () => {
  if (parent !== "") await rm(parent, { recursive: true, force: true });
});

describe("REQ-045/S-1 the probe uses the absolute path and the real flags", () => {
  it("REQ-045/S-1/AC-3 a bwrap first on PATH is never run by the probe, and the agent's PATH lookup finds it or stops at an unsafe entry", () => {
    expect(existsSync(marker)).toBe(false);
    expect(report.onPath.bwrap).toBe(fakeBwrap);
    expect(report.relative).toMatchObject({ unsafeEntry: "bin", bwrap: null, socat: null });
    expect(report.empty).toMatchObject({ unsafeEntry: "", bwrap: null, socat: null });
  });
});

// Interim form until S-1 lands its host-folder exemption from TST-003 (orchestrator ruling 2026-12-19); restored to the spec form (a runIf block) after.
if (process.platform === "darwin") {
  describe("REQ-045/S-1 the probe on macOS", () => {
    it("REQ-045/S-1/AC-3 on macOS no Linux facts are gathered and the linux platform is refused", () => {
      expect(report.linux).toBeNull();
      expect(report.probeArgs).toEqual([]);
      expect(report.linuxProblems.map((item) => item.code)).toContain("ENGINE_SANDBOX_UNAVAILABLE");
    });
  });
}

// Interim form until S-1 lands its host-folder exemption from TST-003 (orchestrator ruling 2026-12-19); restored to the spec form (a runIf block) after.
if (process.platform === "linux") {
  describe("REQ-045/S-1 the probe on Linux", () => {
    it("REQ-045/S-1/AC-3 on Linux the root-owned /usr/bin tools pass the probe with the real flags and its nonce", () => {
      process.stdout.write(execFileSync("sh", ["-c", "ls -l /usr/bin/bwrap /usr/bin/socat*"], { encoding: "utf8" }));
      const linux = report.linux;
      expect(linux).not.toBeNull();
      expect(linux?.bwrap?.uid).toBe(0);
      expect(linux?.bwrap?.path.startsWith("/usr/bin/")).toBe(true);
      expect(linux?.socat?.path.startsWith("/usr/bin/")).toBe(true);
      expect(linux?.socat?.file).toBe(true);
      const nonce = linux?.probe?.nonce ?? "";
      expect(report.probeArgs).toEqual([...report.baseArgs, "--", "/bin/echo", nonce]);
      expect(linux?.probe?.output.split("\n")[0]).toBe(nonce);
      expect(linux?.version?.startsWith("bubblewrap ")).toBe(true);
      expect(report.linuxProblems).toEqual([]);
    });
  });
}
