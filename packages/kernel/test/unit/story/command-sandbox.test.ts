import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import * as sandbox from "../../../src/story/sandbox.ts";

interface ProfileInput {
  readonly home: string;
  readonly uid: number;
  readonly readablePaths: readonly string[];
  readonly writablePaths: readonly string[];
  readonly protectedPaths?: readonly string[];
}

interface SandboxInput extends ProfileInput {
  readonly platform: string;
  readonly sandboxExec: boolean;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly tempDir: string;
  readonly gitRealPaths?: Readonly<Record<string, string>>;
}

type SandboxResult = readonly Problem[] | { readonly argv?: readonly string[]; readonly env?: Readonly<Record<string, string>>; readonly problems?: readonly Problem[] };

const { commandProfile, commandSandbox, commandTempRoot } = sandbox as unknown as {
  readonly commandProfile: (input: ProfileInput) => string;
  readonly commandSandbox: (input: SandboxInput) => SandboxResult;
  readonly commandTempRoot: (tmp: string) => string;
};

const HOME = "/Users/u";
/** The folders of the real git, in the order in which they come before `/usr/bin`. */
const GIT_FOLDERS = "/var/db/xcode_select_link/usr/libexec/git-core:/Library/Developer/CommandLineTools/usr/libexec/git-core";
const PATHS: ProfileInput = { home: HOME, uid: 501, readablePaths: ["/Users/u/r/node_modules", "/n"], writablePaths: ["/Users/u/w", "/private/tmp/t"] };

const MACH_NAMES = [
  "com.apple.system.logger",
  "com.apple.logd",
  "com.apple.system.notification_center",
  "com.apple.system.opendirectoryd.libinfo",
  "com.apple.system.opendirectoryd.membership",
  "com.apple.bsd.dirhelper",
  "com.apple.distributed_notifications@Uv3",
  "com.apple.FontObjectsServer",
  "com.apple.fonts",
  "com.apple.lsd.mapdb",
  "com.apple.PowerManagement.control",
  "com.apple.coreservices.launchservicesd",
];

/** The text of the rule that opens at `start`, up to its matching parenthesis; strings are skipped. */
function ruleAt(text: string, start: number): string {
  let depth = 0;
  let quoted = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === "\\") index += 1;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return text.slice(start);
}

/** Every rule of `text` that starts with `head`, at or after `from`. */
function rules(text: string, head: string, from = 0): string[] {
  const found: string[] = [];
  for (let index = text.indexOf(head, from); index !== -1; index = text.indexOf(head, index + 1)) found.push(ruleAt(text, index));
  return found;
}

/** The strings of the `kind` filters (`subpath`, `literal`, `global-name`) in `rules`. */
function filters(texts: readonly string[], kind: string): string[] {
  const pattern = new RegExp(`\\(${kind} "([^"]*)"\\)`, "g");
  return texts.flatMap((text) => [...text.matchAll(pattern)].map((match) => match[1] ?? ""));
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

function problemsOf(result: SandboxResult): readonly Problem[] {
  return Array.isArray(result) ? result : ((result as { readonly problems?: readonly Problem[] }).problems ?? []);
}

function argvOf(result: SandboxResult): readonly string[] | undefined {
  return Array.isArray(result) ? undefined : (result as { readonly argv?: readonly string[] }).argv;
}

function envOf(result: SandboxResult): Readonly<Record<string, string>> | undefined {
  return Array.isArray(result) ? undefined : (result as { readonly env?: Readonly<Record<string, string>> }).env;
}

const ENV = {
  PATH: "/usr/bin:/bin",
  HOME,
  LANG: "en_US.UTF-8",
  TMPDIR: "/var/x",
  GH_TOKEN: "gh-secret",
  ANTHROPIC_API_KEY: "sk-ant-secret",
  NODE_OPTIONS: "--require /x.js",
  FX_RUN: "1",
};

function sandboxInput(overrides: Partial<SandboxInput>): SandboxInput {
  return { ...PATHS, platform: "darwin", sandboxExec: true, argv: ["sh", "-c", "x"], env: ENV, tempDir: "/private/tmp/t", ...overrides };
}

describe("REQ-026/S-3 the command profile", () => {
  it("REQ-026/S-3/AC-1 denies by default, hides the home folder and the temporary folders, and opens only the given paths", () => {
    const text = commandProfile(PATHS);
    expect(text).toMatch(/^\s*\(version 1\)\s*\(deny default\)/);
    for (const word of ["network", "appleevent", "lsopen", "SecurityServer", "securityd"]) expect(text).not.toContain(word);

    const deny = '(deny file-read* (subpath "/Users/u") (subpath "/private/var/folders") (subpath "/private/tmp/claude-501"))';
    const allowAll = text.indexOf("(allow file-read*)");
    const denyAt = text.indexOf(deny);
    expect(allowAll).toBeGreaterThanOrEqual(0);
    expect(denyAt).toBeGreaterThan(allowAll);
    const reopened = rules(text, "(allow file-read* ", denyAt);
    expect(sorted(filters(reopened, "subpath"))).toEqual(sorted(["/Users/u/w", "/private/tmp/t", "/Users/u/r/node_modules", "/n"]));

    const metadata = rules(text, "(allow file-read-metadata");
    expect(sorted(filters(metadata, "literal"))).toEqual(sorted(["/Users", "/Users/u", "/Users/u/r", "/private", "/private/tmp"]));

    const writable = filters(rules(text, "(allow file-write*"), "subpath");
    expect(writable).toContain("/Users/u/w");
    expect(writable).toContain("/private/tmp/t");
    expect(writable).not.toContain("/Users/u/r/node_modules");
    expect(writable).not.toContain("/n");

    expect(sorted(filters(rules(text, "(allow mach-lookup"), "global-name"))).toEqual(sorted(MACH_NAMES));
  });
});

describe("REQ-026/S-3 the sandboxed command", () => {
  it("REQ-026/S-3/AC-2 runs the command under sandbox-exec with the profile and a clean environment", () => {
    const result = commandSandbox(sandboxInput({}));
    expect(problemsOf(result)).toEqual([]);
    expect(argvOf(result)).toEqual(["/usr/bin/sandbox-exec", "-p", commandProfile(PATHS), "sh", "-c", "x"]);
    const env = envOf(result) ?? {};
    expect(env["PATH"]).toBe(`${GIT_FOLDERS}:/usr/bin:/bin`);
    expect(env["HOME"]).toBe(HOME);
    expect(env["LANG"]).toBe("en_US.UTF-8");
    expect(env["TMPDIR"]).toBe("/private/tmp/t");
    expect(env["XDG_CONFIG_HOME"]).toBe("/private/tmp/t");
    expect(env["GIT_CONFIG_GLOBAL"]).toBe("/dev/null");
    for (const name of ["GH_TOKEN", "ANTHROPIC_API_KEY", "NODE_OPTIONS", "FX_RUN"]) expect(env, name).not.toHaveProperty(name);
  });

  it("REQ-026/S-3/AC-2 refuses another platform, with no command", () => {
    const result = commandSandbox(sandboxInput({ platform: "freebsd" }));
    const problems = problemsOf(result);
    expect(problems.map((item) => item.code)).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
    expect(problems[0]?.message).toContain("freebsd");
    expect(argvOf(result)).toBeUndefined();
  });

  it("REQ-026/S-3/AC-2 refuses a path that can end a Seatbelt string or that reopens the home folder", () => {
    const quoted = commandSandbox(sandboxInput({ writablePaths: ["/Users/u/w", '/private/tmp/a"b'] }));
    expect(problemsOf(quoted).map((item) => item.code)).toEqual(["ENGINE_SANDBOX_PATH_UNSAFE"]);
    expect(problemsOf(quoted)[0]?.message).toContain('/private/tmp/a"b');
    expect(argvOf(quoted)).toBeUndefined();
    for (const unsafe of ["/private/tmp/a\\", "/private/tmp/a\\b", "/private/tmp/a\u0001b", "/private/tmp/a\nb", "/private/tmp/a\u001fb", "/private/tmp/a\u007fb"]) {
      const refused = commandSandbox(sandboxInput({ readablePaths: ["/Users/u/r/node_modules", unsafe] }));
      expect(problemsOf(refused).map((item) => item.code), JSON.stringify(unsafe)).toEqual(["ENGINE_SANDBOX_PATH_UNSAFE"]);
      expect(argvOf(refused)).toBeUndefined();
    }
    const plain = commandSandbox(sandboxInput({ readablePaths: ["/Users/u/r/node_modules", "/private/tmp/a b~é"] }));
    expect(problemsOf(plain)).toEqual([]);
    const library = commandSandbox(sandboxInput({ readablePaths: ["/Users/u/r/node_modules", "/Users/u/Library"] }));
    expect(problemsOf(library).map((item) => item.code)).toEqual(["ENGINE_SANDBOX_PATH_UNSAFE"]);
    expect(problemsOf(library)[0]?.message).toContain("/Users/u/Library");
    expect(argvOf(library)).toBeUndefined();
  });
});

describe("REQ-077/S-1 the real git comes before Apple's launcher", () => {
  function pathOf(path: string): string | undefined {
    const result = commandSandbox(sandboxInput({ env: { ...ENV, PATH: path } }));
    expect(problemsOf(result)).toEqual([]);
    return envOf(result)?.["PATH"];
  }

  it("REQ-077/S-1/AC-1 puts the two git folders just before /usr/bin", () => {
    expect(pathOf("/usr/bin:/bin")).toBe(
      "/var/db/xcode_select_link/usr/libexec/git-core:/Library/Developer/CommandLineTools/usr/libexec/git-core:/usr/bin:/bin",
    );
  });

  it("REQ-077/S-1/AC-1 changes the PATH and opens nothing in the sandbox: argv and the profile do not name the git folders", () => {
    const result = commandSandbox(sandboxInput({}));
    const argv = argvOf(result);
    expect(argv).toEqual(["/usr/bin/sandbox-exec", "-p", commandProfile(PATHS), "sh", "-c", "x"]);
    for (const folder of ["xcode_select_link", "CommandLineTools", "git-core"]) expect(argv?.join("\n"), folder).not.toContain(folder);
    expect(envOf(result)?.["PATH"]).toContain(GIT_FOLDERS);
  });

  it("REQ-077/S-1/AC-2 inserts before the first exact /usr/bin only, and leaves a PATH without it, or no PATH, as it is", () => {
    expect(pathOf("/opt/usr/bin:/usr/bin2:/bin")).toBe("/opt/usr/bin:/usr/bin2:/bin");
    const without = commandSandbox(sandboxInput({ env: { HOME, LANG: "en_US.UTF-8" } }));
    expect(problemsOf(without)).toEqual([]);
    expect(envOf(without)).toBeDefined();
    expect(envOf(without)).not.toHaveProperty("PATH");
    expect(pathOf("/opt/homebrew/bin:/usr/bin:/bin:/usr/bin")).toBe(`/opt/homebrew/bin:${GIT_FOLDERS}:/usr/bin:/bin:/usr/bin`);
  });
});

describe("REQ-077/S-1 a git folder the sandbox cannot read is not on the PATH", () => {
  const [selected = "", tools = ""] = GIT_FOLDERS.split(":");
  const pathWith = (gitRealPaths: Readonly<Record<string, string>>): string | undefined =>
    envOf(commandSandbox(sandboxInput({ gitRealPaths })))?.["PATH"];

  it("leaves out a folder whose real path lies under a denied folder: an Xcode in the home folder", () => {
    for (const real of [`${HOME}/Applications/Xcode.app/git-core`, "/private/var/folders/ab/git-core", "/private/tmp/claude-501/git-core"]) {
      expect(pathWith({ [selected]: real, [tools]: tools }), real).toBe(`${tools}:/usr/bin:/bin`);
    }
    expect(pathWith({ [selected]: `${HOME}/a`, [tools]: `${HOME}/b` })).toBe("/usr/bin:/bin");
  });

  it("keeps a folder whose real path lies elsewhere, also one whose name only starts like a denied folder", () => {
    for (const real of ["/Applications/Xcode.app/Contents/Developer/usr/libexec/git-core", `${HOME}2/git-core`]) {
      expect(pathWith({ [selected]: real }), real).toBe(`${GIT_FOLDERS}:/usr/bin:/bin`);
    }
  });
});

describe("REQ-026/S-3 the commands' temporary root", () => {
  it("REQ-026/S-3/AC-3 moves a folder under /private/var/folders to /private/tmp and keeps any other", () => {
    expect(commandTempRoot("/private/var/folders/ab/c/T")).toBe("/private/tmp");
    expect(commandTempRoot("/private/var/folders")).toBe("/private/tmp");
    expect(commandTempRoot("/private/tmp/claude-501/x")).toBe("/private/tmp/claude-501/x");
    expect(commandTempRoot("/private/tmp")).toBe("/private/tmp");
  });
});

describe("REQ-026/S-6 the command profile protects its paths", () => {
  const PROTECTED = { ...PATHS, readablePaths: ["/n"] };

  it("REQ-026/S-6/AC-2 denies writing the protected paths after the allow rule, and unlinking the folders above them", () => {
    const text = commandProfile({ ...PROTECTED, protectedPaths: ["/Users/u/w/.git", "/Users/u/w/a/b/c"] });
    const allowAt = text.lastIndexOf("(allow file-write*");
    expect(allowAt).toBeGreaterThanOrEqual(0);
    const denyAt = text.indexOf("(deny file-write*", allowAt);
    expect(denyAt).toBeGreaterThan(allowAt);
    const deny = [ruleAt(text, denyAt)];
    expect(sorted(filters(deny, "literal"))).toEqual(sorted(["/Users/u/w/.git", "/Users/u/w/a/b/c"]));
    expect(sorted(filters(deny, "subpath"))).toEqual(sorted(["/Users/u/w/.git", "/Users/u/w/a/b/c"]));
    const unlink = rules(text, "(deny file-write-unlink", denyAt);
    expect(unlink).toHaveLength(1);
    expect(sorted(filters(unlink, "literal"))).toEqual(["/Users/u/w/a", "/Users/u/w/a/b"]);
    expect(filters(unlink, "subpath")).toEqual([]);
  });

  it("REQ-026/S-6/AC-2 writes no unlink rule for the worktree's .git alone, and no deny rule without a protected path", () => {
    const git = commandProfile({ ...PROTECTED, protectedPaths: ["/Users/u/w/.git"] });
    const deny = rules(git, "(deny file-write*", git.lastIndexOf("(allow file-write*"));
    expect(deny).toHaveLength(1);
    expect(filters(deny, "literal")).toEqual(["/Users/u/w/.git"]);
    expect(filters(deny, "subpath")).toEqual(["/Users/u/w/.git"]);
    expect(git).not.toContain("(deny file-write-unlink");
    for (const text of [commandProfile(PROTECTED), commandProfile({ ...PROTECTED, protectedPaths: [] })]) {
      expect(text).not.toContain("(deny file-write*");
      expect(text).not.toContain("(deny file-write-unlink");
    }
  });

  it("REQ-026/S-6/AC-2 the sandboxed command passes the protected paths to the profile and refuses one that can end a Seatbelt string", () => {
    const protectedPaths = ["/Users/u/w/.git"];
    const result = commandSandbox(sandboxInput({ protectedPaths }));
    expect(problemsOf(result)).toEqual([]);
    expect(argvOf(result)?.[2]).toBe(commandProfile({ ...PATHS, protectedPaths }));
    const quoted = commandSandbox(sandboxInput({ protectedPaths: ['/Users/u/w/a"b'] }));
    expect(problemsOf(quoted).map((item) => item.code)).toEqual(["ENGINE_SANDBOX_PATH_UNSAFE"]);
    expect(argvOf(quoted)).toBeUndefined();
  });
});

describe("REQ-086/S-1 the sandbox marks its command", () => {
  it("REQ-086/S-1/AC-6 the environment of the command holds FX_MACHINE=skip, whatever the caller's holds", () => {
    expect(ENV).not.toHaveProperty("FX_MACHINE");
    expect(envOf(commandSandbox(sandboxInput({})))?.["FX_MACHINE"]).toBe("skip");
    expect(envOf(commandSandbox(sandboxInput({ env: { ...ENV, FX_MACHINE: "other" } })))?.["FX_MACHINE"]).toBe("skip");
  });
});
