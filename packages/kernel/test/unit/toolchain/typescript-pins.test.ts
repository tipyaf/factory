import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { typescriptPin } from "../../support/typescript-pin.ts";

const root = new URL("../../../../../", import.meta.url);

const MANIFESTS = ["package.json", "packages/core/package.json", "packages/kernel/package.json", "packages/spike/package.json"] as const;
const IMPORTERS = [".", "packages/core", "packages/kernel", "packages/spike"] as const;

interface LockEntry {
  readonly specifier: string;
  readonly version: string;
}

type LockImporter = Readonly<Record<string, Readonly<Record<string, LockEntry>> | undefined>>;

function readText(path: string): string {
  return readFileSync(new URL(path, root), "utf8");
}

function lockImporters(): Readonly<Record<string, LockImporter>> {
  return (parse(readText("pnpm-lock.yaml")) as { importers: Record<string, LockImporter> }).importers;
}

/** Every dependency entry of every importer, with its importer and its name. */
function importerEntries(): { importer: string; name: string; entry: LockEntry }[] {
  const entries: { importer: string; name: string; entry: LockEntry }[] = [];
  for (const [importer, sections] of Object.entries(lockImporters())) {
    for (const section of Object.values(sections)) {
      for (const [name, entry] of Object.entries(section ?? {})) entries.push({ importer, name, entry });
    }
  }
  return entries;
}

describe("REQ-042/S-1 typescript 7 pins", () => {
  it("REQ-042/S-1/AC-1 the root package.json pins an exact typescript 7.x, 7.0.2 or above", () => {
    expect(() => typescriptPin()).not.toThrow();
  });

  it.each(MANIFESTS)("REQ-042/S-1/AC-1 %s pins typescript at the version of the root", (path) => {
    const manifest = JSON.parse(readText(path)) as { devDependencies?: Record<string, string> };
    expect(manifest.devDependencies?.["typescript"]).toBe(typescriptPin());
  });

  it("REQ-042/S-1/AC-2 the lockfile has the package entry of the pinned typescript", () => {
    expect(readText("pnpm-lock.yaml").split("\n")).toContain(`  typescript@${typescriptPin()}:`);
  });

  it.each(IMPORTERS)("REQ-042/S-1/AC-2 the lockfile importer %s resolves typescript to the pinned version", (importer) => {
    const entry = lockImporters()[importer]?.["devDependencies"]?.["typescript"];
    expect(entry?.specifier).toBe(typescriptPin());
    expect(entry?.version).toBe(typescriptPin());
  });

  it("REQ-042/S-1/AC-7 only the typescript6 alias keeps a typescript 6 build among the importers", () => {
    const sixes = importerEntries().filter(
      ({ name, entry }) => /^typescript@6\./.test(entry.version) || (name === "typescript" && /^6\./.test(entry.version)),
    );
    const notAlias = sixes.filter(({ name }) => name !== "typescript6");
    expect(notAlias.map(({ importer, name }) => `${importer} ${name}`)).toEqual([]);
  });

  it("REQ-042/S-1/AC-7 no importer entry named typescript resolves a 6.x version", () => {
    const typescriptSix = importerEntries().filter(({ name, entry }) => name === "typescript" && /^6\./.test(entry.version));
    expect(typescriptSix.map(({ importer }) => importer)).toEqual([]);
  });
});
