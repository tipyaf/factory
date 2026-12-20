import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as invocation from "../../../src/engine/invocation.ts";
import type { Invocation, InvocationInput } from "../../../src/engine/invocation.ts";
import * as paths from "../../../src/engine/sandbox-paths.ts";
import * as sandbox from "../../../src/story/sandbox.ts";

interface PlatformSandboxInput {
  readonly workdir: string;
  readonly root: string;
  readonly hiddenPaths: readonly string[];
  readonly readablePaths: readonly string[];
  readonly platform: string;
  readonly uid: number | undefined;
}

interface SandboxBlock {
  readonly filesystem: { readonly denyRead: readonly string[] } & Record<string, unknown>;
  readonly network: unknown;
}

const { tempParent, commandTempRoot, sandboxSettings } = sandbox as unknown as {
  readonly tempParent: (platform: string) => string;
  readonly commandTempRoot: (tmp: string, platform: string, home: string) => string;
  readonly sandboxSettings: (input: PlatformSandboxInput) => SandboxBlock;
};
const { sessionRoots } = paths as unknown as {
  readonly sessionRoots: (env: Readonly<Record<string, string | undefined>>, uid: number, platform: string) => string[];
};
const { buildInvocation } = invocation as unknown as {
  readonly buildInvocation: (input: InvocationInput & { readonly platform?: string; readonly uid?: number }) => Invocation;
};

const HIDDEN = ["/tmp/claude-1000"];
const SRC = fileURLToPath(new URL("../../../src/", import.meta.url));

function settingsInput(platform: string, uid: number | undefined): PlatformSandboxInput {
  return { workdir: "/w", root: "/r", hiddenPaths: HIDDEN, readablePaths: ["/r/node_modules", "/n"], platform, uid };
}

function denyReadOf(result: Invocation): readonly string[] {
  const settings = JSON.parse(result.args[result.args.indexOf("--settings") + 1] ?? "{}") as { readonly sandbox: SandboxBlock };
  return settings.sandbox.filesystem.denyRead;
}

function invocationInput(): InvocationInput {
  return {
    bin: "claude",
    playbook: "You write tests.",
    prompt: "Write the tests.",
    workdir: "/w",
    root: "/r",
    readablePaths: ["/r/node_modules", "/n"],
    hiddenPaths: HIDDEN,
    tempDir: "/t",
    writablePaths: ["packages/kernel/test/**"],
    readOnlyPaths: ["packages/kernel/src/**"],
    env: { PATH: "/usr/bin" },
  };
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

/** The text from the `(` at `open` to its matching `)`. */
function callText(text: string, open: number): string {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "(") depth += 1;
    else if (text[index] === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(open, index + 1);
    }
  }
  return text.slice(open);
}

describe("REQ-045/S-2 paths and denied reads follow the platform", () => {
  it("REQ-045/S-2/AC-1 the temp parent, the session roots and the commands' temp root are those of the platform", () => {
    expect(tempParent("darwin")).toBe("/private/tmp/");
    expect(tempParent("linux")).toBe("/tmp/");
    expect(sessionRoots({}, 1000, "darwin")).toEqual(["/private/tmp/claude-1000"]);
    expect(sessionRoots({}, 1000, "linux")).toEqual(["/tmp/claude-1000"]);
    expect(commandTempRoot("/private/var/folders/x/T", "darwin", "/Users/u")).toBe("/private/tmp");
    expect(commandTempRoot("/home/u/tmp", "linux", "/home/u")).toBe("/tmp");
    expect(commandTempRoot("/tmp/fx-a", "linux", "/home/u")).toBe("/tmp/fx-a");
  });

  it("REQ-045/S-2/AC-1 denyRead names the runtime folder of the uid on linux, the whole folder with no uid, and buildInvocation keeps today's settings with neither field", () => {
    const darwin = sandboxSettings(settingsInput("darwin", 1000));
    const linux = sandboxSettings(settingsInput("linux", 1000));
    expect(darwin.filesystem.denyRead).toContain("/private/var/folders");
    expect(darwin.filesystem.denyRead.filter((entry) => entry.startsWith("/run/user"))).toEqual([]);
    expect(linux.filesystem.denyRead).toEqual(["~/", "/run/user/1000", "/tmp/claude-1000"]);
    expect(linux.network).toStrictEqual(darwin.network);
    expect({ ...linux, filesystem: { ...linux.filesystem, denyRead: [] } }).toStrictEqual({ ...darwin, filesystem: { ...darwin.filesystem, denyRead: [] } });

    const noUid = sandboxSettings(settingsInput("linux", undefined));
    expect(noUid.filesystem.denyRead).toContain("/run/user");
    expect(noUid.filesystem.denyRead.filter((entry) => entry.startsWith("/run/user/"))).toEqual([]);

    expect(denyReadOf(buildInvocation({ ...invocationInput(), platform: "linux", uid: 1000 }))).toEqual(["~/", "/run/user/1000", "/tmp/claude-1000"]);
    expect(denyReadOf(buildInvocation(invocationInput()))).toEqual(["~/", "/private/var/folders", "/tmp/claude-1000"]);
  });

  it("REQ-045/S-2/AC-1 the kernel calls buildInvocation once, in claude-code-run.ts, with the platform and the uid", () => {
    const definitions: string[] = [];
    const calls: { readonly file: string; readonly text: string }[] = [];
    for (const path of sourceFiles(SRC)) {
      const file = relative(SRC, path).split(sep).join("/");
      const text = readFileSync(path, "utf8");
      for (let at = text.indexOf("buildInvocation("); at >= 0; at = text.indexOf("buildInvocation(", at + 1)) {
        if (text.slice(Math.max(0, at - "export function ".length), at) === "export function ") definitions.push(file);
        else calls.push({ file, text: callText(text, at + "buildInvocation".length) });
      }
    }
    expect(definitions).toEqual(["engine/invocation.ts"]);
    expect(calls.map((call) => call.file)).toEqual(["engine/claude-code-run.ts"]);
    expect(calls[0]?.text).toContain("platform: process.platform");
    expect(calls[0]?.text).toContain("uid:");
  });
});
