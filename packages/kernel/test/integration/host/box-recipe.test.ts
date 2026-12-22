import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

// Person-written host file of REQ-051 (precedent REQ-048): it reads `box/install.sh` and `box/versions.env` as text and
// asserts the points of recipe version 4 that no story owns. Both platforms, no network, nothing is run.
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
});
