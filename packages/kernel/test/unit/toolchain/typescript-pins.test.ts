import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const root = new URL("../../../../../", import.meta.url);

const MANIFESTS = ["package.json", "packages/kernel/package.json", "packages/spike/package.json"] as const;
const IMPORTERS = [".", "packages/kernel", "packages/spike"] as const;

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

describe("REQ-042/S-1 typescript 7.0.2 pins", () => {
  it.each(MANIFESTS)("REQ-042/S-1/AC-1 %s pins typescript at exactly 7.0.2", (path) => {
    const manifest = JSON.parse(readText(path)) as { devDependencies?: Record<string, string> };
    expect(manifest.devDependencies?.["typescript"]).toBe("7.0.2");
  });

  it("REQ-042/S-1/AC-2 the lockfile has the package entry typescript@7.0.2", () => {
    expect(readText("pnpm-lock.yaml")).toMatch(/^ {2}typescript@7\.0\.2:/m);
  });

  it.each(IMPORTERS)("REQ-042/S-1/AC-2 the lockfile importer %s resolves typescript to 7.0.2", (importer) => {
    const entry = lockImporters()[importer]?.["devDependencies"]?.["typescript"];
    expect(entry?.specifier).toBe("7.0.2");
    expect(entry?.version).toBe("7.0.2");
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
