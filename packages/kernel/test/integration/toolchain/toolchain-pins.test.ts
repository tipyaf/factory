import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";
import { typescriptPin } from "../../support/typescript-pin.ts";

const SCRIPT = "scripts/check-toolchain-pins.ts";
const MANIFESTS = ["package.json", "packages/kernel/package.json", "packages/spike/package.json"] as const;
const LOCKFILE = "pnpm-lock.yaml";

type Manifest = Record<string, unknown> & {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

/** The repository's three manifests, parsed, and its lockfile text, which a case edits before they are written to a copy. */
interface Pins {
  readonly manifests: Record<string, Manifest>;
  lock: string;
}

async function repositoryPins(): Promise<Pins> {
  const manifests: Record<string, Manifest> = {};
  for (const path of MANIFESTS) manifests[path] = JSON.parse(await readFile(join(repoRoot, path), "utf8")) as Manifest;
  return { manifests, lock: await readFile(join(repoRoot, LOCKFILE), "utf8") };
}

function manifest(pins: Pins, path: (typeof MANIFESTS)[number]): Manifest {
  const found = pins.manifests[path];
  if (found === undefined) throw new Error(`no manifest ${path}`);
  return found;
}

/** Sets the `typescript` entry of every manifest's devDependencies to `version`. */
function pinAll(pins: Pins, version: string): void {
  for (const path of MANIFESTS) manifest(pins, path).devDependencies = { ...manifest(pins, path).devDependencies, typescript: version };
}

/** Writes the edited copy to a fresh temporary folder, runs the script on it and always removes the folder. */
async function checkCopy(edit: (pins: Pins) => void): Promise<RunResult> {
  const pins = await repositoryPins();
  edit(pins);
  const dir = await mkdtemp(join(tmpdir(), "fx-pins-"));
  try {
    for (const path of MANIFESTS) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), JSON.stringify(manifest(pins, path), null, 2) + "\n");
    }
    await writeFile(join(dir, LOCKFILE), pins.lock);
    return await run("node", [SCRIPT, dir], repoRoot);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function output(result: RunResult): string {
  return result.stdout + result.stderr;
}

describe("REQ-042/S-2 the typescript pins are computed by a script", () => {
  it("REQ-042/S-2/AC-1 the repository root exits 0 and says the pins agree on the pinned typescript", async () => {
    const result = await run("node", [SCRIPT, repoRoot], repoRoot);
    expect(result.stdout).toContain(`Toolchain pins agree: typescript ${typescriptPin()}\n`);
    expect(result.code, output(result)).toBe(0);
  });

  it("REQ-042/S-2/AC-1 each disagreement exits 1 with its problem code", async () => {
    const disagree = await checkCopy((pins) => {
      manifest(pins, "packages/spike/package.json").devDependencies = {
        ...manifest(pins, "packages/spike/package.json").devDependencies,
        typescript: "7.0.1",
      };
    });
    expect(output(disagree)).toContain("PIN_DISAGREE");
    expect(disagree.code, output(disagree)).toBe(1);

    const range = await checkCopy((pins) => {
      manifest(pins, "packages/kernel/package.json").devDependencies = {
        ...manifest(pins, "packages/kernel/package.json").devDependencies,
        typescript: `^${typescriptPin()}`,
      };
    });
    expect(output(range)).toContain("PIN_NOT_EXACT");
    expect(range.code, output(range)).toBe(1);

    const six = await checkCopy((pins) => {
      pinAll(pins, "6.0.3");
      const before = pins.lock;
      const entry = `\n      typescript:\n        specifier: ${typescriptPin()}\n        version: ${typescriptPin()}\n`;
      pins.lock = pins.lock.replaceAll(entry, entry.replaceAll(typescriptPin(), "6.0.3"));
      expect(pins.lock).not.toBe(before);
    });
    expect(output(six)).toContain("PIN_NOT_V7");
    expect(six.code, output(six)).toBe(1);

    const stale = await checkCopy((pins) => {
      pinAll(pins, typescriptPin());
      const before = pins.lock;
      pins.lock = pins.lock.replaceAll(`\n  typescript@${typescriptPin()}:`, "\n  typescript@7.999.0:");
      expect(pins.lock).not.toBe(before);
    });
    expect(output(stale)).toContain("LOCK_STALE");
    expect(stale.code, output(stale)).toBe(1);
  });

  it("REQ-042/S-2/AC-3 manifests with no typescript entry exit 1 with PIN_MISSING and never say the pins agree", async () => {
    const result = await checkCopy((pins) => {
      for (const path of MANIFESTS) {
        const entries = Object.entries(manifest(pins, path).devDependencies ?? {});
        manifest(pins, path).devDependencies = Object.fromEntries(entries.filter(([name]) => name !== "typescript"));
      }
    });
    expect(output(result)).toContain("PIN_MISSING");
    expect(output(result)).not.toContain("Toolchain pins agree");
    expect(result.code, output(result)).toBe(1);
  });

  it("REQ-042/S-2/AC-4 an importer whose typescript entry is gone from the lockfile exits 1 with LOCK_STALE", async () => {
    const result = await checkCopy((pins) => {
      const start = pins.lock.indexOf("\n  packages/spike:\n");
      const end = pins.lock.indexOf("\npackages:\n", start);
      const importer = pins.lock.slice(start, end);
      const without = importer.replace(/\n {6}typescript:\n {8}specifier: [^\n]*\n {8}version: [^\n]*/, "");
      expect(without).not.toBe(importer);
      pins.lock = pins.lock.slice(0, start) + without + pins.lock.slice(end);
    });
    expect(output(result)).toContain("LOCK_STALE");
    expect(result.code, output(result)).toBe(1);
  });

  it("REQ-042/S-2/AC-5 a typescript entry in dependencies that differs from devDependencies exits 1 with PIN_DISAGREE", async () => {
    const result = await checkCopy((pins) => {
      const kernel = manifest(pins, "packages/kernel/package.json");
      kernel.dependencies = { ...kernel.dependencies, typescript: "6.0.3" };
    });
    expect(output(result)).toContain("PIN_DISAGREE");
    expect(result.code, output(result)).toBe(1);
  });

  it("REQ-042/S-2/AC-6 an extra argument exits 2 with the usage on standard error", async () => {
    const result = await run("node", [SCRIPT, repoRoot, "extra"], repoRoot);
    expect(result.stderr).toContain("usage: node scripts/check-toolchain-pins.ts [root]");
    expect(result.code, output(result)).toBe(2);
  });
});
