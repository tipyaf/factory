import { spawnSync } from "node:child_process";
import { chmod, lstat, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanDirs, freshDir } from "../../support/box-host-ports.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

// Person-written host file of lot 3.17 ("The box installs on Linux"). It runs the real `box/host/box-up.sh` with a fake `limactl`, and
// copies of `box/install.sh` whose root folders are temporary ones, with stub tools. Both platforms, no network, no VM.
const boxDir = join(repoRoot, "box");

async function stubs(bin: string, bodies: Readonly<Record<string, string>>): Promise<void> {
  await mkdir(bin, { recursive: true });
  for (const [name, body] of Object.entries(bodies)) {
    await writeFile(join(bin, name), `#!/bin/bash\n${body}\n`);
    await chmod(join(bin, name), 0o755);
  }
}

async function repositoryVersion(): Promise<string> {
  return /^RECIPE_VERSION=(\d+)$/m.exec(await readFile(join(boxDir, "versions.env"), "utf8"))?.[1] ?? "";
}

interface UpRan {
  readonly exit: number | null;
  readonly out: string;
  /** One line per call of limactl, its arguments between `|`. */
  readonly calls: readonly string[];
  /** The template given to `limactl create`, or "". */
  readonly template: string;
}

/**
 * Runs box-up.sh on a host that says it is `system`; the box then answers `version` as its recipe version ("" = no record).
 * `startFails`: `limactl start` exits 1, as when it stops waiting for the recipe.
 */
async function boxUp(setup: { system: string; version: string; exists?: boolean; startFails?: boolean; logs?: Readonly<Record<string, string>> }): Promise<UpRan> {
  const home = await freshDir("fx-box-up-");
  const bin = join(home, "bin");
  const instance = join(home, ".lima", "factory");
  await mkdir(instance, { recursive: true });
  for (const [name, text] of Object.entries(setup.logs ?? {})) await writeFile(join(instance, name), text);
  await stubs(bin, {
    uname: `if [ "\${1:-}" = -s ]; then echo ${setup.system}; else exec /usr/bin/uname "$@"; fi`,
    jq: "cat >/dev/null; echo '\"recipe\"'",
    limactl: [
      `{ printf '%s|' "$@" | tr '\\n' ' '; echo; } >> "${home}/calls"`,
      'case "$1" in',
      `  list) ${setup.exists === true ? "echo factory" : "true"} ;;`,
      `  create) for a in "$@"; do case "$a" in */factory.yaml) cp "$a" "${home}/template" ;; esac; done ;;`,
      `  start) exit ${setup.startFails === true ? "1" : "0"} ;;`,
      `  shell) ${setup.version === "" ? "exit 1" : `echo ${setup.version}`} ;;`,
      "esac",
      "exit 0",
    ].join("\n"),
  });
  const ran = spawnSync("bash", [join(boxDir, "host", "box-up.sh")], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: home } });
  const text = async (name: string): Promise<string> => readFile(join(home, name), "utf8").catch(() => "");
  return { exit: ran.status, out: `${ran.stdout}${ran.stderr}`, calls: (await text("calls")).split("\n").filter((line) => line !== ""), template: await text("template") };
}

describe("lot 3.17: box-up.sh chooses the virtual machine of the host", () => {
  afterEach(cleanDirs);

  it("on Linux a new box is created with QEMU and without Lima's host resolver", async () => {
    const ran = await boxUp({ system: "Linux", version: await repositoryVersion() });
    expect(ran.exit, ran.out).toBe(0);
    const create = ran.calls.filter((call) => call.startsWith("create|"));
    expect(create).toHaveLength(1);
    expect(create[0]).toMatch(/\|--set\|\.ssh\.forwardAgent = false \| \.vmType = "qemu" \| \.hostResolver\.enabled = false\|$/);
  });

  it("on a Mac the command and the template are the ones of before: vz, and no other setting", async () => {
    const ran = await boxUp({ system: "Darwin", version: await repositoryVersion() });
    expect(ran.exit, ran.out).toBe(0);
    const create = ran.calls.filter((call) => call.startsWith("create|"));
    expect(create).toHaveLength(1);
    expect(create[0]).toMatch(/^create\|--tty=false\|--name\|factory\|[^|]*\/factory\.yaml\|--set\|\.ssh\.forwardAgent = false\|$/);
    expect(ran.template).toBe(await readFile(join(boxDir, "lima", "factory.yaml"), "utf8"));
    expect(ran.template).toMatch(/^vmType: vz$/m);
  });

  it("an existing box keeps its machine: the edit sets the agent forwarding and the recipe only", async () => {
    const ran = await boxUp({ system: "Linux", version: await repositoryVersion(), exists: true });
    expect(ran.exit, ran.out).toBe(0);
    const edit = ran.calls.filter((call) => call.startsWith("edit|"));
    expect(edit).toHaveLength(1);
    expect(edit[0]).not.toContain("vmType");
    expect(edit[0]).not.toContain("hostResolver");
  });
});

describe("lot 3.17: box-up.sh says when the recipe failed", () => {
  afterEach(cleanDirs);

  it("a box at the version of the repository is up", async () => {
    const version = await repositoryVersion();
    for (const exists of [false, true]) {
      const ran = await boxUp({ system: "Darwin", version, exists });
      expect(ran.exit, ran.out).toBe(0);
      expect(ran.out).toContain("box 'factory' is up");
    }
  });

  it("no recipe record, or another version, exits 1, never says up, and prints the last lines of the logs without control characters", async () => {
    // As recorded on 2026-12-25: the output of the recipe has the name of cloud-init, and the boot goes on writing after it.
    const filler = Array.from({ length: 60 }, (_, index) => `[   1.0] cloud-init[953]: old line ${String(index)}`).join("\n");
    const boot = Array.from({ length: 60 }, (_, index) => `<14>Dec 24 23:56:44 cloud-init: boot line ${String(index)}`).join("\n");
    const logs = {
      "serial.log": `${filler}\n[   16.9] cloud-init[953]: curl: (6) Could not resolve \u001b[2Jhost: github.com\r\n${boot}\n`,
      "serialv.log": "\nFACTORY-BOX-INBOX-KEY QUJD\n\n[factory-box] recipe stopped before its end: exit 6, after \"bubblewrap 0.13.1\"\n",
    };
    for (const exists of [false, true]) {
      for (const version of ["", "1"]) {
        const ran = await boxUp({ system: "Linux", version, exists, logs });
        expect(ran.exit, ran.out).toBe(1);
        expect(ran.out).not.toContain("is up");
        expect(ran.out).toContain(`recipe version ${version === "" ? "none" : version}`);
        expect(ran.out).toContain(`expected ${await repositoryVersion()}`);
        expect(ran.out).toContain("Could not resolve [2Jhost: github.com\n");
        expect(ran.out).toContain('[factory-box] recipe stopped before its end: exit 6, after "bubblewrap 0.13.1"');
        expect(ran.out).not.toContain("old line 10\n");
        expect(ran.out).not.toContain("boot line");
        expect(ran.out).not.toContain("FACTORY-BOX-INBOX-KEY");
        expect(ran.out).not.toContain("\u001b");
      }
    }
  });

  it("when limactl start gives up, it says that the recipe may go on, prints the logs, and never says up", async () => {
    // Seen on 2026-12-25 on a busy computer: limactl waits 10 minutes, then "did not receive an event with the `running` status".
    const logs = { "serial.log": "[  234.1] cloud-init[1335]: [factory-box] apt: installing packages\n" };
    for (const exists of [false, true]) {
      for (const version of ["", await repositoryVersion()]) {
        const ran = await boxUp({ system: "Linux", version, exists, startFails: true, logs });
        expect(ran.exit, ran.out).toBe(1);
        expect(ran.out).not.toContain("is up");
        expect(ran.out).toContain("the recipe may still be running");
        expect(ran.out).toContain(`recipe version ${await repositoryVersion()}`);
        expect(ran.out).toContain("ha.stderr.log");
        expect(ran.out).toContain("[factory-box] apt: installing packages");
        expect(ran.calls.filter((call) => call.startsWith("shell|"))).toHaveLength(0);
      }
    }
  });

  it("without any log on the host it says so and names the log inside the box", async () => {
    const ran = await boxUp({ system: "Darwin", version: "" });
    expect(ran.exit).toBe(1);
    expect(ran.out).toContain("no line of the recipe");
    expect(ran.out).toContain("/var/log/cloud-init-output.log");
  });
});

const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOjG3olYykOnEni0Kg8kL/IDXoQnps58hiQxNyNEoyWO newcomer";

interface RecipeRan {
  readonly exit: number | null;
  readonly out: string;
  /** Whether the recipe went on to its first step that changes the machine. */
  readonly changed: boolean;
  readonly home: string;
}

interface RecipeSetup {
  /** The machine already has the box's SSH settings. */
  readonly setUp?: boolean;
  /** Whether the box user exists. */
  readonly account?: boolean;
  /** The box user, when it is not the owner of the files. */
  readonly user?: string;
  /** Stub tools in place of the ones below. */
  readonly tools?: Readonly<Record<string, string>>;
}

/**
 * Runs a copy of the recipe as "root" up to its first `openssl`, made to fail. `prepare` fills the home of the box user, who is the
 * current user here (the check looks at the owner of the files).
 */
async function recipe(prepare: (home: string) => Promise<void>, { setUp = false, account = true, user = userInfo().username, tools = {} }: RecipeSetup = {}): Promise<RecipeRan> {
  const work = await freshDir("fx-recipe-key-");
  const home = join(work, "home");
  const bin = join(work, "bin");
  const sshd = join(work, "10-factory-box.conf");
  await mkdir(home, { mode: 0o755 });
  await prepare(home);
  if (setUp) await writeFile(sshd, "PasswordAuthentication no\n");
  await stubs(bin, {
    id: "echo 0",
    uname: "echo aarch64",
    chown: "exit 0",
    systemctl: "exit 0",
    openssl: "exit 1",
    getent: account ? `echo "$2:x:1000:1000::${home}:/bin/bash"` : "exit 2",
    runuser: 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"',
    ...tools,
  });
  let script = await readFile(join(boxDir, "install.sh"), "utf8");
  for (const [name, path] of [["STATE", join(work, "state")], ["CONF", join(work, "conf")], ["SSHD_CONF", sshd]] as const) {
    expect(script).toMatch(new RegExp(`^${name}=/`, "m"));
    script = script.replace(new RegExp(`^${name}=/.*$`, "m"), `${name}="${path}"`);
  }
  await writeFile(join(work, "recipe.sh"), script);
  const ran = spawnSync("bash", [join(work, "recipe.sh")], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, RECIPE_VERSION: await repositoryVersion(), BOX_USER: user } });
  const changed = await lstat(join(work, "state")).then(() => true, () => false);
  return { exit: ran.status, out: `${ran.stdout}${ran.stderr}`, changed, home };
}

/** Writes `text` as the authorized_keys of `home`, with the modes sshd asks for. */
async function keys(home: string, text: string): Promise<void> {
  await mkdir(join(home, ".ssh"), { mode: 0o700 });
  await writeFile(join(home, ".ssh", "authorized_keys"), text, { mode: 0o600 });
}

describe("lot 3.17: the recipe never locks everybody out of SSH", () => {
  afterEach(cleanDirs);

  const refused: readonly (readonly [string, (home: string) => Promise<void>])[] = [
    ["no .ssh folder", () => Promise.resolve()],
    ["an empty file", (home) => keys(home, "")],
    ["comments only", (home) => keys(home, `# ${KEY}\n\n`)],
    ["a line that is no key", (home) => keys(home, "ssh-ed25519 not-a-key newcomer\n")],
    // The key a cloud image gives to root: it accepts the login, prints a message and closes it.
    ["a key bound to one command", (home) => keys(home, `no-pty,command="echo 'Please login as the user ubuntu'" ${KEY}\n`)],
    ["a link in place of the file", async (home) => {
      await mkdir(join(home, ".ssh"), { mode: 0o700 });
      await writeFile(join(home, "other"), `${KEY}\n`, { mode: 0o600 });
      await symlink(join(home, "other"), join(home, ".ssh", "authorized_keys"));
    }],
    ["a link in place of the folder", async (home) => {
      await mkdir(join(home, "elsewhere"), { mode: 0o700 });
      await writeFile(join(home, "elsewhere", "authorized_keys"), `${KEY}\n`, { mode: 0o600 });
      await symlink(join(home, "elsewhere"), join(home, ".ssh"));
    }],
    // sshd refuses such a file (StrictModes), so its key opens nothing.
    ["a file that others can write", async (home) => {
      await keys(home, `${KEY}\n`);
      await chmod(join(home, ".ssh", "authorized_keys"), 0o666);
    }],
  ];
  for (const [name, prepare] of refused) {
    it(`stops before any change on a machine never set up: ${name}`, async () => {
      const ran = await recipe(prepare);
      expect(ran.exit, ran.out).toBe(1);
      expect(ran.changed).toBe(false);
      expect(ran.out).toContain("Nothing was changed");
      expect(ran.out).toContain("authorized_keys");
      expect(ran.out).toContain("useradd -m -s /bin/bash");
    });
  }

  it("stops before any change when the box user does not exist", async () => {
    const ran = await recipe(() => Promise.resolve(), { account: false });
    expect(ran.exit, ran.out).toBe(1);
    expect(ran.changed).toBe(false);
    expect(ran.out).toContain("Nothing was changed");
  });

  it("stops before any change when another user owns the key file: sshd ignores it (StrictModes)", async () => {
    // `nobody` exists on Linux and on a Mac, and owns none of these files.
    const ran = await recipe((home) => keys(home, `${KEY}\n`), { user: "nobody" });
    expect(ran.exit, ran.out).toBe(1);
    expect(ran.changed).toBe(false);
    expect(ran.out).toContain("belongs to another user");
  });

  it("stops before any change when the box user cannot read the key file, which root can", async () => {
    const ran = await recipe((home) => keys(home, `${KEY}\n`), { tools: { runuser: "echo 'cat: Permission denied' >&2; exit 1" } });
    expect(ran.exit, ran.out).toBe(1);
    expect(ran.changed).toBe(false);
    expect(ran.out).toContain("holds no valid public key");
  });

  // OpenSSH names its own types after its domain. Written so that `fx check emails` does not read an address.
  const openssh = (name: string): string => `${name}@openssh.com`;
  // The types behind `pubkeyacceptedalgorithms` of `sshd -T` on Ubuntu 24.04 (OpenSSH 9.6). An RSA key signs with rsa-sha2 there.
  const accepted = ["ssh-ed25519", "ssh-rsa", "ecdsa-sha2-nistp256", "ecdsa-sha2-nistp384", "ecdsa-sha2-nistp521", openssh("sk-ssh-ed25519"), openssh("sk-ecdsa-sha2-nistp256")];
  // A certificate in authorized_keys opens nothing by itself.
  const ignored = ["ssh-dss", openssh("ssh-ed25519-cert-v01"), openssh("ssh-xmss"), "ecdsa-sha2-nistp256k1", "sk-ssh-ed25519"];
  // `ssh-keygen` accepts any line here: it depends on the version (it reads a DSA key on Ubuntu 24.04), and the type alone must decide.
  const readsAll = { "ssh-keygen": "grep -q ." };
  for (const type of ignored) {
    it(`stops before any change when the only key has a type that sshd does not accept: ${type}`, async () => {
      const ran = await recipe((home) => keys(home, `${type} AAAA newcomer\n`), { tools: readsAll });
      expect(ran.exit, ran.out).toBe(1);
      expect(ran.changed).toBe(false);
      expect(ran.out).toContain("holds no valid public key");
    });
  }

  it("goes on with a key of each type that sshd accepts", async () => {
    for (const type of accepted) {
      const ran = await recipe((home) => keys(home, `ssh-dss AAAA old\n${type} AAAA newcomer\n`), { tools: readsAll });
      expect(ran.changed, `${type}: ${ran.out}`).toBe(true);
    }
  });

  it("goes on with one good key, among comments", async () => {
    const ran = await recipe((home) => keys(home, `# mine\n${KEY}\n`));
    expect(ran.changed, ran.out).toBe(true);
    expect(ran.out).not.toContain("Nothing was changed");
  });

  it("goes on without any key on a machine already set up: the box user cannot stop the recipe by emptying the file", async () => {
    const ran = await recipe((home) => keys(home, ""), { setUp: true });
    expect(ran.changed, ran.out).toBe(true);
    expect(ran.out).not.toContain("Nothing was changed");
  });

  it("a recipe that stops leaves one line for the host's log, with the last step", async () => {
    const ran = await recipe((home) => keys(home, `${KEY}\n`));
    expect(ran.exit).toBe(1);
    expect(ran.out).toMatch(/\[factory-box\] recipe stopped before its end: exit 1, after "[^"]+"/);
    // bash keeps one EXIT trap: a later one of the recipe must write the line too.
    const traps = (await readFile(join(boxDir, "install.sh"), "utf8")).split("\n").filter((line) => /^trap .* EXIT$/.test(line));
    expect(traps).toHaveLength(2);
    for (const trap of traps) expect(trap).toContain("recipe_stopped");
  });

  it("when the line of a stopped recipe cannot be written, the path unit still starts again and the exit code stays", async () => {
    const script = await readFile(join(boxDir, "install.sh"), "utf8");
    const stopped = /^recipe_stopped\(\) \{[\s\S]*?^\}$/m.exec(script)?.[0] ?? "";
    const restore = /^path_unit_restore\(\) .*$/m.exec(script)?.[0] ?? "";
    const traps = script.split("\n").filter((line) => /^trap .* EXIT$/.test(line));
    expect([stopped, restore].every((part) => part !== "")).toBe(true);
    expect(traps).toHaveLength(2);
    for (const trap of traps) {
      const work = await freshDir("fx-recipe-trap-");
      await stubs(join(work, "bin"), { systemctl: `echo "$*" >> "${work}/systemctl"` });
      // Standard output is closed: every `echo` of the recipe fails.
      const lines = ["set -euo pipefail", "last_step=apt", "path_unit_stopped=1", 'evidence() { echo "$*"; }', stopped, restore, trap, "exec >&-", "exit 3"];
      await writeFile(join(work, "stop.sh"), `${lines.join("\n")}\n`);
      const ran = spawnSync("bash", [join(work, "stop.sh")], { encoding: "utf8", env: { PATH: `${join(work, "bin")}:/usr/bin:/bin` } });
      expect(ran.stderr, trap).toContain("echo:");
      expect(ran.status, trap).toBe(3);
      if (trap.includes("path_unit_restore")) expect(await readFile(join(work, "systemctl"), "utf8").catch(() => "")).toBe("start factory-ci.path\n");
    }
    expect(traps[1]).toContain("path_unit_restore");
  });

  it("always writes the SSH settings again, with no condition: password, keyboard and root logins stay refused", async () => {
    const work = await freshDir("fx-recipe-sshd-");
    const script = await readFile(join(boxDir, "install.sh"), "utf8");
    const step = /^# 4\. SSH[^\n]*\n([\s\S]*?)^# 5\. /m.exec(script)?.[1] ?? "";
    await stubs(join(work, "bin"), { sshd: "exit 0", systemctl: `echo "$*" >> "${work}/systemctl"` });
    const conf = join(work, "10-factory-box.conf");
    await writeFile(conf, "PasswordAuthentication yes\nPermitRootLogin yes\n");
    // From a file: `bash -c` with a socket as standard input reads ~/.bashrc, which may put other tools before the stubs.
    await writeFile(join(work, "step.sh"), step);
    const ran = spawnSync("bash", ["-euo", "pipefail", join(work, "step.sh")], { encoding: "utf8", env: { PATH: `${join(work, "bin")}:/usr/bin:/bin`, SSHD_CONF: conf } });
    expect(ran.status, ran.stderr).toBe(0);
    expect(await readFile(conf, "utf8")).toBe("PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\nAllowUsers dev\n");
    expect(await readFile(join(work, "systemctl"), "utf8")).toBe("reload ssh\n");
  });
});
