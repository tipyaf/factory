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

type Kind = "plain" | "link" | "missing" | "unreadable";

interface SandboxInput {
  readonly platform: string;
  readonly sandboxExec: boolean;
  readonly home: string;
  readonly uid: number;
  readonly workdir: string;
  readonly readablePaths: readonly string[];
  readonly writablePaths: readonly string[];
  readonly protectedPaths?: readonly string[];
  readonly destinations?: Readonly<Record<string, Kind>>;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly tempDir: string;
  readonly linux?: LinuxFacts;
  readonly hidden?: readonly string[];
}

type SandboxResult = { readonly argv?: readonly string[]; readonly env?: Readonly<Record<string, string>>; readonly problems?: readonly Problem[] };

interface HiddenInput {
  readonly platform: string;
  readonly mode: "profile" | "inherit";
  readonly hidden: readonly string[];
  readonly used: readonly string[];
}

const { commandSandbox, hiddenProblems } = sandbox as unknown as {
  readonly commandSandbox: (input: SandboxInput) => SandboxResult;
  readonly hiddenProblems: (input: HiddenInput) => readonly Problem[];
};

const BWRAP: ToolFacts = { path: "/usr/bin/bwrap", uid: 0, mode: 0o100755, file: true };
const SOCAT: ToolFacts = { path: "/usr/bin/socat", uid: 0, mode: 0o100755, file: true };
/** REQ-045 S-1's AC-1 (a): passing facts. */
const A: LinuxFacts = {
  bwrap: BWRAP,
  socat: SOCAT,
  version: "bubblewrap 0.9.0",
  probe: { code: 0, output: "n1\n", nonce: "n1" },
  agentTools: { bwrap: "/usr/bin/bwrap", socat: "/usr/bin/socat" },
};

/** REQ-045 S-3 AC-1's Linux input. */
const INPUT: SandboxInput = {
  platform: "linux",
  sandboxExec: false,
  home: "/home/u",
  uid: 1000,
  workdir: "/home/u/wt",
  readablePaths: ["/opt/node", "/r/node_modules"],
  writablePaths: ["/home/u/wt", "/tmp/fx-cmd-1"],
  protectedPaths: ["/home/u/wt/.git"],
  destinations: { "/home/u/wt/.git": "plain" },
  argv: ["pnpm", "test"],
  env: { PATH: "/usr/bin:/bin", HOME: "/home/u", SECRET: "x" },
  tempDir: "/tmp/fx-cmd-1",
  linux: A,
};

const USED = ["/srv/w", "/t", "/srv/w/scratch"] as const;
const SECRETS = "/etc/factory-box/secrets";
const BIND_FLAGS = new Set(["--bind", "--ro-bind", "--ro-bind-try"]);

function problemsOf(platform: string, mode: HiddenInput["mode"], hidden: readonly string[]): readonly Problem[] {
  return hiddenProblems({ platform, mode, hidden, used: USED });
}

function codeAndMessage(problems: readonly Problem[]): { code: string; message: string }[] {
  return problems.map((item) => ({ code: item.code, message: item.message }));
}

/** The index of `sequence` as consecutive items of `argv`, or -1. */
function indexOfSequence(argv: readonly string[], sequence: readonly string[]): number {
  for (let at = 0; at + sequence.length <= argv.length; at += 1) {
    if (sequence.every((item, offset) => argv[at + offset] === item)) return at;
  }
  return -1;
}

function countSequence(argv: readonly string[], sequence: readonly string[]): number {
  let count = 0;
  for (let at = 0; at + sequence.length <= argv.length; at += 1) {
    if (sequence.every((item, offset) => argv[at + offset] === item)) count += 1;
  }
  return count;
}

describe("REQ-048/S-3 hidden paths of the command sandbox", () => {
  it("REQ-048/S-3/AC-2 gives no problem for an empty list or a hidden path apart from the used paths", () => {
    expect(problemsOf("linux", "profile", [])).toEqual([]);
    expect(problemsOf("linux", "profile", [SECRETS])).toEqual([]);
  });

  it("REQ-048/S-3/AC-2 refuses hidden paths off the Linux profile sandbox", () => {
    const unsupported = [{ code: "ENGINE_SANDBOX_HIDDEN_UNSUPPORTED", message: "hidden paths need the Linux command sandbox" }];
    expect(codeAndMessage(problemsOf("darwin", "profile", [SECRETS]))).toEqual(unsupported);
    expect(codeAndMessage(problemsOf("linux", "inherit", [SECRETS]))).toEqual(unsupported);
  });

  it("REQ-048/S-3/AC-2 refuses a relative, root or unnormalized path and one that holds or lies inside a used path", () => {
    for (const path of ["etc/x", "/", "/a/../b", "/etc/x/"]) {
      expect(codeAndMessage(problemsOf("linux", "profile", [path]))).toEqual([
        { code: "ENGINE_SANDBOX_HIDDEN_INVALID", message: `${path} must be an absolute normalized path other than /` },
      ]);
    }
    for (const path of ["/srv/w/sub", "/srv"]) {
      expect(codeAndMessage(problemsOf("linux", "profile", [path]))).toEqual([
        { code: "ENGINE_SANDBOX_HIDDEN_INVALID", message: `${path} holds or lies inside a path the command uses` },
      ]);
    }
  });

  it("REQ-048/S-3/AC-2 covers a hidden path with a tmpfs after the last bind and right before --chdir", () => {
    const hiddenResult = commandSandbox({ ...INPUT, hidden: [SECRETS] });
    expect(hiddenResult.problems ?? []).toEqual([]);
    const hidden = hiddenResult.argv ?? [];
    const tmpfs = ["--tmpfs", SECRETS];
    expect(countSequence(hidden, tmpfs)).toBe(1);
    const at = indexOfSequence(hidden, tmpfs);
    let lastBind = -1;
    hidden.forEach((item, index) => {
      if (BIND_FLAGS.has(item)) lastBind = index;
    });
    expect(lastBind).toBeGreaterThanOrEqual(0);
    expect(at).toBeGreaterThan(lastBind + 2);
    expect(hidden.slice(at + 2, at + 4)).toEqual(["--chdir", "/home/u/wt"]);

    const plainResult = commandSandbox(INPUT);
    expect(plainResult.problems ?? []).toEqual([]);
    const plain = plainResult.argv ?? [];
    expect(indexOfSequence(plain, tmpfs)).toBe(-1);
    expect(plain).toEqual([...hidden.slice(0, at), ...hidden.slice(at + 2)]);
  });
});
