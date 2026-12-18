import { describe, expect, it } from "vitest";
import { checkToolchainPins, type PinManifest, type PinProblem } from "../../../src/check/toolchain-pins.ts";

function manifest(importer: string, dev?: string, prod?: string): PinManifest {
  const file = importer === "." ? "package.json" : `${importer}/package.json`;
  const json = {
    name: importer,
    ...(prod === undefined ? {} : { dependencies: { typescript: prod } }),
    ...(dev === undefined ? {} : { devDependencies: { typescript: dev } }),
  };
  return { file, importer, text: JSON.stringify(json) };
}

/** A pnpm lockfile text: one `typescript` entry per importer and the `typescript@<package>:` package entry. */
function lockfile(importers: Readonly<Record<string, readonly [string, string] | undefined>>, packageVersion: string | undefined): string {
  const lines = ["lockfileVersion: '9.0'", "", "importers:", ""];
  for (const [importer, entry] of Object.entries(importers)) {
    lines.push(`  ${importer}:`);
    if (entry !== undefined) lines.push("    devDependencies:", "      typescript:", `        specifier: ${entry[0]}`, `        version: ${entry[1]}`);
    lines.push("");
  }
  lines.push("packages:", "");
  if (packageVersion !== undefined) lines.push(`  typescript@${packageVersion}:`, "    resolution: {integrity: sha512-x}", "");
  return lines.join("\n");
}

const AGREE = lockfile({ ".": ["7.0.2", "7.0.2"], "packages/kernel": ["7.0.2", "7.0.2"], "packages/spike": ["7.0.2", "7.0.2"] }, "7.0.2");
const THREE = [manifest(".", "7.0.2"), manifest("packages/kernel", "7.0.2"), manifest("packages/spike", "7.0.2")];

function codes(problems: readonly PinProblem[]): string[] {
  return problems.map((problem) => problem.code);
}

describe("REQ-042/S-2 checkToolchainPins computes the problems of the typescript pins", () => {
  it("REQ-042/S-2/AC-7 computes the pin and each problem of the manifests: PIN_MISSING, PIN_DISAGREE, PIN_NOT_EXACT, PIN_NOT_V7", () => {
    // returns the pin and no problem when the manifests and the lockfile agree
    {
      expect(checkToolchainPins(THREE, AGREE)).toEqual({ pin: "7.0.2", problems: [] });
    }

    // reads the entry of dependencies as well as devDependencies
    {
      const only = [manifest(".", undefined, "7.0.2"), manifest("packages/kernel", "7.0.2")];
      const lock = lockfile({ ".": ["7.0.2", "7.0.2"], "packages/kernel": ["7.0.2", "7.0.2"] }, "7.0.2");
      expect(checkToolchainPins(only, lock)).toEqual({ pin: "7.0.2", problems: [] });
    }

    // reports PIN_MISSING without a pin and never an agreement
    {
      const bare: PinManifest[] = [{ file: "package.json", importer: ".", text: "{}" }, { file: "packages/kernel/package.json", importer: "packages/kernel", text: '{"devDependencies":{"vitest":"5.1.2"}}' }];
      const report = checkToolchainPins(bare, AGREE);
      expect(report.pin).toBeUndefined();
      expect(report.problems).toEqual([{ code: "PIN_MISSING", message: "no manifest has a typescript entry in dependencies or devDependencies" }]);
    }

    // ignores a manifest that is a JSON value without fields
    {
      const report = checkToolchainPins([{ file: "package.json", importer: ".", text: "null" }], AGREE);
      expect(codes(report.problems)).toEqual(["PIN_MISSING"]);
    }

    // reports PIN_DISAGREE with every file and value when the manifests differ
    {
      const report = checkToolchainPins([manifest(".", "7.0.1"), manifest("packages/kernel", "7.0.2")], lockfile({ ".": ["7.0.1", "7.0.1"] }, "7.0.1"));
      expect(report.pin).toBeUndefined();
      expect(report.problems).toEqual([{ code: "PIN_DISAGREE", message: "the typescript entries differ: package.json 7.0.1, packages/kernel/package.json 7.0.2" }]);
    }

    // reports PIN_DISAGREE when one manifest lists typescript in dependencies and devDependencies with different values
    {
      const report = checkToolchainPins([manifest(".", "7.0.2", "6.0.3")], AGREE);
      expect(codes(report.problems)).toEqual(["PIN_DISAGREE", "PIN_NOT_V7"]);
    }

    // reports PIN_NOT_EXACT for a range and names its file
    {
      const report = checkToolchainPins([manifest(".", "^7.0.2")], lockfile({ ".": ["^7.0.2", "7.0.2"] }, "7.0.2"));
      expect(report.problems.filter((problem) => problem.code === "PIN_NOT_EXACT")).toEqual([{ code: "PIN_NOT_EXACT", file: "package.json", message: "typescript ^7.0.2 is not an exact version" }]);
    }

    // accepts an exact prerelease version and refuses an incomplete one
    {
      expect(codes(checkToolchainPins([manifest(".", "7.1.0-beta.1")], lockfile({ ".": ["7.1.0-beta.1", "7.1.0-beta.1"] }, "7.1.0-beta.1")).problems)).toEqual([]);
      expect(codes(checkToolchainPins([manifest(".", "7.0")], lockfile({ ".": ["7.0", "7.0"] }, "7.0")).problems)).toContain("PIN_NOT_EXACT");
    }

    // reports PIN_NOT_V7 for another major and names its file
    {
      const report = checkToolchainPins([manifest(".", "6.0.3")], lockfile({ ".": ["6.0.3", "6.0.3"] }, "6.0.3"));
      expect(report.problems).toEqual([{ code: "PIN_NOT_V7", file: "package.json", message: "typescript 6.0.3 is not a 7.x version" }]);
    }

    // accepts multi-digit parts of an exact version and refuses a trailing or leading part
    {
      const check = (value: string): string[] => codes(checkToolchainPins([manifest(".", value)], lockfile({ ".": [value, value] }, value)).problems);
      expect(check("7.10.20")).toEqual([]);
      expect(check("17.0.2")).toEqual(["PIN_NOT_V7"]);
      for (const value of ["7.0.2.1", "v7.0.2", "7.0.2 ", "7.x.2", "7.0.x", "7..2", ".7.0.2", "7.0.2-"]) expect(check(value)).toContain("PIN_NOT_EXACT");
    }

    // does not compare the lockfile when the manifests disagree
    {
      const report = checkToolchainPins([manifest(".", "7.0.1"), manifest("packages/kernel", "7.0.2")], lockfile({}, undefined));
      expect(codes(report.problems)).toEqual(["PIN_DISAGREE"]);
    }
  });

  it("REQ-042/S-2/AC-7 computes LOCK_STALE for a missing package entry, a stale importer and an importer without a lockfile entry", () => {
    // reports LOCK_STALE when the lockfile has no typescript package entry for the pin
    {
      const report = checkToolchainPins(THREE, lockfile({ ".": ["7.0.2", "7.0.2"], "packages/kernel": ["7.0.2", "7.0.2"], "packages/spike": ["7.0.2", "7.0.2"] }, "7.0.1"));
      expect(report.problems).toEqual([{ code: "LOCK_STALE", file: "pnpm-lock.yaml", message: "the lockfile has no typescript@7.0.2: package entry" }]);
    }

    // reports LOCK_STALE for an importer whose specifier or version is not the pin
    {
      const specifier = checkToolchainPins(THREE, lockfile({ ".": ["7.0.2", "7.0.2"], "packages/kernel": ["7.0.1", "7.0.2"], "packages/spike": ["7.0.2", "7.0.2"] }, "7.0.2"));
      expect(specifier.problems).toEqual([{ code: "LOCK_STALE", file: "pnpm-lock.yaml", message: "importer packages/kernel has typescript 7.0.1 (version 7.0.2), the pin is 7.0.2" }]);
      const version = checkToolchainPins(THREE, lockfile({ ".": ["7.0.2", "7.0.2"], "packages/kernel": ["7.0.2", "7.0.2"], "packages/spike": ["7.0.2", "7.0.1"] }, "7.0.2"));
      expect(version.problems).toEqual([{ code: "LOCK_STALE", file: "pnpm-lock.yaml", message: "importer packages/spike has typescript 7.0.2 (version 7.0.1), the pin is 7.0.2" }]);
    }

    // reports LOCK_STALE for an importer whose manifest pins typescript but whose lockfile entry is missing
    {
      const report = checkToolchainPins(THREE, lockfile({ ".": ["7.0.2", "7.0.2"], "packages/kernel": ["7.0.2", "7.0.2"], "packages/spike": undefined }, "7.0.2"));
      expect(report.problems).toEqual([{ code: "LOCK_STALE", file: "pnpm-lock.yaml", message: "importer packages/spike pins typescript but has no typescript entry in the lockfile" }]);
    }

    // names a missing specifier or version of an importer entry with a question mark
    {
      const lock = ["importers:", "", "  .:", "    devDependencies:", "      typescript:", "        version: 7.0.2", "", "packages:", "", "  typescript@7.0.2:", ""].join("\n");
      expect(checkToolchainPins([manifest(".", "7.0.2")], lock).problems.map((problem) => problem.message)).toEqual(["importer . has typescript ? (version 7.0.2), the pin is 7.0.2"]);
      const noVersion = lock.replace("        version: 7.0.2", "        specifier: 7.0.2");
      expect(checkToolchainPins([manifest(".", "7.0.2")], noVersion).problems.map((problem) => problem.message)).toEqual(["importer . has typescript 7.0.2 (version ?), the pin is 7.0.2"]);
    }
  });

  it("REQ-042/S-2/AC-7 reads the importers and the package entries of the lockfile text, whatever its quotes, spaces and sections", () => {
    // does not take a quoted or indented entry of another package for the typescript package entry
    {
      const lock = `${lockfile({ ".": ["7.0.2", "7.0.2"] }, undefined)}  'typescript@7.0.2':\n    resolution: {}\n`;
      expect(codes(checkToolchainPins([manifest(".", "7.0.2")], lock).problems)).toEqual([]);
      const nested = `${lockfile({ ".": ["7.0.2", "7.0.2"] }, undefined)}    typescript@7.0.2:\n`;
      expect(codes(checkToolchainPins([manifest(".", "7.0.2")], nested).problems)).toEqual(["LOCK_STALE"]);
    }

    // reads quoted importers, specifiers and versions of the lockfile
    {
      const lock = ["importers:", "", "  '.':", "    devDependencies:", "      typescript:", "        specifier: '7.0.2'", '        version: "7.0.2"', "", "packages:", "", "  typescript@7.0.2:", "    resolution: {}", ""].join("\n");
      expect(checkToolchainPins([manifest(".", "7.0.2")], lock)).toEqual({ pin: "7.0.2", problems: [] });
    }

    // stops reading importers at the next top-level section and ignores other dependency names
    {
      const lock = [
        "importers:",
        "",
        "  .:",
        "    devDependencies:",
        "      typescript-eslint:",
        "        specifier: 8.75.0",
        "        version: 8.75.0",
        "      typescript:",
        "        specifier: 7.0.2",
        "        version: 7.0.2",
        "",
        "snapshots:",
        "",
        "  typescript:",
        "        specifier: 1.0.0",
        "        version: 1.0.0",
        "",
        "packages:",
        "",
        "  typescript@7.0.2:",
        "    resolution: {}",
        "",
      ].join("\n");
      expect(checkToolchainPins([manifest(".", "7.0.2")], lock)).toEqual({ pin: "7.0.2", problems: [] });
    }

    // reads only the importers section, whatever the sections before and after it
    {
      const before = ["snapshots:", "", "  foo:", "      typescript:", "        specifier: 1.0.0", "        version: 1.0.0", ""].join("\n");
      const lock = `${before}\nimporters:\n\n  .:\n    devDependencies:\n      typescript:\n        specifier: 7.0.2\n        version: 7.0.2\n\npackages:\n\n  typescript@7.0.2:\n`;
      expect(checkToolchainPins([manifest(".", "7.0.2")], lock)).toEqual({ pin: "7.0.2", problems: [] });
    }

    // reads importers with trailing spaces on the section line and an importer entry that ends its group
    {
      const lock = ["importers: ", "", "  .:", "    devDependencies:", "      typescript:", "        specifier: 7.0.2 ", "        version: 7.0.2 ", "      vitest:", "        specifier: 5.1.2", "        version: 5.1.2", "", "  packages/kernel:", "    devDependencies:", "      typescript:", "        specifier: 6.0.3", "        version: 6.0.3", "", "packages:", "", "  typescript@7.0.2:", ""].join("\n");
      const report = checkToolchainPins([manifest(".", "7.0.2"), manifest("packages/kernel", "7.0.2")], lock);
      expect(report.problems.map((problem) => problem.message)).toEqual(["importer packages/kernel has typescript 6.0.3 (version 6.0.3), the pin is 7.0.2"]);
    }
  });
});

describe("REQ-042/S-2 checkToolchainPins fails closed on the files it reads", () => {
  it("REQ-042/S-2/AC-8 reports PIN_MISSING for package.json when the root manifest is missing", () => {
    const report = checkToolchainPins([manifest("packages/kernel", "7.0.2"), manifest("packages/spike", "7.0.2")], lockfile({ "packages/kernel": ["7.0.2", "7.0.2"], "packages/spike": ["7.0.2", "7.0.2"] }, "7.0.2"));
    expect(report.problems).toEqual([{ code: "PIN_MISSING", file: "package.json", message: "the root package.json is missing" }]);
  });

  it("REQ-042/S-2/AC-9 reports MANIFEST_INVALID for a manifest that is not valid JSON and does not throw", () => {
    const broken: PinManifest = { file: "packages/kernel/package.json", importer: "packages/kernel", text: "{ not json" };
    const report = checkToolchainPins([manifest(".", "7.0.2"), broken], lockfile({ ".": ["7.0.2", "7.0.2"] }, "7.0.2"));
    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]?.code).toBe("MANIFEST_INVALID");
    expect(report.problems[0]?.file).toBe("packages/kernel/package.json");
    expect(report.problems[0]?.message).toContain("packages/kernel/package.json is not valid JSON: ");
  });
});
