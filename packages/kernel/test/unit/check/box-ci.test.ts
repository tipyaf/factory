import { describe, expect, it } from "vitest";
import { boxCheckOptions, boxCiProblems, boxCloneProblems, boxRepo, checkLog, fetchEnv, installConfigProblems, lockOwner, lockfileProblems, scriptsProblems, treeLinkProblems, workflowProblems } from "../../../src/check/box-ci.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { sandboxProblems } from "../../../src/story/sandbox.ts";
import { requiredTools } from "../../../src/story/toolchain.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const BOOT = "0f8fad5b-d9cb-469f-a165-70867728950e";

/** The problems as code and message only. */
function plain(problems: readonly Problem[]): { code: string; message: string }[] {
  return problems.map((problem) => ({ code: problem.code, message: problem.message }));
}

const USAGE = { code: "BOX_CI_USAGE", message: "usage: fx box ci <sha> (a full 40-character commit sha)" };
const env = (name: string): { code: string; message: string } => ({ code: "BOX_CI_ENV", message: `${name} must not be set` });

describe("REQ-048/S-5 fx box ci refuses its arguments, platform, environment and origin", () => {
  it("REQ-048/S-5/AC-1 refuses a missing or short or upper-case sha and a platform other than Linux, and accepts a full sha on Linux", () => {
    expect(plain(boxCiProblems([], "linux", {}))).toEqual([USAGE]);
    expect(plain(boxCiProblems(["abc"], "linux", {}))).toEqual([USAGE]);
    expect(plain(boxCiProblems(["0123456789ABCDEF0123456789abcdef01234567"], "linux", {}))).toEqual([USAGE]);
    expect(boxCiProblems([SHA], "linux", {})).toEqual([]);
    expect(plain(boxCiProblems([SHA], "darwin", {}))).toEqual([
      { code: "BOX_CI_PLATFORM", message: "fx box ci runs in the box (Linux)" },
    ]);
  });

  it("REQ-048/S-5/AC-1 refuses each TLS, GIT_, LD_, NODE_ and OPENSSL_ variable, the listed ones first, then the others by name", () => {
    const set = {
      NODE_OPTIONS: "--require /x.js",
      SSL_CERT_DIR: "/x",
      HOME: "/h",
      OPENSSL_CONF: "/x",
      LD_PRELOAD: "/x.so",
      GIT_CONFIG_COUNT: "1",
      GIT_SSH_COMMAND: "x",
      NODE_PATH: "/x",
      GIT_CONFIG_KEY_0: "core.sshCommand",
      LD_LIBRARY_PATH: "/x",
      GIT_DIR: "/x",
      GITHUB_ACTIONS: "true",
      SSLKEYLOGFILE: "/k",
    };
    expect(plain(boxCiProblems([SHA], "linux", set))).toEqual([
      env("SSL_CERT_DIR"),
      env("SSLKEYLOGFILE"),
      env("GIT_CONFIG_COUNT"),
      env("GIT_CONFIG_KEY_0"),
      env("GIT_DIR"),
      env("GIT_SSH_COMMAND"),
      env("LD_LIBRARY_PATH"),
      env("LD_PRELOAD"),
      env("NODE_OPTIONS"),
      env("NODE_PATH"),
      env("OPENSSL_CONF"),
    ]);
  });

  it("REQ-048/S-5/AC-1 reads only a github.com https origin, runs only in the runner clone and needs node, git and pnpm", () => {
    expect(boxRepo("https://github.com/tipyaf/factory.git")).toEqual({ owner: "tipyaf", repo: "factory" });
    expect(boxRepo("https://github.com/tipyaf/factory")).toEqual({ owner: "tipyaf", repo: "factory" });
    for (const url of [
      "git@github.com:tipyaf/factory.git",
      "https://github.com.evil.example/tipyaf/factory",
      "https://github.com/tipyaf/factory/extra",
      "https://github.com/tipyaf/..",
      "https://github.com/tipyaf/.",
    ]) {
      expect(boxRepo(url), url).toBeNull();
    }
    expect(boxCloneProblems("/var/lib/factory-ci/repo")).toEqual([]);
    expect(plain(boxCloneProblems("/var/lib/factory-ci/repo2"))).toEqual([
      { code: "BOX_CI_CLONE", message: "run fx box ci in the runner clone" },
    ]);
    expect(requiredTools(["box", "ci"])).toEqual(["node", "git", "pnpm"]);
  });
});

describe("REQ-048/S-5 the lock's owner", () => {
  it("REQ-048/S-5/AC-3 a lock of this boot names its pid, a lock of another boot is stale, any other text is unreadable", () => {
    expect(lockOwner(`4242 ${BOOT}\n`, BOOT)).toEqual({ pid: 4242 });
    expect(lockOwner("999999 11111111-2222-3333-4444-555555555555\n", BOOT)).toBe("stale");
    for (const text of ["garbage", "", `4242 ${BOOT}`, `0 ${BOOT}\n`, `04242 ${BOOT}\n`, `4242 ${BOOT}\n\n`, `-1 ${BOOT}\n`]) {
      expect(lockOwner(text, BOOT), JSON.stringify(text)).toBe("unreadable");
    }
  });
});

const WORKFLOWS_MESSAGE = (path: string): string => `${path} changes a file under .github/; needs the user`;

describe("REQ-048/S-5 workflow files and check scripts", () => {
  it("REQ-048/S-5/AC-6 refuses each path under .github/, with the code it is given, and nothing else", () => {
    expect(plain(workflowProblems([".github/workflows/ci.yml"], "BOX_CI_WORKFLOWS"))).toEqual([
      { code: "BOX_CI_WORKFLOWS", message: WORKFLOWS_MESSAGE(".github/workflows/ci.yml") },
    ]);
    expect(plain(workflowProblems([".github/dependabot.yml"], "BOX_CI_WORKFLOWS"))).toEqual([
      { code: "BOX_CI_WORKFLOWS", message: WORKFLOWS_MESSAGE(".github/dependabot.yml") },
    ]);
    expect(workflowProblems(["docs/.github/x"], "BOX_CI_WORKFLOWS")).toEqual([]);
    expect(workflowProblems(["src/github.ts"], "BOX_CI_WORKFLOWS")).toEqual([]);
    expect(plain(workflowProblems([".github/actions/a/action.yml"], "PR_WORKFLOWS"))).toEqual([
      { code: "PR_WORKFLOWS", message: WORKFLOWS_MESSAGE(".github/actions/a/action.yml") },
    ]);
  });

  it("REQ-048/S-5/AC-6 refuses a package.json whose scripts changed or appeared, not one whose devDependencies alone changed", () => {
    const root = JSON.stringify({ name: "r", scripts: { "test:box": "vitest run", lint: "eslint ." } });
    const rootChanged = JSON.stringify({ name: "r", scripts: { "test:box": "true", lint: "eslint ." } });
    expect(plain(scriptsProblems({ "package.json": { main: root, head: rootChanged } }))).toEqual([
      { code: "BOX_CI_SCRIPTS", message: "package.json changes scripts" },
    ]);
    const x = JSON.stringify({ name: "x" });
    const xScripts = JSON.stringify({ name: "x", scripts: { test: "true" } });
    expect(plain(scriptsProblems({ "packages/x/package.json": { main: x, head: xScripts } }))).toEqual([
      { code: "BOX_CI_SCRIPTS", message: "packages/x/package.json changes scripts" },
    ]);
    const deps = JSON.stringify({ name: "r", scripts: { lint: "eslint ." }, devDependencies: { a: "1.0.0" } });
    const depsChanged = JSON.stringify({ name: "r", scripts: { lint: "eslint ." }, devDependencies: { a: "1.0.1" } });
    expect(scriptsProblems({ "package.json": { main: deps, head: depsChanged } })).toEqual([]);
  });
});

const CONFIG_MESSAGE = (path: string): string => `${path} changes npm or pnpm config against main`;
const ROOT_PACKAGE = { name: "r", private: true, packageManager: "pnpm@10.32.1", devDependencies: { a: "1.0.0" }, pnpm: { overrides: { b: "1.0.0" } } };

describe("REQ-048/S-5 npm and pnpm config and git attributes", () => {
  it("REQ-048/S-5/AC-7 refuses each npm or pnpm config file, patch, package.json change outside the dependency keys and git attributes file", () => {
    const main = JSON.stringify(ROOT_PACKAGE);
    const plainFile = (path: string): readonly Problem[] => installConfigProblems([path], {}, []);
    for (const path of [
      ".npmrc",
      "packages/x/.npmrc",
      "pnpm-workspace.yaml",
      ".pnpmfile.cjs",
      ".pnpmfile.mjs",
      "packages/x/package.yaml",
      "package.json5",
      "patches/a.patch",
      "packages/x/patches/b.patch",
      // Node loads a hook from a folder too, and a Mac opens a file whatever the case of its name.
      ".pnpmfile.cjs/index.js",
      "packages/x/.PNPMFILE.mjs/lib/a.js",
      "packages/x/.NPMRC",
      "Package.yaml",
      "PACKAGE.json5",
      "PNPM-workspace.yaml",
    ]) {
      expect(plain(plainFile(path)), path).toEqual([{ code: "BOX_CI_INSTALL_CONFIG", message: CONFIG_MESSAGE(path) }]);
    }
    const overrides = JSON.stringify({ ...ROOT_PACKAGE, pnpm: { overrides: { b: "2.0.0" } } });
    const manager = JSON.stringify({ ...ROOT_PACKAGE, packageManager: "pnpm@9.0.0" });
    for (const [name, packageFiles] of [
      ["pnpm.overrides", { "package.json": { main, head: overrides } }],
      ["packageManager", { "package.json": { main, head: manager } }],
    ] as const) {
      expect(plain(installConfigProblems(["package.json"], packageFiles, [])), name).toEqual([
        { code: "BOX_CI_INSTALL_CONFIG", message: CONFIG_MESSAGE("package.json") },
      ]);
    }
    const added = { "packages/y/package.json": { main: null, head: JSON.stringify({ name: "y" }) } };
    expect(plain(installConfigProblems(["packages/y/package.json"], added, []))).toEqual([
      { code: "BOX_CI_INSTALL_CONFIG", message: CONFIG_MESSAGE("packages/y/package.json") },
    ]);
    expect(plain(installConfigProblems(["fixes/a.diff"], {}, ["fixes/a.diff"]))).toEqual([
      { code: "BOX_CI_INSTALL_CONFIG", message: CONFIG_MESSAGE("fixes/a.diff") },
    ]);
    for (const path of [".gitattributes", "packages/x/.gitattributes"]) {
      expect(plain(plainFile(path)), path).toEqual([
        { code: "BOX_CI_INSTALL_CONFIG", message: `${path} changes git attributes against main` },
      ]);
    }
  });

  it("REQ-048/S-5/AC-7 accepts a package.json whose devDependencies alone changed, and the lockfile", () => {
    const main = JSON.stringify(ROOT_PACKAGE);
    const head = JSON.stringify({ ...ROOT_PACKAGE, devDependencies: { a: "1.0.1", c: "2.0.0" } });
    expect(installConfigProblems(["package.json"], { "package.json": { main, head } }, [])).toEqual([]);
    expect(installConfigProblems(["pnpm-lock.yaml"], {}, [])).toEqual([]);
  });
});

const B = [
  "lockfileVersion: '9.0'",
  "settings:",
  "  excludeLinksFromLockfile: false",
  "importers:",
  "  .:",
  "    devDependencies:",
  "      x:",
  "        specifier: workspace:*",
  "        version: link:packages/kernel",
  "packages:",
  "  y@1.0.0:",
  "    resolution: {integrity: sha512-Ab+/9=}",
  "",
].join("\n");
const RESOLUTION_LINE = "    resolution: {integrity: sha512-Ab+/9=}";
const VERSION_LINE = "        version: link:packages/kernel";

/** `B` with its line `line` replaced by `replacement`. */
function replaced(line: string, replacement: string): string {
  expect(B.split("\n")).toContain(line);
  return B.split("\n").map((each) => (each === line ? replacement : each)).join("\n");
}

const lockfile = (message: string): { code: string; message: string } => ({ code: "BOX_CI_LOCKFILE", message });

describe("REQ-048/S-5 the lockfile", () => {
  it("REQ-048/S-5/AC-8 accepts registry integrities and a link inside the repository, and refuses any other resolution", () => {
    expect(lockfileProblems(B)).toEqual([]);
    for (const line of [
      "    resolution: {integrity: sha512-Ab, tarball: https://evil.example/x.tgz}",
      "    resolution: {commit: abc, repo: https://github.com/x/y, type: git}",
      "    resolution:",
      "    'resolution': {tarball: x}",
      '    "resol\\u0075tion": {tarball: x}',
    ]) {
      expect(plain(lockfileProblems(replaced(RESOLUTION_LINE, line))), line).toEqual([
        lockfile("packages.y@1.0.0.resolution: resolution is not one registry integrity"),
      ]);
    }
  });

  it("REQ-048/S-5/AC-8 refuses file: and a link: that is not a relative path inside the repository, read whole", () => {
    expect(plain(lockfileProblems(replaced(VERSION_LINE, "        version: file:../x")))).toEqual([
      lockfile("importers...devDependencies.x.version: file: is refused"),
    ]);
    for (const line of [
      "        version: link:/etc",
      "        version: link:../outside",
      "        version: link:a /../../x",
      "        version: link:a)/../../x",
      "        version: link:packages\n          /../../x",
    ]) {
      expect(plain(lockfileProblems(replaced(VERSION_LINE, line))), line).toEqual([
        lockfile("importers...devDependencies.x.version: link: must be a relative path inside the repository"),
      ]);
    }
    // A resolution value holding file: or link: gets the first reason that applies, not the resolution one.
    expect(plain(lockfileProblems(replaced(RESOLUTION_LINE, "    resolution: file:../x")))).toEqual([
      lockfile("packages.y@1.0.0.resolution: file: is refused"),
    ]);
    expect(plain(lockfileProblems(replaced(RESOLUTION_LINE, "    resolution: link:/etc")))).toEqual([
      lockfile("packages.y@1.0.0.resolution: link: must be a relative path inside the repository"),
    ]);
  });

  it("REQ-048/S-5/AC-8 refuses an anchor, an explicit tag and a second document", () => {
    for (const text of [
      replaced(VERSION_LINE, "        version: &v link:packages/kernel"),
      replaced(VERSION_LINE, "        version: !!str link:packages/kernel"),
      `${B}---\nz: 1\n`,
    ]) {
      expect(plain(lockfileProblems(text)), text).toEqual([lockfile("pnpm-lock.yaml: not one plain YAML document")]);
    }
  });
});

const KERNEL = "link:../kernel";
const LINK_REFUSED = "link: must be a relative path inside the repository";

/** A lockfile where `importer` depends on `k` at `version` in `section`, beside the importers `others`. */
function workspace(version: string, { importer = "packages/core", others = ["packages/kernel"], section = "dependencies" } = {}): string {
  return [
    "lockfileVersion: '9.0'",
    "importers:",
    `  ${importer}:`,
    `    ${section}:`,
    "      k:",
    "        specifier: workspace:*",
    `        version: ${version}`,
    ...others.map((other) => `  ${other}: {}`),
    "",
  ].join("\n");
}

const refusedAt = (place: string): { code: string; message: string }[] => [lockfile(`${place}: ${LINK_REFUSED}`)];

describe("REQ-048/S-5 the lockfile's links between workspace packages", () => {
  it("REQ-048/S-5/AC-8 accepts a link that climbs from its importer to another importer of the lockfile", () => {
    for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
      expect(lockfileProblems(workspace(KERNEL, { section })), section).toEqual([]);
    }
    expect(lockfileProblems(workspace("link:../../packages/kernel"))).toEqual([]);
    expect(lockfileProblems(workspace("link:../../../packages/kernel", { importer: "apps/web/ui" }))).toEqual([]);
    expect(lockfileProblems(workspace("link:..", { importer: "packages/kernel/demo" }))).toEqual([]);
  });

  it("REQ-048/S-5/AC-8 refuses a climbing link whose target is not another importer", () => {
    const place = "importers.packages/core.dependencies.k.version";
    expect(plain(lockfileProblems(workspace(KERNEL, { others: [] })))).toEqual(refusedAt(place));
    expect(plain(lockfileProblems(workspace("link:../core")))).toEqual(refusedAt(place));
    expect(plain(lockfileProblems(workspace("link:../constructor")))).toEqual(refusedAt(place));
    expect(plain(lockfileProblems(workspace("link:../..", { others: ["."] })))).toEqual(refusedAt(place));
    // Only the `version` of an accepted entry is let through, not its other texts.
    const climbingSpecifier = workspace(KERNEL).replace("specifier: workspace:*", "specifier: link:../../../x");
    expect(plain(lockfileProblems(climbingSpecifier))).toEqual(refusedAt("importers.packages/core.dependencies.k.specifier"));
    // An empty key is no folder pnpm writes: reaching the root does not make it an importer.
    expect(plain(lockfileProblems(workspace("link:..", { importer: "x", others: ["''"] })))).toEqual(refusedAt("importers.x.dependencies.k.version"));
  });

  it("REQ-048/S-5/AC-8 refuses a link that climbs above the root or is not ups followed by plain folders", () => {
    // Each of these would reach an importer if climbing above the root or a later `..` were let through.
    const others = ["packages/kernel", "x"];
    for (const version of [
      "link:../../../x",
      "link:../../packages/../../x",
      "link:../kernel/../kernel",
      "link:./../kernel",
      "link:../kernel/.",
      "link:../kernel/",
      "link:..//kernel",
      "link:../kernel x",
      "link:../kernel\n          /../../x",
      "link:../kernel#/../../x",
      '"link:../kernel #/../../x"',
    ]) {
      expect(plain(lockfileProblems(workspace(version, { others }))), version).toEqual(refusedAt("importers.packages/core.dependencies.k.version"));
    }
    // Here the target is an importer: only one condition of the rule refuses each of these.
    for (const [version, target] of [
      ["link:../../../x", "packages/x"],
      ["link:../../packages/../../x", "packages/../../x"],
      ["link:../kernel(r@1)", "packages/kernel(r@1)"],
    ] as const) {
      expect(plain(lockfileProblems(workspace(version, { others: [target] }))), version).toEqual(refusedAt("importers.packages/core.dependencies.k.version"));
    }
    expect(plain(lockfileProblems(workspace("file:../kernel")))).toEqual([lockfile("importers.packages/core.dependencies.k.version: file: is refused")]);
  });

  it("REQ-048/S-5/AC-8 refuses a climbing link from an importer whose key is not plain folders", () => {
    for (const [importer, target] of [
      ["../x", "../kernel"],
      ["packages/../..", "packages/../kernel"],
      ["packages/./core", "packages/./kernel"],
      ["packages//core", "packages//kernel"],
    ] as const) {
      expect(plain(lockfileProblems(workspace(KERNEL, { importer, others: [target] }))), importer).toEqual(
        refusedAt(`importers.${importer}.dependencies.k.version`),
      );
    }
    expect(plain(lockfileProblems(workspace("link:../kernel", { importer: ".", others: ["kernel"] })))).toEqual(
      refusedAt("importers...dependencies.k.version"),
    );
  });

  it("REQ-048/S-5/AC-8 refuses the same climbing link anywhere but an importer's dependency version", () => {
    const kernel = "  packages/kernel: {}";
    const entry = "{dependencies: {k: {version: 'link:../kernel'}}}";
    for (const [lines, place] of [
      [["importers:", kernel, `packages: {packages/core: ${entry}}`], "packages.packages/core.dependencies.k.version"],
      [["importers:", kernel, `snapshots: {packages/core: ${entry}}`], "snapshots.packages/core.dependencies.k.version"],
      [["importers:", kernel, `overrides: {packages/core: ${entry}}`], "overrides.packages/core.dependencies.k.version"],
      [["importers:", kernel, "overrides: {k: 'link:../kernel'}"], "overrides.k"],
      [["importers:", kernel, `importers.packages/core: ${entry}`], "importers.packages/core.dependencies.k.version"],
      [["importers:", kernel, "  packages/core: {peerDependencies: {k: {version: 'link:../kernel'}}}"], "importers.packages/core.peerDependencies.k.version"],
      [["importers:", kernel, "  packages/core: {dependencies: {k: {specifier: 'link:../kernel'}}}"], "importers.packages/core.dependencies.k.specifier"],
      [["importers:", kernel, "  packages/core: {dependencies: {k: 'link:../kernel'}}"], "importers.packages/core.dependencies.k"],
      [["importers:", kernel, "  packages/core: {dependencies: {k: {a: {version: 'link:../kernel'}}}}"], "importers.packages/core.dependencies.k.a.version"],
      [["importers:", kernel, "  packages/core: {dependencies: [{version: 'link:../kernel'}]}"], "importers.packages/core.dependencies.0.version"],
    ] as const) {
      expect(plain(lockfileProblems(["lockfileVersion: '9.0'", ...lines, ""].join("\n"))), lines.join(" ")).toEqual(refusedAt(place));
    }
  });
});

const outside = (path: string): { code: string; message: string } => ({ code: "BOX_CI_LINK", message: `${path} links outside the tree` });

describe("REQ-048/S-5 committed links", () => {
  it("REQ-048/S-5/AC-14 accepts a link that stays in the tree", () => {
    expect(treeLinkProblems([{ path: "docs/a", target: "../README.md" }])).toEqual([]);
  });

  it("REQ-048/S-5/AC-14 refuses an absolute link, one that climbs out, one that goes through a link out, a loop and a link named node_modules", () => {
    expect(plain(treeLinkProblems([{ path: "a", target: "/etc/factory-box/secrets/status-token" }]))).toEqual([outside("a")]);
    expect(plain(treeLinkProblems([{ path: "a/b", target: "../../x" }]))).toEqual([outside("a/b")]);
    expect(plain(treeLinkProblems([{ path: "a/b", target: ".." }, { path: "c", target: "a/b/.." }]))).toEqual([outside("c")]);
    expect(plain(treeLinkProblems([{ path: "x", target: "y" }, { path: "y", target: "x" }]))).toEqual([outside("x"), outside("y")]);
    expect(plain(treeLinkProblems([{ path: "packages/k/node_modules", target: "../../node_modules" }]))).toEqual([
      { code: "BOX_CI_LINK", message: "packages/k/node_modules is a link named node_modules" },
    ]);
  });
});

describe("REQ-048/S-5 the checks' sandbox options", () => {
  it("REQ-048/S-5/AC-11 boxCheckOptions gives the work root, the timeout, the hidden secrets, no git and the project text, nothing else", () => {
    expect(boxCheckOptions("/w", { id: "a", command: "x", timeoutMin: 2 }, "p: 1\n")).toStrictEqual({
      root: "/w",
      timeoutMs: 120000,
      hidden: ["/etc/factory-box/secrets"],
      noGit: true,
      projectText: "p: 1\n",
    });
  });
});

const BUBBLEWRAP_09 = {
  bwrap: { path: "/usr/bin/bwrap", uid: 0, mode: 0o100755, file: true },
  socat: { path: "/usr/bin/socat", uid: 0, mode: 0o100755, file: true },
  version: "bubblewrap 0.9.0",
  probe: { code: 0, output: "n1\n", nonce: "n1" },
  agentTools: { bwrap: "/usr/bin/bwrap", socat: "/usr/bin/socat" },
};

describe("REQ-048/S-5 the box's toolchain check", () => {
  it("REQ-048/S-5/AC-15 fx box ci needs no sandbox, so bubblewrap 0.9.0 runs commands and only agents are refused", () => {
    expect(requiredTools(["box", "ci"])).toEqual(["node", "git", "pnpm"]);
    expect(sandboxProblems({ platform: "linux", sandboxExec: false, linux: BUBBLEWRAP_09 }, "command")).toEqual([]);
    expect(plain(sandboxProblems({ platform: "linux", sandboxExec: false, linux: BUBBLEWRAP_09 }, "agent"))).toEqual([
      {
        code: "ENGINE_SANDBOX_UNAVAILABLE",
        message: "agents need bubblewrap >= 0.12.0 on Linux (CVE-2026-87766); found bubblewrap 0.9.0; commands still run",
      },
    ]);
  });
});

/** The `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>` pairs of an environment, sorted by key. */
function configPairs(vars: Readonly<Record<string, string | undefined>>): [string, string | undefined][] {
  return Object.keys(vars)
    .filter((name) => name.startsWith("GIT_CONFIG_KEY_"))
    .map((name): [string, string | undefined] => [vars[name] ?? "", vars[name.replace("_KEY_", "_VALUE_")]])
    .sort(([a], [b]) => (a < b ? -1 : 1));
}

describe("REQ-062/S-4 the environment of the fetch", () => {
  const url = "https://github.com/o/r";
  const token = `github_pat_${"T".repeat(82)}`;
  const withoutToken: [string, string][] = [
    ["credential.helper", ""],
    ["http.followRedirects", "false"],
    [`http.${url}.followRedirects`, "false"],
  ];

  it("REQ-062/S-4/AC-1 with a token gives the four settings, the header holding the base64 of x-access-token:<token>", () => {
    const vars = fetchEnv(url, token);
    const header = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
    expect(vars["GIT_TERMINAL_PROMPT"]).toBe("0");
    expect(vars["GIT_CONFIG_COUNT"]).toBe("4");
    expect(configPairs(vars)).toEqual([...withoutToken.slice(0, 2), [`http.${url}.extraHeader`, header], ...withoutToken.slice(2)]);
    for (const n of [0, 1, 2, 3]) expect(vars[`GIT_CONFIG_KEY_${String(n)}`], String(n)).toBeDefined();
  });

  it("REQ-062/S-4/AC-1 with null gives three settings and no header", () => {
    const vars = fetchEnv(url, null);
    expect(vars["GIT_TERMINAL_PROMPT"]).toBe("0");
    expect(vars["GIT_CONFIG_COUNT"]).toBe("3");
    expect(configPairs(vars)).toEqual(withoutToken);
    expect(JSON.stringify(vars)).not.toMatch(/authorization|extraheader/i);
  });
});

describe("REQ-048/S-5 the text kept for a check that did not pass", () => {
  const check = { id: "test-box", command: "pnpm test:box", timeoutMin: 20 };

  it("REQ-048/S-5 says timed out, removes terminal sequences, control and format characters", () => {
    const output = "\u001b]0;title\u0007\u001b[2Ja\rb\u202ec\td\n";
    expect(checkLog(check, { code: 1, timedOut: true, output })).toBe("check test-box: pnpm test:box\ntimed out after 20 min\n--- failing lines (0)\n--- output\nabc\td\n");
  });

  it("REQ-048/S-5 keeps every failing line's name when the output is cut to its last lines", () => {
    const names = Array.from({ length: 150 }, (_, n) => ` × failed ${String(n)}`);
    const output = `${names.join("\n")}\n${`${"x".repeat(99)}\n`.repeat(1000)}end\n`;
    const text = checkLog(check, { code: 1, timedOut: false, output });
    expect(text).toContain("--- failing lines (150, the first 100)\n × failed 0\n");
    expect(text).toContain(" × failed 99\n--- last lines (the start is cut)\n");
    expect(text).not.toContain("failed 100");
    expect(text.endsWith("end\n")).toBe(true);
    expect(text.split("--- last lines (the start is cut)\n")[1]?.length).toBe(65536);
    expect(text.length).toBeLessThan(70000);
  });

  it("REQ-048/S-5 bounds the text when the output is one long line, or names a failing test with one", () => {
    const flat = checkLog(check, { code: 1, timedOut: false, output: "x".repeat(300000) });
    expect(flat.split("--- last lines (the start is cut)\n")[1]).toBe("x".repeat(65536));
    const ended = checkLog(check, { code: 1, timedOut: false, output: `${"x".repeat(300000)}\n` });
    expect(ended.split("--- last lines (the start is cut)\n")[1]).toBe(`${"x".repeat(65535)}\n`);
    const named = checkLog(check, { code: 1, timedOut: false, output: ` FAIL ${"y".repeat(300000)}\nend\n` });
    expect(named).toContain(`--- failing lines (1)\n FAIL ${"y".repeat(494)}\n--- last lines`);
    expect(named.length).toBeLessThan(67000);
  });
});
