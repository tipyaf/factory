// needs-macos (not on CI): it runs the real Opengrep, which hosted CI does not install
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { sastArgs } from "../../../src/check/sast.ts";
import { repoRoot, run } from "../../support/temp-workspace.ts";

// These tests run the real `opengrep` of the PATH: only it can tell what a rule matches. Without it they fail, they are not skipped.
const RULES_FILE = join(repoRoot, "packages", "kernel", "sast", "rules.yaml");

type Samples = Readonly<Record<string, readonly string[]>>;

interface Report {
  readonly results: readonly { readonly check_id: string; readonly path: string }[];
  readonly errors: readonly { readonly level?: string }[];
}

/** Scans the samples in a fresh folder with the shipped rules; gives the sorted files each rule reports in. */
async function scan(samples: Samples): Promise<(rule: string) => string[]> {
  const parent = await mkdtemp(join(tmpdir(), "fx-sast-rules-"));
  try {
    const [home, tree] = [join(parent, "home"), join(parent, "tree")];
    await mkdir(home);
    await mkdir(tree);
    await writeFile(join(tree, ".semgrepignore"), "");
    for (const [path, lines] of Object.entries(samples)) {
      await mkdir(dirname(join(tree, path)), { recursive: true });
      await writeFile(join(tree, path), `${lines.join("\n")}\n`);
    }
    const { code, stdout, stderr } = await run("opengrep", sastArgs(RULES_FILE), tree, { HOME: home });
    expect(code, stderr + stdout).toBe(0);
    const report = JSON.parse(stdout) as Report;
    expect(report.errors.filter((error) => error.level === "error")).toEqual([]);
    return (rule) => [...new Set(report.results.filter((hit) => hit.check_id.endsWith(`.${rule}`)).map((hit) => hit.path.replace(/^\.\//, "")))].sort();
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

/** The sorted files of the samples, without those that hold only safe code and without the callers of a helper. */
function unsafe(samples: Samples): string[] {
  return Object.keys(samples).filter((path) => !/(?:safe|caller)[^/]*\.ts$/.test(path)).sort();
}

const SHELL: Samples = {
  // The callback is the last argument.
  "callback/control.ts": ['import { execFile } from "node:child_process";', 'export function f(d: string) { execFile("ls", [`${d}`], { shell: true }); }'],
  "callback/args.ts": ['import { execFile } from "node:child_process";', 'export function f(d: string, done: () => void) { execFile("ls", [`${d}`], { shell: true }, done); }'],
  "callback/program.ts": ['import { execFile } from "node:child_process";', "export function f(d: string, done: () => void) { execFile(`ls ${d}`, { shell: true }, done); }"],
  "callback/safe.ts": ['import { execFile } from "node:child_process";', 'export function f(d: string, done: () => void) { execFile("ls", [`${d}`], { shell: false }, done); }'],
  // The value comes from a file or a folder name.
  "read/control.ts": ['import { execSync } from "node:child_process";', 'import { readFileSync } from "node:fs";', 'export function f() { execSync(readFileSync("cmd.txt", "utf8")); }'],
  "read/file.ts": ['import { execSync } from "node:child_process";', 'import * as fs from "node:fs";', 'export function f() { execSync(fs.readFileSync("cmd.txt", "utf8")); }'],
  "read/promise.ts": ['import { execSync } from "node:child_process";', 'import fsp from "node:fs/promises";', 'export async function f() { execSync(await fsp.readFile("cmd.txt", "utf8")); }'],
  "read/folder.ts": ['import { execSync } from "node:child_process";', 'import fs from "node:fs";', 'export function f() { for (const name of fs.readdirSync(".")) execSync(name); }'],
  // The joined list is written in place, held in a variable, or a parameter.
  "join/control.ts": ['import { execSync } from "node:child_process";', 'export function f(d: string) { execSync(["ls", d].join(" ")); }'],
  "join/variable.ts": ['import { execSync } from "node:child_process";', "export function f(d: string) {", '  const parts = ["ls", d];', '  execSync(parts.join(" "));', "}"],
  "join/parameter.ts": ['import { execSync } from "node:child_process";', 'export function f(parts: string[]) { execSync(parts.join(" ")); }'],
  // The options are written in place, held in a constant, or spread.
  "options/control.ts": ['import { spawn } from "node:child_process";', "export function f(d: string) { spawn(`ls ${d}`, { shell: true }); }"],
  "options/constant.ts": ['import { spawn } from "node:child_process";', "const options = { shell: true };", "export function f(d: string) { spawn(`ls ${d}`, options); }"],
  "options/spread.ts": ['import { spawn } from "node:child_process";', "const options = { shell: true };", "export function f(d: string) { spawn(`ls ${d}`, [], { ...options }); }"],
  "options/safe.ts": ['import { spawn } from "node:child_process";', "const options = { shell: false };", "export function f(d: string) { spawn(`ls ${d}`, options); }"],
};

const HELPERS: Samples = {
  "named.ts": ['import { spawn } from "node:child_process";', "export function runNamed(program: string, args: string[]) { return spawn(program, args); }"],
  "namespace.ts": ['import * as cp from "node:child_process";', "export function runNamespace(program: string, args: string[]) { return cp.spawn(program, args); }"],
  "default.ts": ['import cp from "node:child_process";', "export function runDefault(program: string, args: string[]) { return cp.execFileSync(program, args); }"],
  "renamed.ts": ['import { spawn as start } from "node:child_process";', "export function runRenamed(program: string, args: string[]) { return start(program, args); }"],
  "safe.ts": ['import * as cp from "node:child_process";', "export function runSafe(program: string, args: string[]) { return cp.spawn(program, args); }"],
  "caller.ts": [
    'import { runNamed } from "./named.ts";',
    'import { runNamespace } from "./namespace.ts";',
    'import { runDefault } from "./default.ts";',
    'import { runRenamed } from "./renamed.ts";',
    'import { runSafe } from "./safe.ts";',
    'export function a() { runNamed("sh", ["-c", "true"]); }',
    'export function b() { runNamespace("sh", ["-c", "true"]); }',
    'export function c() { runDefault("sh", ["-c", "true"]); }',
    'export function d() { runRenamed("sh", ["-c", "true"]); }',
    'export function e() { runSafe("ls", ["-l"]); }',
  ],
};

const CODE: Samples = {
  "vm/control.ts": ['import vm from "node:vm";', "export function f(d: string) { vm.runInContext(`go(${d})`, vm.createContext()); }"],
  "vm/named.ts": ['import { createContext, runInContext } from "node:vm";', "export function f(d: string) { runInContext(`go(${d})`, createContext()); }"],
  "vm/renamed.ts": ['import { runInNewContext as run } from "node:vm";', "export function f(d: string) { run(`go(${d})`); }"],
  "vm/namespace.ts": ['import * as nodeVm from "node:vm";', "export function f(d: string) { nodeVm.runInNewContext(`go(${d})`); }"],
  "vm/safe.ts": ['import * as nodeVm from "node:vm";', 'export function f() { nodeVm.runInNewContext("go()"); }'],
};

const HASHES: Samples = {
  "import/control.ts": ['import { createHash } from "node:crypto";', 'export function f(password: string) { return createHash("sha256").update(password).digest("hex"); }'],
  "import/namespace.ts": ['import * as crypto from "node:crypto";', 'export function f(password: string) { return crypto.createHash("sha256").update(password).digest("hex"); }'],
  "import/default.ts": ['import crypto from "node:crypto";', 'export function f(password: string) { return crypto.createHash("md5").update(password).digest("hex"); }'],
  "import/safe.ts": ['import crypto from "node:crypto";', 'export function f(title: string) { return crypto.createHash("sha256").update(title).digest("hex"); }'],
  "name/control-variable.ts": ['import { createHash } from "node:crypto";', 'export function f(db_password: string) { return createHash("sha256").update(db_password).digest("hex"); }'],
  "name/control-brackets.ts": ['import { createHash } from "node:crypto";', 'export function f() { return createHash("sha256").update(process.env["DB_PASSWORD"]!).digest("hex"); }'],
  "name/env.ts": ['import { createHash } from "node:crypto";', 'export function f() { return createHash("sha256").update(process.env.DB_PASSWORD!).digest("hex"); }'],
  "name/property.ts": ['import { createHash } from "node:crypto";', 'export function f(o: { db_password: string }) { return createHash("sha256").update(o.db_password).digest("hex"); }'],
  "name/safe.ts": ['import { createHash } from "node:crypto";', 'export function f(o: { db_name: string }) { return createHash("sha256").update(o.db_name).digest("hex"); }'],
};

describe("REQ-062/S-2 what the shipped rules report", () => {
  it("REQ-062/S-2/AC-1 reports a shell in each form of the call, its options, its value and its helper", async () => {
    const [shell, helpers] = [await scan(SHELL), await scan(HELPERS)];
    expect({ shell: shell("shell-from-value"), helpers: helpers("shell-through-helper") }).toEqual({ shell: unsafe(SHELL), helpers: unsafe(HELPERS) });
  });

  it("REQ-062/S-2/AC-1 reports code and hashed secrets under each import form and name", async () => {
    const [code, hashes] = [await scan(CODE), await scan(HASHES)];
    expect({ code: code("code-from-value"), hashes: hashes("secret-to-fast-hash") }).toEqual({ code: unsafe(CODE), hashes: unsafe(HASHES) });
  });
});
