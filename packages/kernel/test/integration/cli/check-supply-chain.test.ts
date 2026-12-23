import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { fx, git } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const HIGH = "GHSA-dddd-eeee-ffff";
const RANGED = "packages/a/package.json";
const SHA = "0123456789abcdef0123456789abcdef01234567";

const COMPLIANT: Readonly<Record<string, string>> = {
  ".factory/project.yaml": "format: 1\ncomponents:\n  kernel:\n    path: packages/kernel\n",
  "package.json": JSON.stringify({ name: "demo", private: true, devDependencies: { vitest: "5.1.2" } }),
  "pnpm-workspace.yaml": "packages:\n  - packages/*\nminimumReleaseAge: 4320\nonlyBuiltDependencies: []\n",
  ".github/workflows/ci.yml": `on: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@${SHA} # v4.2.2\n`,
};

const REFUSED: Readonly<Record<string, string>> = {
  [RANGED]: JSON.stringify({ name: "a", dependencies: { "left-pad": "^1.2.3" } }),
  ".npmrc": "dangerously-allow-all-builds=true\n",
};

async function writeAll(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/** A git repository that tracks `files`, in a fresh temporary folder removed afterwards. */
async function withRepo(files: Readonly<Record<string, string>>, fn: (root: string) => Promise<void>): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), "fx-supply-"));
  const root = join(parent, "demo");
  try {
    await writeAll(root, files);
    await git(["init", "-q", "-b", "main"], root);
    await git(["add", "-A"], root);
    await fn(root);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

/** The report of `pnpm audit --json`, with one `high` advisory or none. */
function report(high: boolean): string {
  const advisory = { github_advisory_id: HIGH, severity: "high", module_name: "left-pad", title: "Pads too far" };
  return JSON.stringify({
    advisories: high ? { "1001": advisory } : {},
    metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: high ? 1 : 0, critical: 0 } },
  });
}

interface FakePnpm {
  readonly env: Readonly<Record<string, string>>;
  /** The arguments of every call so far, one after the other. */
  args(): Promise<string[]>;
}

/** Puts first on `PATH` a `pnpm` that logs its arguments, prints `output` and exits with `exit`. */
async function fakePnpm(root: string, output: string, exit: number): Promise<FakePnpm> {
  const dir = await mkdtemp(join(root, "..", "bin-"));
  const log = join(dir, "args.txt");
  await writeFile(join(dir, "output.json"), output);
  await writeFile(join(dir, "pnpm"), `#!/bin/sh\nprintf '%s\\n' "$@" >> "${log}"\ncat "${join(dir, "output.json")}"\nexit ${String(exit)}\n`, { mode: 0o755 });
  return {
    env: { PATH: `${dir}:${process.env["PATH"] ?? ""}` },
    args: async () => (await readFile(log, "utf8")).trimEnd().split("\n"),
  };
}

describe("REQ-057/S-2 fx check supply-chain and fx check audit", () => {
  it("REQ-057/S-2/AC-3 the supply-chain check reports a range and a tracked .npmrc", async () => {
    await withRepo({ ...COMPLIANT, ...REFUSED }, async (root) => {
      const text = await fx(["check", "supply-chain"], root);
      expect(text.code, text.stdout + text.stderr).toBe(1);
      const rows = text.stdout.trimEnd().split("\n");
      expect(rows).toHaveLength(3);
      expect(text.stdout).toMatch(/^packages\/a\/package\.json:\d+ SUPPLY_VERSION_RANGE .*left-pad/m);
      expect(text.stdout).toMatch(/^\.npmrc:\d+ SUPPLY_SETTING ./m);
      expect(rows.at(-1)).toMatch(/^2 problems in \d+ files$/);

      const json = await fx(["check", "supply-chain", "--json"], root);
      expect(json.code, json.stdout + json.stderr).toBe(1);
      const parsed = JSON.parse(json.stdout) as { readonly problems: readonly { readonly path: string; readonly code: string }[]; readonly files: number };
      expect(new Set(parsed.problems.map(({ path, code }) => `${path} ${code}`))).toEqual(new Set([`${RANGED} SUPPLY_VERSION_RANGE`, ".npmrc SUPPLY_SETTING"]));
      expect(rows.at(-1)).toBe(`2 problems in ${String(parsed.files)} files`);
    });

    // A tracked .npmrc is refused even when it cannot be read: a link to a file made later, or a deleted file.
    await withRepo({ ...COMPLIANT, "packages/a/.npmrc": "" }, async (root) => {
      await symlink("../made-at-install-time", join(root, ".npmrc"));
      await git(["add", "-A"], root);
      await rm(join(root, "packages/a/.npmrc"));
      const unread = await fx(["check", "supply-chain"], root);
      expect.soft(unread.code, unread.stdout + unread.stderr).toBe(1);
      expect.soft(unread.stdout).toMatch(/^\.npmrc:\d+ SUPPLY_SETTING ./m);
      expect.soft(unread.stdout).toMatch(/^packages\/a\/\.npmrc:\d+ SUPPLY_SETTING ./m);
    });

    // pnpm also reads a manifest in YAML or JSON5, and runs a hook file: both are refused, a hook that is a dangling link too.
    await withRepo({ ...COMPLIANT, "packages/a/package.yaml": "dependencies:\n  evil: ^1.0.0\n", "packages/b/package.json5": "{}\n" }, async (root) => {
      await symlink("made-at-install-time", join(root, ".pnpmfile.cjs"));
      await git(["add", "-A"], root);
      const { code, stdout, stderr } = await fx(["check", "supply-chain"], root);
      expect.soft(code, stdout + stderr).toBe(1);
      expect.soft(stdout).toMatch(/^\.pnpmfile\.cjs:\d+ SUPPLY_SETTING ./m);
      for (const name of ["a/package.yaml", "b/package.json5"]) expect.soft(stdout).toContain(`packages/${name}:1 SUPPLY_FILE_INVALID `);
    });

    // The hook file of this repository is known by its content: one more line and it is refused.
    const hook = await readFile(join(repoRoot, ".pnpmfile.cjs"), "utf8");
    await withRepo({ ...COMPLIANT, ".pnpmfile.cjs": hook }, async (root) => {
      const known = await fx(["check", "supply-chain"], root);
      expect.soft(known.code, known.stdout + known.stderr).toBe(0);
      await writeAll(root, { ".pnpmfile.cjs": `${hook}\n` });
      const changed = await fx(["check", "supply-chain"], root);
      expect.soft(changed.code, changed.stdout + changed.stderr).toBe(1);
      expect.soft(changed.stdout).toMatch(/^\.pnpmfile\.cjs:\d+ SUPPLY_SETTING ./m);
    });

    // Its content is accepted at the root only, and a folder with the name of a hook file is a hook too.
    await withRepo({ ...COMPLIANT, "packages/a/.pnpmfile.cjs": hook, ".pnpmfile.cjs/index.js": hook }, async (root) => {
      const { code, stdout, stderr } = await fx(["check", "supply-chain"], root);
      expect.soft(code, stdout + stderr).toBe(1);
      expect.soft(stdout).toMatch(/^packages\/a\/\.pnpmfile\.cjs:\d+ SUPPLY_SETTING ./m);
      expect.soft(stdout).toMatch(/^\.pnpmfile\.cjs\/index\.js:\d+ SUPPLY_SETTING ./m);
    });

    // A package name with line breaks cannot forge a line of the output.
    const forged = "x\n0 problems in 2 files\r\n::stop-commands::t\ny";
    await withRepo({ ...COMPLIANT, [RANGED]: JSON.stringify({ name: "a", dependencies: { [forged]: "^1.0.0" } }) }, async (root) => {
      const { code, stdout, stderr } = await fx(["check", "supply-chain"], root);
      expect(code, stdout + stderr).toBe(1);
      const printed = stdout.trimEnd().split(/[\r\n]+/);
      expect(printed, stdout).toHaveLength(2);
      expect(printed[0]).toMatch(/^packages\/a\/package\.json:\d+ SUPPLY_VERSION_RANGE /);
      expect(printed[1]).toMatch(/^1 problems in \d+ files$/);
    });
  });

  it("REQ-057/S-2/AC-3 the audit reports a high advisory, passing pnpm no other argument", async () => {
    await withRepo(COMPLIANT, async (root) => {
      const pnpm = await fakePnpm(root, report(true), 1);
      const text = await fx(["check", "audit"], root, pnpm.env);
      expect(text.code, text.stdout + text.stderr).toBe(1);
      expect(text.stdout).toMatch(new RegExp(`AUDIT_ADVISORY .*${HIGH}`));
      expect(text.stdout.trimEnd().split("\n").at(-1)).toBe("1 problems");
      expect(await pnpm.args()).toEqual(["audit", "--json", "--audit-level", "low"]);

      // The allow file of the project folder lets the advisory through, and the command still shows it.
      const expires = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      await writeAll(root, { ".factory/security/audit-allow.yaml": `format: 1\nallow:\n  - advisory: ${HIGH}\n    reason: the vulnerable path is not used\n    expires: ${expires}\n` });
      const excepted = await fx(["check", "audit"], root, pnpm.env);
      expect(excepted.code, excepted.stdout + excepted.stderr).toBe(0);
      expect(excepted.stdout).toContain(HIGH);
      const json = await fx(["check", "audit", "--json"], root, pnpm.env);
      expect(JSON.parse(json.stdout)).toEqual({ problems: [], excepted: [HIGH] });
    });
  });

  it("REQ-057/S-2/AC-3 both accept a compliant repository, whatever its untracked files, and refuse an unknown argument", async () => {
    await withRepo(COMPLIANT, async (root) => {
      await writeAll(root, REFUSED);
      const pnpm = await fakePnpm(root, report(false), 0);
      const supply = await fx(["check", "supply-chain"], root);
      expect(supply.code, supply.stdout + supply.stderr).toBe(0);
      expect(supply.stdout).toMatch(/^0 problems in \d+ files$/m);
      const audit = await fx(["check", "audit"], root, pnpm.env);
      expect(audit.code, audit.stdout + audit.stderr).toBe(0);
      expect(audit.stdout.trimEnd()).toBe("0 problems");
      for (const command of ["supply-chain", "audit"]) {
        expect((await fx(["check", command, "--ignore"], root, pnpm.env)).code, command).toBe(2);
      }
    });
  });

  it("REQ-057/S-2/AC-3 a pnpm that fails or is missing is AUDIT_UNREADABLE, whatever it prints", async () => {
    await withRepo(COMPLIANT, async (root) => {
      const failing = await fakePnpm(root, report(false), 2);
      const empty = await mkdtemp(join(root, "..", "empty-"));
      for (const env of [failing.env, { PATH: `${empty}:/usr/bin:/bin` }]) {
        const result = await fx(["check", "audit"], root, env);
        expect(result.code, result.stdout + result.stderr).toBe(1);
        expect(result.stdout).toContain("AUDIT_UNREADABLE");
      }
    });
  });
});
