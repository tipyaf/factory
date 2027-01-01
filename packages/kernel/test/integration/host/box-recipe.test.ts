import { spawnSync } from "node:child_process";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { boxCodesIn, boxDirAt, cleanDirs, fakeBoxDeps, freshDir, runBox, statusAt, type BoxDeps } from "../../support/box-host-ports.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

// Person-written host file of REQ-051 (precedent REQ-048): it reads `box/install.sh` and `box/versions.env` as text and
// asserts the points of recipe version 4 that no story owns. Both platforms, no network. One test runs a copy of the recipe
// whose two root folders are temporary ones, with stub tools, up to a step made to fail.
async function read(name: string): Promise<string> {
  return readFile(join(repoRoot, "box", name), "utf8");
}

/** The value of `NAME=value` in versions.env, or undefined. */
function pin(versions: string, name: string): string | undefined {
  return new RegExp(`^${name}=(.*)$`, "m").exec(versions)?.[1];
}

/** Whether `a` is at least `b`, both `X.Y.Z`. */
function atLeast(a: string, b: string): boolean {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if ((left[i] ?? 0) !== (right[i] ?? 0)) return (left[i] ?? 0) > (right[i] ?? 0);
  }
  return true;
}

describe("REQ-051 box recipe 4 (person-written host test)", () => {
  afterEach(cleanDirs);

  it("REQ-051/recipe: the recipe version is at least 4", async () => {
    expect(Number(pin(await read("versions.env"), "RECIPE_VERSION"))).toBeGreaterThanOrEqual(4);
  });

  it("REQ-051/recipe: bubblewrap is 0.12.0 or later, pinned by a 64-hex SHA-256, built from the release tarball", async () => {
    const versions = await read("versions.env");
    const install = await read("install.sh");
    const version = pin(versions, "BWRAP_VERSION") ?? "";
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(atLeast(version, "0.12.0")).toBe(true);
    expect(pin(versions, "BWRAP_SHA256")).toMatch(/^[0-9a-f]{64}$/);
    expect(install).toContain("releases/download/v$BWRAP_VERSION/$f");
    expect(install).toContain('"$BWRAP_SHA256"');
    for (const needed of ["meson", "ninja-build", "libcap-dev", "pkgconf"]) expect(install).toMatch(new RegExp(`want_pkgs="[^"]*\\b${needed}\\b`));
  });

  it("REQ-051/recipe: bwrap is installed as /usr/bin/bwrap, root, 0755, and the apt package is not in the wanted list and is removed", async () => {
    const install = await read("install.sh");
    expect(install).toContain('install -o root -g root -m 0755 "$tmp/build/bwrap" /usr/bin/bwrap');
    expect(/want_pkgs="([^"]*)"/.exec(install)?.[1]?.split(" ")).not.toContain("bubblewrap");
    expect(install).toContain("apt-get remove -y -qq bubblewrap");
    // The removal comes before the install, or it would delete the new file (the package owns /usr/bin/bwrap).
    expect(install.indexOf("apt-get remove -y -qq bubblewrap")).toBeLessThan(install.indexOf('install -o root -g root -m 0755 "$tmp/build/bwrap"'));
  });

  it("REQ-051/recipe: pnpm comes from the registry tarball, checked against a 64-hex SHA-256, then installed from that file", async () => {
    const versions = await read("versions.env");
    const install = await read("install.sh");
    expect(pin(versions, "PNPM_SHA256")).toMatch(/^[0-9a-f]{64}$/);
    expect(install).toContain('"https://registry.npmjs.org/pnpm/-/$f" "$PNPM_SHA256"');
    expect(install).toContain('npm install -g --silent "$tmp/$f"');
    expect(install).not.toContain('"pnpm@$PNPM_VERSION"');
  });

  it("REQ-051/recipe: the box marker is /etc/factory-box/box, root:root 0644, one line factory-box", async () => {
    const install = await read("install.sh");
    expect(install).toContain("printf 'factory-box\\n' > \"$CONF/.box.new\"");
    expect(install).toContain('chown root:root "$CONF/.box.new"; chmod 0644 "$CONF/.box.new"; mv -f "$CONF/.box.new" "$CONF/box"');
    expect(install).toContain("CONF=/etc/factory-box");
  });

  it("REQ-051/recipe: the managed settings pin the agent's bwrap to /usr/bin/bwrap, root 0644", async () => {
    const install = await read("install.sh");
    expect(install).toContain('"bwrapPath": "/usr/bin/bwrap"');
    expect(install).toContain("/etc/claude-code/managed-settings.json");
    expect(install).toContain("chown root:root /etc/claude-code/.managed-settings.new; chmod 0644 /etc/claude-code/.managed-settings.new");
  });

  it("REQ-051/recipe: the runner clone's node_modules is removed only when the previous recipe is lower than 3", async () => {
    const install = await read("install.sh");
    expect(install).toContain('if [ "$prev_version_number" -lt 3 ]; then');
    expect(install).not.toContain('"$prev_recipe_version" != 3');
  });

  it("REQ-051/recipe: a provision that fails leaves no recipe record, so fx box up does not report a failed repair as healthy", async () => {
    const work = await freshDir("fx-recipe-");
    const state = join(work, "state");
    const conf = join(work, "conf");
    const bin = join(work, "bin");
    for (const folder of [state, conf, bin]) await mkdir(folder);
    // `openssl` fails: the recipe stops at its first step, after root, the architecture and the folders.
    const stubs = { id: "echo 0", uname: "echo aarch64", chown: "exit 0", systemctl: "exit 0", openssl: "exit 1" };
    for (const [name, body] of Object.entries(stubs)) {
      await writeFile(join(bin, name), `#!/bin/sh\n${body}\n`);
      await chmod(join(bin, name), 0o755);
    }
    const install = (await read("install.sh"))
      .replace(/^STATE=\/var\/lib\/factory-box$/m, `STATE="${state}"`)
      .replace(/^CONF=\/etc\/factory-box$/m, `CONF="${conf}"`)
      // A machine already set up: the recipe looks at the box user's key only before the first setup (lot 3.17).
      .replace(/^SSHD_CONF=\/etc\/ssh\/.*$/m, `SSHD_CONF="${conf}"`);
    expect(install).toContain(`STATE="${state}"`);
    expect(install).toContain(`CONF="${conf}"`);
    const recipe = join(work, "recipe.sh");
    await writeFile(recipe, install);
    // The lines of `box-status.sh` that print the versions, reading the temporary records, in a script of their own.
    // Only they give the versions below: a line missing from the script makes the status unreadable.
    const lines = (await read("host/box-status.sh")).split("\n").filter((text) => text.startsWith('echo "recipe '));
    const status = join(work, "status.sh");
    await writeFile(status, `${lines.map((line) => line.replace("/var/lib/factory-box", state)).join("\n")}\n`);
    await writeFile(join(state, "recipe-version"), "4\n");

    const provisions: (number | null)[] = [];
    const run: BoxDeps["run"] = (command) => {
      if (command.endsWith("host/box-up.sh")) {
        // box-up.sh puts versions.env in front of the recipe: with the version set, a record written too early holds it.
        provisions.push(spawnSync("bash", [recipe], { env: { PATH: `${bin}:/usr/bin:/bin`, RECIPE_VERSION: "4" } }).status);
        // As on a real box: `limactl start` exits 0 although the provision failed.
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      }
      const printed = spawnSync("bash", [status], { encoding: "utf8" }).stdout;
      const others = statusAt("4").split("\n").filter((line) => !line.startsWith("recipe ")).join("\n");
      return Promise.resolve({ code: 0, stdout: `${printed}${others}`, stderr: "" });
    };
    const { deps } = fakeBoxDeps(await boxDirAt(4), { change: { run } });
    for (let round = 0; round < 2; round += 1) {
      const ran = await runBox(deps, ["up"]);
      expect({ round, exit: ran.exit, codes: boxCodesIn(ran) }).toEqual({ round, exit: 1, codes: ["BOX_BEHIND"] });
      // The last complete version is kept beside it, for the steps that compare with the previous one.
      expect(await readFile(join(state, "recipe-version.previous"), "utf8")).toBe("4\n");
    }
    expect(provisions).toEqual([1, 1]);

    // N-2: recipe 4 has begun to change the box, so a checkout at 3 puts nothing on it, although no version is recorded.
    const older = fakeBoxDeps(await boxDirAt(3), { change: { run } });
    for (const command of ["up", "upgrade"]) {
      const ran = await runBox(older.deps, [command]);
      expect({ command, exit: ran.exit, codes: boxCodesIn(ran) }).toEqual({ command, exit: 1, codes: ["BOX_AHEAD"] });
    }
    expect(provisions).toEqual([1, 1]);
  });
});
