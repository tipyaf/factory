import { readFileSync } from "node:fs";

/**
 * The `typescript` version the repository pins: the devDependencies entry of the root `package.json`. The tests of
 * REQ-042 compare everything else with it, so a later 7.x update changes no test. Throws unless it is an exact 7.x
 * version at or above 7.0.2, the version REQ-042/S-1 delivered.
 */
export function typescriptPin(): string {
  const manifest = JSON.parse(readFileSync(new URL("../../../../package.json", import.meta.url), "utf8")) as {
    devDependencies?: Record<string, string>;
  };
  const pin = manifest.devDependencies?.["typescript"] ?? "";
  const [, minor, patch] = /^7\.(\d+)\.(\d+)$/.exec(pin) ?? [];
  if (minor === undefined || patch === undefined || (Number(minor) === 0 && Number(patch) < 2)) {
    throw new Error(`the root package.json must pin typescript at an exact 7.x version, 7.0.2 or above: "${pin}"`);
  }
  return pin;
}
