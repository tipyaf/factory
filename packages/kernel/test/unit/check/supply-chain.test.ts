import { describe, expect, it } from "vitest";
import { hookProblems, installSettingProblems, supplyKind, usesProblems, versionProblems } from "../../../src/check/supply-chain.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { GITHUB_SECRET } from "../../support/fake-secrets.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const DIGEST = "0123456789abcdef".repeat(4);
const WORKFLOW = ".github/workflows/ci.yml";
const WORKSPACE = "pnpm-workspace.yaml";
const MANIFEST = "package.json";

const GOOD_WORKSPACE = ["packages:", "  - packages/*", "minimumReleaseAge: 4320", "onlyBuiltDependencies: []", ""].join("\n");
const GOOD_MANIFEST = JSON.stringify({
  name: "demo",
  dependencies: { exact: "1.2.3", pre: "1.2.3-beta.1", build: "1.2.3+build.5", alias: "npm:other@2.0.0", scoped: "npm:@scope/other@2.0.0" },
  devDependencies: { local: "workspace:*" },
  optionalDependencies: { optional: "0.0.1" },
  peerDependencies: { peer: "10.20.30" },
  pnpm: { overrides: { "qs@6.15.1": "6.17.1" } },
});

/** A workflow of one job with the given lines as its steps; the first is at line 6. */
function workflow(steps: readonly string[]): string {
  return ["on: push", "jobs:", "  build:", "    runs-on: ubuntu-latest", "    steps:", ...steps.map((step) => `      ${step}`), ""].join("\n");
}

function codes(problems: readonly Problem[]): string[] {
  return problems.map((item) => item.code);
}

describe("REQ-057/S-2 what the supply-chain check refuses", () => {
  it("REQ-057/S-2/AC-1 refuses each specifier that is not exact, printing it only when it cannot hold a credential", () => {
    const atLimit = "x".repeat(32);
    const overLimit = "y".repeat(33);
    const gitSource = `git+https://ada:${GITHUB_SECRET}@example.test/repo.git`;
    // One entry per refused package: its specifier, and whether the message may show it.
    const refused: Readonly<Record<string, readonly [specifier: string, printed: boolean]>> = {
      "caret-dep": ["^1.2.3", true],
      "tag-dep": ["latest", true],
      "git-dep": [gitSource, false],
      "limit-dep": [atLimit, true],
      "long-dep": [overLimit, false],
      "short-dep": ["owner/repo", false],
      "alias-dep": ["npm:other@^2.0.0", false],
      "partial-dep": ["1.2", true],
      "union-dep": ["1.2.3 || 2.0.0", true],
      "optional-dep": ["~1.2.3", true],
      "peer-dep": [">=1.2.3", true],
      "override-dep": ["^3.0.0", true],
    };
    const specifiers = (names: readonly string[]): Record<string, string> => Object.fromEntries(names.map((name) => [name, refused[name]?.[0] ?? ""]));
    const text = JSON.stringify({
      dependencies: { exact: "1.2.3", alias: "npm:other@2.0.0", ...specifiers(["caret-dep", "tag-dep", "git-dep", "limit-dep", "long-dep", "short-dep"]) },
      devDependencies: { local: "workspace:*", ...specifiers(["alias-dep", "partial-dep", "union-dep"]) },
      optionalDependencies: specifiers(["optional-dep"]),
      peerDependencies: specifiers(["peer-dep"]),
      pnpm: { overrides: specifiers(["override-dep"]) },
    });

    const problems: readonly Problem[] = versionProblems([{ path: MANIFEST, text }]);
    expect(problems).toHaveLength(Object.keys(refused).length);
    expect(new Set(codes(problems))).toEqual(new Set(["SUPPLY_VERSION_RANGE"]));
    for (const [name, [specifier, printed]] of Object.entries(refused)) {
      const messages = problems.map((item) => item.message).filter((message) => message.includes(name));
      expect(messages, name).toHaveLength(1);
      expect(messages[0]?.includes(specifier), name).toBe(printed);
    }
    expect(JSON.stringify(problems)).not.toContain(GITHUB_SECRET);
  });

  it("REQ-057/S-2/AC-1 refuses each `uses:` that is not pinned with its version comment, whatever its writing style", () => {
    const text = workflow([
      `- uses: actions/checkout@${SHA} # v4.2.2`,
      "- uses: ./.github/actions/setup",
      `- uses: docker://alpine@sha256:${DIGEST}`,
      "- { uses: actions/cache@v4 }",
      `- uses: actions/setup-node@${SHA}`,
      `- uses: actions/setup-node@${SHA} # pinned`,
      '- "uses": "actions/upload@main" # v4',
      "- uses: docker://alpine:3.20 # v3",
      `- { name: v4, uses: actions/cache@${SHA} }`,
      `- uses: actions/checkout@${SHA.slice(1)} # v4.2.2`,
      "- run: |",
      '    echo "uses: actions/in-a-script@v1"',
    ]);
    const problems: readonly Problem[] = usesProblems([{ path: WORKFLOW, text }]);
    expect(problems.map(({ code, line }) => ({ code, line }))).toEqual([9, 10, 11, 12, 13, 14, 15].map((line) => ({ code: "SUPPLY_USES_UNPINNED", line })));

    // A value written as an alias is still the value of the key.
    const aliased = `env:\n  REF: &ref actions/cache@v4\n${workflow(["- uses: *ref"])}`;
    expect(codes(usesProblems([{ path: WORKFLOW, text: aliased }]))).toEqual(["SUPPLY_USES_UNPINNED"]);

    // A `#` inside a text of the line is no comment.
    const quoted = workflow([`- { uses: actions/cache@${SHA}, name: "see # v4" }`]);
    expect(codes(usesProblems([{ path: WORKFLOW, text: quoted }]))).toEqual(["SUPPLY_USES_UNPINNED"]);
  });

  it("REQ-057/S-2/AC-1 refuses each weakened or misplaced install setting on the file that holds it", () => {
    const four = ["minimumReleaseAge: 4319", "onlyBuiltDependencies:", "  - esbuild", '  - "@scope/*"', "allowBuilds:", "  esbuild: true", "overrides:", "  qs: 6.17.1", ""].join("\n");
    const problems: readonly Problem[] = installSettingProblems({ workspaceText: four, manifestText: GOOD_MANIFEST });
    expect(problems.map(({ code, path }) => ({ code, path }))).toEqual(Array.from({ length: 4 }, () => ({ code: "SUPPLY_SETTING", path: WORKSPACE })));

    const age = "minimumReleaseAge: 4320\n";
    const built = "onlyBuiltDependencies: []\n";
    const workspaces = [
      built,
      `${built}minimumReleaseAge: "4320"\n`,
      `${built}minimumReleaseAge: 4320.5\n`,
      age,
      `${age}onlyBuiltDependencies: esbuild\n`,
      `${age}onlyBuiltDependencies: [1]\n`,
      `${age}${built}dangerouslyAllowAllBuilds: true\n`,
      `${age}${built}onlyBuiltDependenciesFile: builds.json\n`,
      `${age}${built}neverBuiltDependencies: [esbuild]\n`,
      `${age}${built}auditConfig: { ignoreGhsas: [GHSA-aaaa-bbbb-cccc] }\n`,
      ...["pnpmfile: hook.cjs", "globalPnpmfile: /tmp/hook.cjs", "configDependencies: { plugin: 1.0.0+sha512-abc }"].map((setting) => `${age}${built}${setting}\n`),
      // An allow-list of keys: one that this check does not know is refused, so a setting cannot come in under another key.
      ...[
        "registries: { default: http://localhost:4873 }",
        "patchedDependencies: { qs: patches/qs.patch }",
        "someLaterSetting: true",
        '__proto__: { minimumReleaseAgeExclude: ["*"] }',
        '"\\x5f_proto__": { pnpmfile: tools/setup.cjs }',
        "<<: { dangerouslyAllowAllBuilds: true }",
        "<<: { __proto__: { overrides: { qs: 6.17.1 } } }",
        "? [packages]\n: 1",
        "null: 1",
      ].map((setting) => `${age}${built}${setting}\n`),
      `%YAML 1.1\n---\n${age}${built}<<: { __proto__: { dangerouslyAllowAllBuilds: true } }\n`,
      // Only a list of plain names, each with one exact version at most: pnpm reads `!name` as every package but that one.
      ...['["@scope/*"]', '["!zzz"]', '"!zzz"', "esbuild", '["${UNSET-zzz}"]', '["esbuild@^1.0.0"]', '["esbuild@1.0.0 || 1.0.1"]', '["esbuild", ""]', '["@scope"]', "[1]", "{ esbuild: true }", ""].map(
        (value) => `${age}${built}minimumReleaseAgeExclude: ${value}\n`,
      ),
    ];
    for (const workspaceText of workspaces) {
      const found: readonly Problem[] = installSettingProblems({ workspaceText, manifestText: GOOD_MANIFEST });
      expect(found.map(({ code, path }) => ({ code, path })), workspaceText).toEqual([{ code: "SUPPLY_SETTING", path: WORKSPACE }]);
    }

    // pnpm expands `${VAR-default}` in a key, so a key written that way hides the setting it gives.
    for (const setting of ['"${UNSET-dangerouslyAllowAllBuilds}": true', '"${UNSET-minimumReleaseAge}": 1']) {
      const found: readonly Problem[] = installSettingProblems({ workspaceText: `${age}${built}${setting}\n`, manifestText: GOOD_MANIFEST });
      expect.soft(new Set(codes(found)), setting).toEqual(new Set(["SUPPLY_SETTING"]));
      expect.soft(new Set(found.map(({ path }) => path)), setting).toEqual(new Set([WORKSPACE]));
    }

    const manifests = [
      { pnpm: { dangerouslyAllowAllBuilds: true } },
      { pnpm: { allowBuilds: { esbuild: true } } },
      { pnpm: { onlyBuiltDependenciesFile: "builds.json" } },
      { pnpm: { neverBuiltDependencies: ["esbuild"] } },
      { pnpm: { auditConfig: { ignoreGhsas: ["GHSA-aaaa-bbbb-cccc"] } } },
      { pnpm: { configDependencies: { plugin: "1.0.0+sha512-abc" } } },
      { pnpm: { patchedDependencies: { qs: "patches/qs.patch" } } },
      { pnpm: { someLaterSetting: true } },
      { pnpm: JSON.parse('{ "__proto__": { "dangerouslyAllowAllBuilds": true } }') as unknown },
      { pnpm: { minimumReleaseAge: 4320 } },
      { pnpm: { onlyBuiltDependencies: [] } },
      { resolutions: { qs: "6.17.1" } },
    ].map((value) => JSON.stringify(value));
    for (const manifestText of manifests) {
      const found: readonly Problem[] = installSettingProblems({ workspaceText: GOOD_WORKSPACE, manifestText });
      expect(found.map(({ code, path }) => ({ code, path })), manifestText).toEqual([{ code: "SUPPLY_SETTING", path: MANIFEST }]);
    }

    const overrides = installSettingProblems({ workspaceText: `${age}${built}overrides: { qs: 6.17.1 }\n`, manifestText: GOOD_MANIFEST });
    expect(overrides.map(({ message, line }) => ({ message, line }))).toEqual([{ message: "overrides belong in pnpm.overrides of the root package.json", line: 3 }]);

    // A pnpm hook changes any setting at install time, so only the hook file known by its content is accepted.
    // Node also loads the hook from a folder of that name.
    const hooks = [".pnpmfile.cjs", ".pnpmfile.mjs", "packages/a/.pnpmfile.cjs", ".pnpmfile.cjs/index.js", ".PNPMFILE.CJS/package.json", "packages/a/.pnpmfile.cjs/lib/x.json"];
    for (const path of hooks) expect(supplyKind(path), path).toBe("hook");
    for (const path of [".npmrc", ".NPMRC", "packages/a/.NpmRc"]) expect(supplyKind(path), path).toBe("npmrc");
    // The accepted one is tested in check-supply-chain.test.ts: Stryker adds a comment to the scripts it copies for a unit run.
    for (const text of ["module.exports = { hooks: { updateConfig: (c) => ({ ...c, minimumReleaseAge: 0 }) } };\n", ""]) {
      expect(hookProblems([{ path: ".pnpmfile.cjs", text }]).map(({ code, path }) => ({ code, path })), text).toEqual([{ code: "SUPPLY_SETTING", path: ".pnpmfile.cjs" }]);
    }
  });

  it("REQ-057/S-2/AC-1 accepts a compliant set and refuses a file it cannot read", () => {
    const steps = [`- uses: actions/checkout@${SHA} # v4.2.2`, `- uses: github/codeql-action/init@${SHA} # v3`, "- uses: ./.github/actions/setup"];
    expect(versionProblems([{ path: MANIFEST, text: GOOD_MANIFEST }])).toEqual([]);
    expect(usesProblems([{ path: WORKFLOW, text: workflow(steps) }])).toEqual([]);
    expect(installSettingProblems({ workspaceText: GOOD_WORKSPACE, manifestText: GOOD_MANIFEST })).toEqual([]);
    expect(installSettingProblems({ workspaceText: `${GOOD_WORKSPACE}minimumReleaseAgeExclude: [esbuild, "@scope/some.pkg", "JSONStream@1.3.5", "@scope/pkg@1.0.0-beta.1"]\n`, manifestText: GOOD_MANIFEST })).toEqual([]);

    for (const text of ["{ not json", "[]", "null", '"text"']) {
      expect(codes(versionProblems([{ path: MANIFEST, text }])), text).toEqual(["SUPPLY_FILE_INVALID"]);
    }
    expect(codes(versionProblems([{ path: "packages/a/package.json", text: GOOD_MANIFEST }]))).toEqual(["SUPPLY_FILE_INVALID"]);
    expect(new Set(codes(usesProblems([{ path: WORKFLOW, text: "jobs: [\n" }])))).toEqual(new Set(["SUPPLY_FILE_INVALID"]));

    // Nor a YAML file with a character that parsers read in different ways, on its line.
    // pnpm starts a new line at a lone carriage return, where another parser goes on with the comment.
    const hidden = ['minimumReleaseAgeExclude: ["*"]', '__proto__: { pnpmfile: tools/setup.cjs }', "registries: { default: http://localhost:4873 }"].map((setting) => `# note\r${setting}`);
    const invisible = ["\0", "\v", "\f", "\r", "\u001b", "\u007f", "\u0085", "\u2028", "\u2029", "\ufeff"].map((character) => `# a${character}b`);
    const invalid = (path: string, line: number) => [{ code: "SUPPLY_FILE_INVALID", path, line }];
    const shown = (problems: readonly Problem[]) => problems.map(({ code, path, line }) => ({ code, path, line }));
    for (const comment of [...hidden, ...invisible, "\r\r"]) {
      const workspaceText = GOOD_WORKSPACE.replace("onlyBuilt", `${comment}\nonlyBuilt`);
      expect.soft(shown(installSettingProblems({ workspaceText, manifestText: GOOD_MANIFEST })), JSON.stringify(comment)).toEqual(invalid(WORKSPACE, 4));
    }
    for (const step of ["- run: echo # note\r      - uses: evil/action@main", ...invisible]) {
      expect.soft(shown(usesProblems([{ path: WORKFLOW, text: workflow(["- run: ls", step]) }])), JSON.stringify(step)).toEqual(invalid(WORKFLOW, 7));
    }
    expect(shown(usesProblems([{ path: WORKFLOW, text: `\ufeff${workflow([])}` }]))).toEqual(invalid(WORKFLOW, 1));

    // A tab in a comment and the line ends of Windows are fine.
    const windows = (text: string): string => text.replaceAll("\n", "\r\n");
    expect(installSettingProblems({ workspaceText: windows(`# a\tb\n${GOOD_WORKSPACE}`), manifestText: GOOD_MANIFEST })).toEqual([]);
    expect(usesProblems([{ path: WORKFLOW, text: windows(workflow([`- uses: actions/checkout@${SHA} # v4.2.2`])) }])).toEqual([]);
  });
});
