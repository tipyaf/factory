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
}

type SandboxResult = { readonly argv?: readonly string[]; readonly env?: Readonly<Record<string, string>>; readonly problems?: readonly Problem[] };

interface Entry {
  readonly path: string;
  readonly type: "dir" | "file" | "link" | "other" | "missing" | "unreadable";
  readonly dev: number;
  readonly ino: number;
}

type Facts = Readonly<Record<string, readonly Entry[]>>;
type Repair = { readonly unlink: string } | { readonly rm: string };
type Change = { readonly problems: readonly Problem[]; readonly repairs: readonly Repair[]; readonly changed?: readonly string[] };

interface ModeFacts {
  readonly problems: readonly Problem[];
  readonly uidMap: string | null;
  readonly homeEntries: number | null;
  readonly netInterfaces: readonly string[] | null;
}

type Mode = { readonly kind: "profile" } | { readonly kind: "inherit" } | { readonly kind: "refused"; readonly problems: readonly Problem[] };

const { commandSandbox, bwrapBaseArgs, destinationKinds, protectedChange, linuxMode, netInterfaces } = sandbox as unknown as {
  readonly commandSandbox: (input: SandboxInput) => SandboxResult;
  readonly bwrapBaseArgs: () => string[];
  readonly destinationKinds: (facts: Facts) => Record<string, Kind>;
  readonly protectedChange: (before: Facts, after: Facts) => Change;
  readonly linuxMode: (facts: ModeFacts) => Mode;
  readonly netInterfaces: (text: string) => string[];
};

const BWRAP: ToolFacts = { path: "/usr/bin/bwrap", uid: 0, mode: 0o100755, file: true };
const SOCAT: ToolFacts = { path: "/usr/bin/socat", uid: 0, mode: 0o100755, file: true };
/** S-1's AC-1 (a): passing facts. */
const A: LinuxFacts = {
  bwrap: BWRAP,
  socat: SOCAT,
  version: "bubblewrap 0.9.0",
  probe: { code: 0, output: "n1\n", nonce: "n1" },
  agentTools: { bwrap: "/usr/bin/bwrap", socat: "/usr/bin/socat" },
};
/** S-1's AC-1 (d): bwrap owned by uid 501. */
const D: LinuxFacts = { ...A, bwrap: { ...BWRAP, uid: 501 } };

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

const codes = (problems: readonly Problem[] | undefined): string[] => (problems ?? []).map((item) => item.code);

/** The index of `sequence` as consecutive items of `argv`, or -1. */
function indexOfSequence(argv: readonly string[], sequence: readonly string[]): number {
  for (let at = 0; at + sequence.length <= argv.length; at += 1) {
    if (sequence.every((item, offset) => argv[at + offset] === item)) return at;
  }
  return -1;
}

function entry(path: string, type: Entry["type"], dev = 0, ino = 0): Entry {
  return { path, type, dev, ino };
}

describe("REQ-045/S-3 the Linux command argv", () => {
  it("REQ-045/S-3/AC-1 mounts what the lists say under bwrap, shares no network and passes no environment in argv", () => {
    const result = commandSandbox(INPUT);
    expect(result.problems ?? []).toEqual([]);
    const argv = result.argv ?? [];
    const base = bwrapBaseArgs();
    expect(argv[0]).toBe("/usr/bin/bwrap");
    expect(argv.slice(1, 1 + base.length)).toEqual(base);

    for (const sequence of [
      ["--tmpfs", "/home/u"],
      ["--tmpfs", "/tmp"],
      ["--tmpfs", "/var/tmp"],
      ["--tmpfs", "/run"],
      ["--ro-bind-try", "/opt/node", "/opt/node"],
      ["--ro-bind-try", "/r/node_modules", "/r/node_modules"],
      ["--bind", "/home/u/wt", "/home/u/wt"],
      ["--bind", "/tmp/fx-cmd-1", "/tmp/fx-cmd-1"],
      ["--ro-bind", "/home/u/wt/.git", "/home/u/wt/.git"],
      ["--chdir", "/home/u/wt"],
    ]) {
      expect(indexOfSequence(argv, sequence), sequence.join(" ")).toBeGreaterThan(base.length);
    }
    const homeTmpfs = indexOfSequence(argv, ["--tmpfs", "/home/u"]);
    const worktreeBind = indexOfSequence(argv, ["--bind", "/home/u/wt", "/home/u/wt"]);
    const tempBind = indexOfSequence(argv, ["--bind", "/tmp/fx-cmd-1", "/tmp/fx-cmd-1"]);
    const gitBind = indexOfSequence(argv, ["--ro-bind", "/home/u/wt/.git", "/home/u/wt/.git"]);
    expect(homeTmpfs).toBeLessThan(worktreeBind);
    expect(indexOfSequence(argv, ["--tmpfs", "/tmp"])).toBeLessThan(tempBind);
    expect(gitBind).toBeGreaterThan(worktreeBind);
    expect(gitBind).toBeGreaterThan(tempBind);

    for (const readable of INPUT.readablePaths) {
      expect(indexOfSequence(argv, ["--ro-bind", readable]), readable).toBe(-1);
      expect(indexOfSequence(argv, ["--bind", readable]), readable).toBe(-1);
    }
    expect(argv.slice(-3)).toEqual(["--", "pnpm", "test"]);
    for (const flag of ["--share-net", "--setenv", "--clearenv"]) expect(argv, flag).not.toContain(flag);
    expect(argv.filter((item) => item.includes("SECRET"))).toEqual([]);

    const darwin = commandSandbox({ ...INPUT, platform: "darwin", sandboxExec: true });
    expect(darwin.env).toBeDefined();
    expect({ ...result.env, PATH: "" }).toEqual({ ...darwin.env, PATH: "" });
  });

  it("REQ-045/S-3/AC-1 refuses an unchecked mount destination, missing facts and an unsafe bwrap, with no argv", () => {
    const unchecked = commandSandbox({ ...INPUT, destinations: {} });
    expect(unchecked.argv).toBeUndefined();
    expect(codes(unchecked.problems)).toEqual(["ENGINE_SANDBOX_PATH_UNSAFE"]);
    expect(unchecked.problems?.[0]?.message).toContain("/home/u/wt/.git lies inside a writable path and its mount destination was not checked");

    const noFacts = commandSandbox({ ...INPUT, linux: undefined } as unknown as SandboxInput);
    expect(noFacts.argv).toBeUndefined();
    expect(codes(noFacts.problems)).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
    expect(noFacts.problems?.[0]?.message).toBe("the Linux sandbox facts were not gathered");

    const unsafe = commandSandbox({ ...INPUT, linux: D });
    expect(unsafe.argv).toBeUndefined();
    expect(codes(unsafe.problems)).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
    expect(unsafe.problems?.[0]?.message).toContain("/usr/bin/bwrap");
  });
});

describe("REQ-077/S-1 the PATH of a command on each platform", () => {
  it("REQ-077/S-1/AC-3 puts the git folders in the PATH on darwin only, and every other variable is equal", () => {
    const linux = commandSandbox(INPUT);
    const darwin = commandSandbox({ ...INPUT, platform: "darwin", sandboxExec: true });
    expect(linux.problems ?? []).toEqual([]);
    expect(darwin.problems ?? []).toEqual([]);
    expect(linux.env?.["PATH"]).toBe("/usr/bin:/bin");
    expect({ ...darwin.env, PATH: "" }).toEqual({ ...linux.env, PATH: "" });
    expect(darwin.env?.["PATH"]).toBe(
      "/var/db/xcode_select_link/usr/libexec/git-core:/Library/Developer/CommandLineTools/usr/libexec/git-core:/usr/bin:/bin",
    );
  });
});

describe("REQ-045/S-3 checked mount destinations", () => {
  it("REQ-045/S-3/AC-3 refuses a destination whose path holds a link, naming each one, and does not mount a missing protected one", () => {
    const refused = commandSandbox({
      ...INPUT,
      writablePaths: ["/home/u/wt", "/tmp/fx-cmd-1", "/home/u/wt/x/.vite-temp"],
      destinations: { "/home/u/wt/.git": "link", "/home/u/wt/x/.vite-temp": "link" },
    });
    expect(refused.argv).toBeUndefined();
    const problems = refused.problems ?? [];
    expect(problems.length).toBeGreaterThan(0);
    expect(new Set(codes(problems))).toEqual(new Set(["ENGINE_SANDBOX_PATH_UNSAFE"]));
    const messages = problems.map((item) => item.message).join("\n");
    expect(messages).toContain("/home/u/wt/.git");
    expect(messages).toContain("/home/u/wt/x/.vite-temp");

    const result = commandSandbox({
      ...INPUT,
      protectedPaths: ["/home/u/wt/.git", "/home/u/wt/.gitmodules"],
      destinations: { "/home/u/wt/.git": "plain", "/home/u/wt/.gitmodules": "missing" },
    });
    expect(result.problems ?? []).toEqual([]);
    const argv = result.argv ?? [];
    expect(indexOfSequence(argv, ["--ro-bind", "/home/u/wt/.git", "/home/u/wt/.git"])).toBeGreaterThan(0);
    expect(argv.filter((item) => item.includes("/home/u/wt/.gitmodules"))).toEqual([]);
  });
});

describe("REQ-045/S-3 the Linux mode", () => {
  const S1: readonly Problem[] = [{ code: "ENGINE_SANDBOX_UNAVAILABLE", message: "the /usr/bin/bwrap probe did not run", line: 1 }];
  const NESTED: ModeFacts = { problems: S1, uidMap: "         0       1000          1\n", homeEntries: 0, netInterfaces: ["lo"] };

  it("REQ-045/S-3/AC-5 is profile with no S-1 problem and inherit only when nested, with an empty home and only lo", () => {
    expect(linuxMode({ problems: [], uidMap: null, homeEntries: null, netInterfaces: null }).kind).toBe("profile");
    expect(linuxMode(NESTED).kind).toBe("inherit");
    expect(netInterfaces("Inter-|   Receive\n face |bytes\n    lo: 0 0 0\n")).toEqual(["lo"]);
  });

  it("REQ-045/S-3/AC-5 refuses the initial uid map, a home with entries and any interface list other than lo", () => {
    const cases: readonly (readonly [string, ModeFacts])[] = [
      ["(c) initial map", { ...NESTED, uidMap: "         0          0 4294967295\n" }],
      ["(d) home entries", { ...NESTED, homeEntries: 3 }],
      ["(e) eth0", { ...NESTED, netInterfaces: ["lo", "eth0"] }],
      ["(f) unreadable", { ...NESTED, netInterfaces: null }],
      ["(g) none", { ...NESTED, netInterfaces: [] }],
    ];
    for (const [name, facts] of cases) {
      const mode = linuxMode(facts);
      expect(mode.kind, name).toBe("refused");
      expect(codes(mode.kind === "refused" ? mode.problems : []), name).toContain("ENGINE_SANDBOX_UNAVAILABLE");
    }
  });

  it("REQ-045/S-3/AC-5 keeps a non-empty interface line with no colon, so the listing is not only lo and the mode is refused", () => {
    const names = netInterfaces("Inter-|   Receive\n face |bytes\n    lo: 0 0 0\n  eth0 0 0 0\n");
    expect(names).toHaveLength(2);
    expect(names[0]).toBe("lo");
    const mode = linuxMode({ ...NESTED, netInterfaces: names });
    expect(mode.kind).toBe("refused");
    expect(codes(mode.kind === "refused" ? mode.problems : [])).toContain("ENGINE_SANDBOX_UNAVAILABLE");
  });
});

describe("REQ-045/S-3 the pure decisions on destinations and protected changes", () => {
  it("REQ-045/S-3/AC-9 maps each destination to plain, missing or link", () => {
    expect(destinationKinds({ "/w/.git": [entry("/w/.git", "dir", 1, 10)] })).toEqual({ "/w/.git": "plain" });
    expect(destinationKinds({ "/w/.gitmodules": [entry("/w/.gitmodules", "missing")] })).toEqual({ "/w/.gitmodules": "missing" });
    expect(destinationKinds({ "/w/x/.vite-temp": [entry("/w/x", "link", 1, 12), entry("/w/x/.vite-temp", "missing")] })).toEqual({ "/w/x/.vite-temp": "link" });
  });

  it("REQ-045/S-3/AC-9 names a changed protected path with its repair, never following a link", () => {
    const created = protectedChange({ "/w/.gitmodules": [entry("/w/.gitmodules", "missing")] }, { "/w/.gitmodules": [entry("/w/.gitmodules", "file", 1, 11)] });
    expect(codes(created.problems)).toEqual(["ENGINE_SANDBOX_PROTECTED_CHANGED"]);
    expect(created.problems[0]?.message).toContain("/w/.gitmodules");
    expect(created.repairs).toEqual([{ rm: "/w/.gitmodules" }]);

    const linked = protectedChange(
      { "/w/c/t": [entry("/w/c", "dir", 1, 20), entry("/w/c/t", "dir", 1, 21)] },
      { "/w/c/t": [entry("/w/c", "dir", 1, 20), entry("/w/c/t", "link", 1, 30)] },
    );
    expect(codes(linked.problems)).toEqual(["ENGINE_SANDBOX_PROTECTED_CHANGED"]);
    expect(linked.problems[0]?.message).toContain("/w/c/t");
    expect(linked.repairs).toEqual([{ unlink: "/w/c/t" }]);

    const replaced = protectedChange(
      { "/w/c/h": [entry("/w/c", "dir", 1, 20), entry("/w/c/h", "dir", 1, 22)] },
      { "/w/c/h": [entry("/w/c", "dir", 1, 40), entry("/w/c/h", "dir", 1, 41)] },
    );
    expect(codes(replaced.problems)).toEqual(["ENGINE_SANDBOX_PROTECTED_CHANGED"]);
    expect(replaced.problems[0]?.message).toContain("/w/c/h");
    expect(replaced.repairs).toEqual([{ rm: "/w/c/h" }]);
  });

  it("REQ-045/S-3/AC-9 sees no change in an unchanged path or a created folder above a path that stays missing", () => {
    const same = protectedChange({ "/w/.git": [entry("/w/.git", "dir", 1, 10)] }, { "/w/.git": [entry("/w/.git", "dir", 1, 10)] });
    expect(same.problems).toEqual([]);
    expect(same.repairs).toEqual([]);

    const folder = protectedChange(
      { "/w/c/t/h": [entry("/w/c", "dir", 1, 20), entry("/w/c/t", "missing"), entry("/w/c/t/h", "missing")] },
      { "/w/c/t/h": [entry("/w/c", "dir", 1, 20), entry("/w/c/t", "dir", 1, 23), entry("/w/c/t/h", "missing")] },
    );
    expect(folder.problems).toEqual([]);
    expect(folder.repairs).toEqual([]);
  });

  it("REQ-045/S-3/AC-9 an unreadable entry is its own kind, refused, changed with no repair, and changed lists only the changed paths", () => {
    const unreadable = [entry("/w/c", "dir", 1, 20), entry("/w/c/h", "unreadable")];
    expect(destinationKinds({ "/w/c/h": unreadable })).toEqual({ "/w/c/h": "unreadable" });

    const refused = commandSandbox({
      ...INPUT,
      workdir: "/w",
      writablePaths: ["/w"],
      protectedPaths: ["/w/c/h"],
      destinations: { "/w/c/h": "unreadable" },
    });
    expect(refused.argv).toBeUndefined();
    expect(codes(refused.problems)).toEqual(["ENGINE_SANDBOX_PATH_UNSAFE"]);
    expect(refused.problems?.[0]?.message).toContain("/w/c/h cannot be checked: a folder on its way cannot be read");

    const j = protectedChange(
      { "/w/c/t/h": [entry("/w/c", "dir", 1, 20), entry("/w/c/t", "missing"), entry("/w/c/t/h", "missing")] },
      { "/w/c/t/h": [entry("/w/c", "dir", 1, 20), entry("/w/c/t", "dir", 1, 23), entry("/w/c/t/h", "unreadable")] },
    );
    expect(codes(j.problems)).toEqual(["ENGINE_SANDBOX_PROTECTED_CHANGED"]);
    expect(j.problems[0]?.message).toContain("/w/c/t/h");
    expect(j.repairs).toEqual([]);
    expect(j.changed).toEqual(["/w/c/t/h"]);

    const changedOf = (before: Facts, after: Facts): unknown => protectedChange(before, after).changed;
    expect(changedOf({ "/w/.git": [entry("/w/.git", "dir", 1, 10)] }, { "/w/.git": [entry("/w/.git", "dir", 1, 10)] })).toEqual([]);
    expect(changedOf({ "/w/.gitmodules": [entry("/w/.gitmodules", "missing")] }, { "/w/.gitmodules": [entry("/w/.gitmodules", "file", 1, 11)] })).toEqual(["/w/.gitmodules"]);
    expect(
      changedOf(
        { "/w/c/t": [entry("/w/c", "dir", 1, 20), entry("/w/c/t", "dir", 1, 21)] },
        { "/w/c/t": [entry("/w/c", "dir", 1, 20), entry("/w/c/t", "link", 1, 30)] },
      ),
    ).toEqual(["/w/c/t"]);
    expect(
      changedOf(
        { "/w/c/h": [entry("/w/c", "dir", 1, 20), entry("/w/c/h", "dir", 1, 22)] },
        { "/w/c/h": [entry("/w/c", "dir", 1, 40), entry("/w/c/h", "dir", 1, 41)] },
      ),
    ).toEqual(["/w/c/h"]);
    expect(
      changedOf(
        { "/w/c/t/h": [entry("/w/c", "dir", 1, 20), entry("/w/c/t", "missing"), entry("/w/c/t/h", "missing")] },
        { "/w/c/t/h": [entry("/w/c", "dir", 1, 20), entry("/w/c/t", "dir", 1, 23), entry("/w/c/t/h", "missing")] },
      ),
    ).toEqual([]);

    const both = protectedChange(
      { "/w/.git": [entry("/w/.git", "dir", 1, 10)], "/w/.gitmodules": [entry("/w/.gitmodules", "missing")] },
      { "/w/.git": [entry("/w/.git", "dir", 1, 10)], "/w/.gitmodules": [entry("/w/.gitmodules", "file", 1, 11)] },
    );
    expect(codes(both.problems)).toEqual(["ENGINE_SANDBOX_PROTECTED_CHANGED"]);
    expect(both.problems[0]?.message).toContain("/w/.gitmodules");
    expect(both.changed).toEqual(["/w/.gitmodules"]);
  });
});
