import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, symlinkSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

const SYSTEM_DIRS = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
const SYSTEM_PATH = SYSTEM_DIRS.join(":");
const SIGNERS_LINE = /^factory-release namespaces="factory-manifest" ssh-ed25519 (REPLACE_WITH_RELEASE_KEY|[A-Za-z0-9+/]+={0,2})$/;

// The mktemp of recent macOS ignores TMPDIR when given no template, and the sandbox refuses its default folder: the
// fixture's mktemp gives the real one a template under TMPDIR then. Linux honours TMPDIR, so nothing changes there.
const MKTEMP_SHIM = `for arg in "$@"; do case "$arg" in *XXX*) exec 'REAL' "$@";; esac; done
case " $* " in *" -d "*) exec 'REAL' -d "\${TMPDIR:-/tmp}/tmp.XXXXXXXX";; esac
exec 'REAL' "\${TMPDIR:-/tmp}/tmp.XXXXXXXX"`;

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

interface Fixture {
  readonly root: string;
  readonly home: string;
  /** The folder served as `BASE_URL`: it holds one `v<V>/` folder per release. */
  readonly rel: string;
  /** Fake `limactl` and `jq`, and the recording `curl` when asked. */
  readonly bin: string;
  /** The folder the installer is started from. */
  readonly work: string;
  readonly marker: string;
  readonly key: string;
  readonly otherKey: string;
  readonly publicKey: string;
  readonly curlLog: string;
}

interface Ran {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function realTool(name: string): string {
  return execFileSync("/bin/sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).trim();
}

async function writeScript(path: string, body: string): Promise<void> {
  await writeFile(path, `#!/bin/sh\n${body}\n`);
  await chmod(path, 0o755);
}

async function fixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "fx-installer-"));
  roots.push(root);
  const fx = {
    root,
    home: join(root, "home"),
    rel: join(root, "rel"),
    bin: join(root, "bin"),
    work: join(root, "work"),
    marker: join(root, "marker"),
    key: join(root, "keys", "release"),
    otherKey: join(root, "keys", "other"),
    curlLog: join(root, "curl.log"),
  };
  for (const dir of [fx.home, fx.rel, fx.bin, fx.work, join(root, "keys")]) await mkdir(dir, { recursive: true });
  for (const key of [fx.key, fx.otherKey]) execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", key]);
  const publicKey = (await readFile(`${fx.key}.pub`, "utf8")).split(" ")[1] ?? "";
  await writeScript(join(fx.bin, "limactl"), "exit 0");
  await writeScript(join(fx.bin, "jq"), "exit 0");
  await writeScript(join(fx.bin, "mktemp"), MKTEMP_SHIM.replaceAll("REAL", realTool("mktemp")));
  return { ...fx, publicKey };
}

/** Puts a recording `curl` first on the fixture's `PATH`: it logs each call, then runs the real one. */
async function recordCurl(fx: Fixture): Promise<void> {
  await writeScript(join(fx.bin, "curl"), `echo "$*" >> '${fx.curlLog}'\nexec '${realTool("curl")}' "$@"`);
}

/** A folder of links to every system tool except `without`, so that a `PATH` made of it lacks exactly those. */
function toolsWithout(fx: Fixture, without: readonly string[]): string {
  const dir = join(fx.root, `tools-${without.join("-")}`);
  execFileSync("mkdir", ["-p", dir]);
  for (const systemDir of SYSTEM_DIRS) {
    if (!existsSync(systemDir)) continue;
    for (const name of readdirSync(systemDir)) {
      const link = join(dir, name);
      if (without.includes(name) || existsSync(link)) continue;
      symlinkSync(join(systemDir, name), link);
    }
  }
  return dir;
}

interface ReleaseOptions {
  readonly version: string;
  readonly manifest?: (lines: readonly string[]) => readonly string[];
  readonly namespace?: string;
  readonly signWith?: string;
  readonly boxUpExit?: number;
}

function sh(command: string, args: readonly string[], cwd: string, env: Readonly<Record<string, string>>, input?: string): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { TMPDIR: tmpdir(), ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(input ?? "");
  });
}

function releaseDir(fx: Fixture, version: string): string {
  return join(fx.rel, `v${version}`);
}

async function buildTarball(fx: Fixture, version: string, boxUpExit: number, extra: boolean): Promise<string> {
  const stage = await mkdtemp(join(fx.root, "stage-"));
  const host = join(stage, `factory-box-${version}`, "box", "host");
  await mkdir(host, { recursive: true });
  await writeFile(join(host, "box-up.sh"), `#!/bin/bash\nprintf '%s\\n' "$0" > '${fx.marker}'\nexit ${String(boxUpExit)}\n`);
  await chmod(join(host, "box-up.sh"), 0o755);
  if (extra) await writeFile(join(host, "extra.txt"), "planted\n");
  const tarball = join(releaseDir(fx, version), `factory-box-${version}.tar.gz`);
  await mkdir(releaseDir(fx, version), { recursive: true });
  execFileSync("tar", ["-czf", tarball, "-C", stage, `factory-box-${version}`], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  return tarball;
}

function sha256(path: string): string {
  return execFileSync("shasum", ["-a", "256", path], { encoding: "utf8" }).split(" ")[0] ?? "";
}

function sign(key: string, namespace: string, file: string): void {
  execFileSync("ssh-keygen", ["-Y", "sign", "-f", key, "-n", namespace, file], { stdio: "ignore" });
}

/** Publishes a release under `rel/v<V>/`: the tarball, its signed manifest and the signature. */
async function publish(fx: Fixture, options: ReleaseOptions): Promise<void> {
  const { version } = options;
  const tarball = await buildTarball(fx, version, options.boxUpExit ?? 0, false);
  const lines = [`version=${version}`, `tarball=factory-box-${version}.tar.gz`, `sha256=${sha256(tarball)}`];
  const manifest = join(releaseDir(fx, version), "manifest");
  await writeFile(manifest, `${(options.manifest?.(lines) ?? lines).join("\n")}\n`);
  await rm(`${manifest}.sig`, { force: true });
  sign(options.signWith ?? fx.key, options.namespace ?? "factory-manifest", manifest);
}

function replaceSetting(text: string, name: string, value: string): string {
  const line = new RegExp(`^${name}=(?:"[^"\\n]*"|'[^']*')$`, "m");
  if (!line.test(text)) throw new Error(`scripts/install.sh holds no ${name}="…" line`);
  return text.replace(line, () => `${name}=${value}`);
}

async function shippedInstaller(): Promise<string> {
  return readFile(join(repoRoot, "scripts", "install.sh"), "utf8");
}

/** The text of the installer with its settings pointed at the fixture: a `file://` folder, `=file` and the test key. */
async function installerText(fx: Fixture, settings: { readonly sshKeygen?: string } = {}): Promise<string> {
  let text = await shippedInstaller();
  text = replaceSetting(text, "BASE_URL", `"file://${fx.rel}"`);
  text = replaceSetting(text, "CURL_PROTO", '"=file"');
  text = replaceSetting(text, "ALLOWED_SIGNERS", `'factory-release namespaces="factory-manifest" ssh-ed25519 ${fx.publicKey}'`);
  if (settings.sshKeygen !== undefined) text = replaceSetting(text, "SSH_KEYGEN", `"${settings.sshKeygen}"`);
  return text;
}

async function installerCopy(fx: Fixture, settings: { readonly sshKeygen?: string } = {}): Promise<string> {
  const copy = join(fx.root, "install.sh");
  await writeFile(copy, await installerText(fx, settings));
  return copy;
}

function fixturePath(fx: Fixture): string {
  return `${fx.bin}:${SYSTEM_PATH}`;
}

function install(fx: Fixture, copy: string, args: readonly string[], env: Readonly<Record<string, string>> = {}): Promise<Ran> {
  return sh("/bin/bash", [copy, ...args], fx.work, { HOME: fx.home, PATH: fixturePath(fx), ...env });
}

function recordPath(fx: Fixture): string {
  return join(fx.home, ".config", "factory-box", "installed-version");
}

function releasesPath(fx: Fixture): string {
  return join(fx.home, ".local", "share", "factory-box", "releases");
}

async function writeRecord(fx: Fixture, content: string): Promise<void> {
  await mkdir(join(fx.home, ".config", "factory-box"), { recursive: true });
  await writeFile(recordPath(fx), content);
}

async function textOf(path: string): Promise<string | undefined> {
  return readFile(path, "utf8").then(
    (text) => text,
    () => undefined,
  );
}

function leftovers(fx: Fixture, version: string): { marker: boolean; record: boolean; release: boolean } {
  return {
    marker: existsSync(fx.marker),
    record: existsSync(recordPath(fx)),
    release: existsSync(join(releasesPath(fx), version)),
  };
}

function hasReason(stderr: string): boolean {
  return /^factory-box install: \S/m.test(stderr);
}

describe("scripts/install.sh", () => {
  it("REQ-051/S-6/AC-1 installs a good release, runs its box-up.sh, and does the same when run again", async () => {
    const fx = await fixture();
    await publish(fx, { version: "1.2.3" });
    const copy = await installerCopy(fx);
    for (const round of [1, 2]) {
      await rm(fx.marker, { force: true });
      const ran = await install(fx, copy, ["1.2.3"]);
      expect({ round, code: ran.code, stderr: ran.stderr }).toEqual({ round, code: 0, stderr: ran.stderr });
      expect((await textOf(fx.marker))?.trim().endsWith("/.local/share/factory-box/releases/1.2.3/box/host/box-up.sh")).toBe(true);
      expect(existsSync(join(releasesPath(fx), "1.2.3", "box", "host", "box-up.sh"))).toBe(true);
      expect((await textOf(recordPath(fx)))?.trim()).toBe("1.2.3");
    }
  });

  it("REQ-051/S-6/AC-1 exits with the exit code of the box-up.sh it runs", async () => {
    const fx = await fixture();
    await publish(fx, { version: "1.2.3", boxUpExit: 7 });
    const ran = await install(fx, await installerCopy(fx), ["1.2.3"]);
    expect(ran.code).toBe(7);
    expect(existsSync(fx.marker)).toBe(true);
  });

  it("REQ-051/S-6/AC-2 a changed manifest, a foreign key, a changed signature or the bootstrap namespace runs nothing", async () => {
    const cases: [string, (fx: Fixture) => Promise<void>][] = [
      [
        "(a) changed manifest",
        async (fx) => {
          await publish(fx, { version: "1.2.3" });
          const manifest = join(releaseDir(fx, "1.2.3"), "manifest");
          const text = await readFile(manifest, "utf8");
          const last = text.trimEnd().slice(-1);
          await writeFile(manifest, `${text.trimEnd().slice(0, -1)}${last === "0" ? "1" : "0"}\n`);
        },
      ],
      ["(c) another key", async (fx) => publish(fx, { version: "1.2.3", signWith: fx.otherKey })],
      [
        "(d) changed manifest.sig",
        async (fx) => {
          await publish(fx, { version: "1.2.3" });
          const sig = join(releaseDir(fx, "1.2.3"), "manifest.sig");
          const lines = (await readFile(sig, "utf8")).split("\n");
          const at = lines.findIndex((line) => line.startsWith("-----END")) - 1;
          const line = lines[at] ?? "";
          lines[at] = `${line.slice(0, 10)}${line[10] === "A" ? "B" : "A"}${line.slice(11)}`;
          await writeFile(sig, lines.join("\n"));
        },
      ],
      ["(e) namespace factory-bootstrap-1.2.3", async (fx) => publish(fx, { version: "1.2.3", namespace: "factory-bootstrap-1.2.3" })],
    ];
    for (const [name, tamper] of cases) {
      const fx = await fixture();
      await tamper(fx);
      const ran = await install(fx, await installerCopy(fx), ["1.2.3"]);
      expect({ name, code: ran.code, reason: hasReason(ran.stderr) }).toEqual({ name, code: 1, reason: true });
      expect({ name, ...(leftovers(fx, "1.2.3")) }).toEqual({ name, marker: false, record: false, release: false });
    }
  });

  it("REQ-051/S-6/AC-2 a changed tarball or a signed manifest with a wrong version, an escaping tarball or a fourth line runs nothing", async () => {
    const cases: [string, (fx: Fixture) => Promise<void>][] = [
      [
        "(b) changed tarball",
        async (fx) => {
          await publish(fx, { version: "1.2.3" });
          await buildTarball(fx, "1.2.3", 0, true);
        },
      ],
      [
        "(f) version=1.2.4",
        async (fx) => publish(fx, { version: "1.2.3", manifest: (lines) => lines.map((line) => (line === "version=1.2.3" ? "version=1.2.4" : line)) }),
      ],
      [
        "(g) tarball=../x.tar.gz",
        async (fx) =>
          publish(fx, { version: "1.2.3", manifest: (lines) => lines.map((line) => (line.startsWith("tarball=") ? "tarball=../x.tar.gz" : line)) }),
      ],
      ["(h) a fourth line", async (fx) => publish(fx, { version: "1.2.3", manifest: (lines) => [...lines, "note=extra"] })],
    ];
    for (const [name, tamper] of cases) {
      const fx = await fixture();
      await tamper(fx);
      const ran = await install(fx, await installerCopy(fx), ["1.2.3"]);
      expect({ name, code: ran.code, reason: hasReason(ran.stderr) }).toEqual({ name, code: 1, reason: true });
      expect({ name, ...(leftovers(fx, "1.2.3")) }).toEqual({ name, marker: false, record: false, release: false });
    }
  });

  it("REQ-051/S-6/AC-3 refuses 1.2.9 after 1.2.10 and after 1.3.0, comparing number by number, and changes nothing", async () => {
    for (const recorded of ["1.2.10", "1.3.0"]) {
      const fx = await fixture();
      await publish(fx, { version: "1.2.9" });
      await writeRecord(fx, `${recorded}\n`);
      await writeFile(fx.marker, "before\n");
      const ran = await install(fx, await installerCopy(fx), ["1.2.9"]);
      expect({ recorded, code: ran.code, reason: hasReason(ran.stderr) }).toEqual({ recorded, code: 1, reason: true });
      expect(ran.stderr).toContain("downgrade");
      expect(await textOf(recordPath(fx))).toBe(`${recorded}\n`);
      expect(await textOf(fx.marker)).toBe("before\n");
      expect(existsSync(join(releasesPath(fx), "1.2.9"))).toBe(false);
    }
  });

  it("REQ-051/S-6/AC-3 installs an equal or a higher version", async () => {
    const cases: [string, string][] = [
      ["1.2.10", "1.2.10"],
      ["1.2.10", "2.0.0"],
      ["1.3.0", "2.0.0"],
      ["2.0.0", "2.0.0"],
    ];
    for (const [recorded, version] of cases) {
      const fx = await fixture();
      await publish(fx, { version });
      await writeRecord(fx, `${recorded}\n`);
      const ran = await install(fx, await installerCopy(fx), [version]);
      expect({ recorded, version, code: ran.code }).toEqual({ recorded, version, code: 0 });
      expect((await textOf(fx.marker))?.trim().endsWith(`/releases/${version}/box/host/box-up.sh`)).toBe(true);
      expect((await textOf(recordPath(fx)))?.trim()).toBe(version);
    }
  });

  it("REQ-051/S-6/AC-3 a record that is a link, a folder or not a version is refused and left unchanged", async () => {
    const cases: [string, (fx: Fixture) => Promise<void>, (fx: Fixture) => Promise<unknown>][] = [
      [
        "link",
        async (fx) => {
          await writeFile(join(fx.root, "elsewhere"), "1.0.0\n");
          await mkdir(join(fx.home, ".config", "factory-box"), { recursive: true });
          await symlink(join(fx.root, "elsewhere"), recordPath(fx));
        },
        async (fx) => ({ link: (await lstat(recordPath(fx))).isSymbolicLink(), target: await textOf(join(fx.root, "elsewhere")) }),
      ],
      [
        "folder",
        async (fx) => {
          await mkdir(recordPath(fx), { recursive: true });
        },
        async (fx) => ({ folder: (await lstat(recordPath(fx))).isDirectory() }),
      ],
      ["abc", async (fx) => writeRecord(fx, "abc\n"), async (fx) => ({ text: await textOf(recordPath(fx)) })],
    ];
    const expected: Record<string, unknown> = { link: { link: true, target: "1.0.0\n" }, folder: { folder: true }, abc: { text: "abc\n" } };
    for (const [name, plant, observe] of cases) {
      const fx = await fixture();
      await publish(fx, { version: "2.0.0" });
      await plant(fx);
      await writeFile(fx.marker, "before\n");
      const ran = await install(fx, await installerCopy(fx), ["2.0.0"]);
      expect({ name, code: ran.code, reason: hasReason(ran.stderr) }).toEqual({ name, code: 1, reason: true });
      expect({ name, record: await observe(fx) }).toEqual({ name, record: expected[name] });
      expect(await textOf(fx.marker)).toBe("before\n");
      expect(existsSync(join(releasesPath(fx), "2.0.0"))).toBe(false);
    }
  });

  it("REQ-051/S-6/AC-4 no truncated copy of the installer installs or runs anything", async () => {
    const fx = await fixture();
    await publish(fx, { version: "1.2.3" });
    const text = await installerText(fx);
    const lastLineStart = text.trimEnd().lastIndexOf("\n") + 1;
    expect(text.trimEnd().slice(lastLineStart)).toBe('main "$@"');
    const prefixes: string[] = [];
    for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) {
      if (at + 1 < text.length) prefixes.push(text.slice(0, at + 1));
    }
    for (const cut of ["main", 'main "', 'main "$@']) prefixes.push(text.slice(0, lastLineStart) + cut);
    const failures: string[] = [];
    for (const prefix of prefixes) {
      await sh("/bin/bash", ["-s", "--", "1.2.3"], fx.work, { HOME: fx.home, PATH: fixturePath(fx) }, prefix);
      const left = [fx.marker, recordPath(fx), releasesPath(fx)].filter((path) => existsSync(path));
      if (left.length > 0) failures.push(`${prefix.split("\n").at(-1) ?? ""} (${String(prefix.length)} chars) left ${left.join(", ")}`);
      for (const path of left) await rm(path, { recursive: true, force: true });
    }
    expect(failures).toEqual([]);
  });

  it("REQ-051/S-6/AC-4 the whole script on standard input without a version exits 2", async () => {
    const fx = await fixture();
    const ran = await sh("/bin/bash", ["-s"], fx.work, { HOME: fx.home, PATH: fixturePath(fx) }, await installerText(fx));
    expect(ran.code).toBe(2);
    expect(hasReason(ran.stderr)).toBe(true);
    expect(existsSync(fx.marker)).toBe(false);
  });

  it("REQ-051/S-6/AC-4 a malformed version or a second argument exits 2 and downloads nothing", async () => {
    const fx = await fixture();
    await publish(fx, { version: "1.2.3" });
    await recordCurl(fx);
    const copy = await installerCopy(fx);
    for (const args of [["1.2"], ["v1.2.3"], ["1.2.3a"], ["1.2.3", "extra"]]) {
      const ran = await install(fx, copy, args);
      expect({ args, code: ran.code }).toEqual({ args, code: 2 });
    }
    expect(existsSync(fx.curlLog)).toBe(false);
    expect(leftovers(fx, "1.2.3")).toEqual({ marker: false, record: false, release: false });
  });

  it("REQ-051/S-6/AC-5 the shipped script is pinned to https and the release signers, ends with main, and no document pipes main to bash", async () => {
    const text = await shippedInstaller();
    for (const line of [
      'BASE_URL="https://github.com/tipyaf/factory/releases/download"',
      'CURL_PROTO="=https"',
      'SSH_KEYGEN="/usr/bin/ssh-keygen"',
    ]) {
      expect(text.split("\n")).toContain(line);
    }
    for (const name of ["BASE_URL", "CURL_PROTO", "SSH_KEYGEN", "ALLOWED_SIGNERS"]) {
      expect({ name, assignments: (text.match(new RegExp(`^\\s*${name}=`, "gm")) ?? []).length }).toEqual({ name, assignments: 1 });
    }
    const signers = /^ALLOWED_SIGNERS='([^']*)'$/m.exec(text)?.[1];
    expect(signers).toBeDefined();
    const signerLines = (signers ?? "").split("\n");
    expect(signerLines.length).toBeGreaterThan(0);
    for (const line of signerLines) expect(line).toMatch(SIGNERS_LINE);
    expect(text.trimEnd().split("\n").at(-1)).toBe('main "$@"');
    for (const doc of ["README.md", "docs/install/factory-box.md"]) {
      const docText = await readFile(join(repoRoot, doc), "utf8");
      expect({ doc, pipe: /raw\.githubusercontent\.com\/tipyaf\/factory\/main[^\n]*\|\s*(sudo\s+)?(ba)?sh\b/.test(docText) }).toEqual({ doc, pipe: false });
    }
  });

  it("REQ-051/S-6/AC-5 a missing limactl, shasum or ssh-keygen exits 1 naming it before any download", async () => {
    const cases: [string, string, (fx: Fixture) => Promise<{ copy: string; path: string }>][] = [
      ["(a) no limactl", "limactl", async (fx) => {
        await rm(join(fx.bin, "limactl"));
        return { copy: await installerCopy(fx), path: `${fx.bin}:${toolsWithout(fx, ["limactl", "curl"])}` };
      }],
      ["(b) no shasum", "shasum", async (fx) => ({ copy: await installerCopy(fx), path: `${fx.bin}:${toolsWithout(fx, ["shasum", "curl"])}` })],
      ["(c) no ssh-keygen", "ssh-keygen", async (fx) => ({ copy: await installerCopy(fx, { sshKeygen: "/nonexistent/ssh-keygen" }), path: fixturePath(fx) })],
    ];
    for (const [name, tool, prepare] of cases) {
      const fx = await fixture();
      await publish(fx, { version: "1.2.3" });
      await recordCurl(fx);
      const { copy, path } = await prepare(fx);
      const ran = await install(fx, copy, ["1.2.3"], { PATH: path });
      expect({ name, code: ran.code, named: new RegExp(`^factory-box install: .*${tool}`, "m").test(ran.stderr) }).toEqual({ name, code: 1, named: true });
      expect({ name, curlCalled: existsSync(fx.curlLog) }).toEqual({ name, curlCalled: false });
      expect({ name, ...(leftovers(fx, "1.2.3")), releases: existsSync(releasesPath(fx)) }).toEqual({
        name,
        marker: false,
        record: false,
        release: false,
        releases: false,
      });
    }
  });

  it("REQ-051/S-6/AC-5 a relative PATH entry never runs a program from the caller's folder", async () => {
    const fx = await fixture();
    await publish(fx, { version: "1.2.3" });
    const planted = join(fx.root, "planted-ran");
    const fake = `echo ran >> '${planted}'\nexec '${realTool("shasum")}' "$@"`;
    // Planted in the caller's folder and in HOME too, so that a `cd "$HOME"` alone does not hide a kept `.` entry.
    await writeScript(join(fx.work, "shasum"), fake);
    await writeScript(join(fx.home, "shasum"), fake);
    const ran = await install(fx, await installerCopy(fx), ["1.2.3"], { PATH: `.:${fixturePath(fx)}` });
    expect({ code: ran.code, stderr: ran.stderr }).toEqual({ code: 0, stderr: ran.stderr });
    expect(existsSync(fx.marker)).toBe(true);
    expect(existsSync(planted)).toBe(false);
  });

  it("REQ-051/S-6/AC-2 a signed manifest of the three lines followed by empty lines runs nothing", async () => {
    const fx = await fixture();
    await publish(fx, { version: "1.2.3", manifest: (lines) => [...lines, "", ""] });
    expect((await readFile(join(releaseDir(fx, "1.2.3"), "manifest"), "utf8")).split("\n")).toHaveLength(6);
    const ran = await install(fx, await installerCopy(fx), ["1.2.3"]);
    expect({ code: ran.code, reason: hasReason(ran.stderr) }).toEqual({ code: 1, reason: true });
    expect(leftovers(fx, "1.2.3")).toEqual({ marker: false, record: false, release: false });
  });

  it("REQ-051/S-6/AC-3 a downgrade is refused when bash can write no temporary file, and when a higher version is recorded during the install", async () => {
    // (1) No writable TMPDIR, /tmp or HOME: a comparison that cannot run must refuse, not let 1.0.0 in.
    const fx = await fixture();
    const tmp = join(fx.root, "tmp");
    await mkdir(tmp);
    await writeScript(join(fx.bin, "mktemp"), MKTEMP_SHIM.replaceAll("REAL", realTool("mktemp")).replaceAll("${TMPDIR:-/tmp}", tmp));
    await publish(fx, { version: "1.0.0" });
    await writeRecord(fx, "2.0.0\n");
    await mkdir(join(fx.home, ".local", "share"), { recursive: true });
    const copy = await installerCopy(fx);
    await chmod(fx.home, 0o555);
    const ran = await install(fx, copy, ["1.0.0"], { TMPDIR: "/nonexistent" }).finally(() => chmod(fx.home, 0o755));
    expect({ code: ran.code, reason: hasReason(ran.stderr) }).toEqual({ code: 1, reason: true });
    expect(await textOf(recordPath(fx))).toBe("2.0.0\n");
    expect(existsSync(fx.marker)).toBe(false);

    // (2) 1.0.0 passes its check, then waits at its hash while 2.0.0 installs: the record must stay 2.0.0.
    const race = await fixture();
    await publish(race, { version: "1.0.0" });
    await publish(race, { version: "2.0.0" });
    const waiting = join(race.root, "waiting");
    const go = join(race.root, "go");
    await writeScript(
      join(race.bin, "shasum"),
      `case "$*" in *1.0.0*) touch '${waiting}'; while [ ! -e '${go}' ]; do sleep 0.1; done;; esac\nexec '${realTool("shasum")}' "$@"`,
    );
    const raceCopy = await installerCopy(race);
    const older = install(race, raceCopy, ["1.0.0"]);
    // No limit of duration (ADR-0076): the wait ends with the mark, or with the first install.
    const olderEnded = older.then(() => true, () => true);
    const soon = () => new Promise<boolean>((resolve) => { setTimeout(() => { resolve(false); }, 100); });
    while (!existsSync(waiting) && !(await Promise.race([olderEnded, soon()]))) continue;
    expect(existsSync(waiting)).toBe(true);
    const newer = install(race, raceCopy, ["2.0.0"]);
    // A fix that makes 2.0.0 wait for 1.0.0 must not hang the test: 1.0.0 is let go after 2.0.0 ends or after 10 s.
    await Promise.race([newer, new Promise((resolve) => setTimeout(resolve, 10_000))]);
    await writeFile(go, "");
    await Promise.all([older, newer]);
    expect(await textOf(recordPath(race))).toBe("2.0.0\n");
  });
});

const BLOCK = /<!-- install-command -->\n([\s\S]*?)\n<!-- \/install-command -->/;

async function commandBlock(doc: string): Promise<string | undefined> {
  return BLOCK.exec(await readFile(join(repoRoot, doc), "utf8"))?.[1];
}

async function documentedCommand(): Promise<string> {
  const block = await commandBlock("docs/install/factory-box.md");
  if (block === undefined) throw new Error("docs/install/factory-box.md holds no <!-- install-command --> block");
  const code = /```(?:bash)?\n([\s\S]*?)\n```/.exec(block)?.[1];
  if (code === undefined) throw new Error("the install-command block holds no code block");
  return code;
}

function replaceEvery(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`the documented command holds no ${from}`);
  return text.split(from).join(to);
}

describe("the documented install command", () => {
  async function bootstrapFixture(): Promise<{ fx: Fixture; copy: string; dir: string; bootstrap: string }> {
    const fx = await fixture();
    let command = await documentedCommand();
    command = replaceEvery(command, "https://github.com/tipyaf/factory/releases/download", `file://${fx.rel}`);
    command = replaceEvery(command, "'=https'", "'=file'");
    command = replaceEvery(command, "REPLACE_WITH_RELEASE_KEY", fx.publicKey);
    command = replaceEvery(command, "V=X.Y.Z", "V=1.2.3");
    expect(command).not.toContain("https://");
    const copy = join(fx.root, "command.sh");
    await writeFile(copy, `${command}\n`);
    const dir = releaseDir(fx, "1.2.3");
    await mkdir(dir, { recursive: true });
    const bootstrap = join(dir, "bootstrap.sh");
    await writeFile(bootstrap, `#!/bin/bash\nprintf '%s\\n' "$1" > '${fx.marker}'\n`);
    return { fx, copy, dir, bootstrap };
  }

  function runCommand(fx: Fixture, copy: string): Promise<Ran> {
    return sh("/bin/bash", [copy], fx.work, { HOME: fx.home, PATH: fixturePath(fx) });
  }

  it("REQ-051/S-6/AC-6 a bootstrap.sh signed for factory-bootstrap-1.2.3 runs with the version", async () => {
    const { fx, copy, bootstrap } = await bootstrapFixture();
    sign(fx.key, "factory-bootstrap-1.2.3", bootstrap);
    const ran = await runCommand(fx, copy);
    expect({ code: ran.code, stderr: ran.stderr }).toEqual({ code: 0, stderr: ran.stderr });
    expect(await textOf(fx.marker)).toBe("1.2.3\n");
  });

  it("REQ-051/S-6/AC-6 a changed signature, a changed bootstrap.sh, an older namespace or no signature runs nothing", async () => {
    const cases: [string, (fx: Fixture, bootstrap: string) => Promise<void>][] = [
      [
        "(b) changed bootstrap.sh.sig",
        async (fx, bootstrap) => {
          sign(fx.key, "factory-bootstrap-1.2.3", bootstrap);
          const lines = (await readFile(`${bootstrap}.sig`, "utf8")).split("\n");
          const at = lines.findIndex((line) => line.startsWith("-----END")) - 1;
          const line = lines[at] ?? "";
          lines[at] = `${line.slice(0, 10)}${line[10] === "A" ? "B" : "A"}${line.slice(11)}`;
          await writeFile(`${bootstrap}.sig`, lines.join("\n"));
        },
      ],
      [
        "(c) changed bootstrap.sh",
        async (fx, bootstrap) => {
          sign(fx.key, "factory-bootstrap-1.2.3", bootstrap);
          await writeFile(bootstrap, `${await readFile(bootstrap, "utf8")}echo changed\n`);
        },
      ],
      [
        "(d) signed for factory-bootstrap-1.2.2",
        (fx, bootstrap) => {
          sign(fx.key, "factory-bootstrap-1.2.2", bootstrap);
          return Promise.resolve();
        },
      ],
      ["(e) no bootstrap.sh.sig", () => Promise.resolve()],
    ];
    for (const [name, prepare] of cases) {
      const { fx, copy, bootstrap } = await bootstrapFixture();
      await prepare(fx, bootstrap);
      const ran = await runCommand(fx, copy);
      expect({ name, ran: existsSync(fx.marker), failed: ran.code !== 0 }).toEqual({ name, ran: false, failed: true });
    }
  });

  it("REQ-051/S-6/AC-6 README.md holds the same command block between the same markers", async () => {
    const docBlock = await commandBlock("docs/install/factory-box.md");
    expect(docBlock).toBeDefined();
    expect(await commandBlock("README.md")).toBe(docBlock);
  });
});
