import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { gitleaksArgs } from "../../../src/check/box-kernel.ts";
import { secretFingerprint } from "../../../src/check/secrets.ts";
import { readTree, runKernelCheck } from "../../../src/loop/box-kernel.ts";
import { type KernelRepo, withKernelRepo } from "../../support/box-kernel-repo.ts";
import { realGit } from "../../support/failing-git.ts";
import { ALLOW_FILE, GITHUB_SECRET, NPM_SECRET } from "../../support/fake-secrets.ts";
import { PRIVATE_ADDRESS, PRIVATE_PARTS } from "../../support/private-address.ts";
import { git } from "../../support/story-repo.ts";

const TODAY = "2026-12-23";
const ABSENT = "0123456789abcdef0123456789abcdef01234567";
const MINUTES = 5;
const LIMIT_MS = MINUTES * 60_000;
const AUDIT_ALLOW = ".factory/security/audit-allow.yaml";
const FIRST = "GHSA-dddd-eeee-ffff";
const SECOND = "GHSA-gggg-hhhh-jjjj";
const LOCKFILE = "lockfileVersion: '9.0'\n";
const CONFIG = 'title = "the config of main"\n';
const CLEAN_LOG = "10:00AM INF 1 commits scanned.\n10:00AM INF no leaks found\n";

function secretAllow(...secrets: readonly string[]): string {
  const rows = secrets.flatMap((secret) => [`  - fingerprint: "${secretFingerprint(secret)}"`, "    reason: an invented value of a test", `    expires: ${TODAY}`]);
  return ["format: 1", "allow:", ...rows, ""].join("\n");
}

function auditAllow(...ids: readonly string[]): string {
  const rows = ids.flatMap((id) => [`  - advisory: ${id}`, "    reason: the vulnerable path is not used", `    expires: ${TODAY}`]);
  return ["format: 1", "allow:", ...rows, ""].join("\n");
}

/** A report of `pnpm audit --json` with one high advisory per id. */
function report(...ids: readonly string[]): string {
  const advisories = ids.map((id, index) => [String(1000 + index), { github_advisory_id: id, severity: "high", module_name: "left-pad", title: "Pads too far" }] as const);
  return JSON.stringify({
    advisories: Object.fromEntries(advisories),
    metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: ids.length, critical: 0 } },
  });
}

interface AuditAnswer {
  readonly report: string | undefined;
  readonly timedOut: boolean;
}

interface GitleaksAnswer {
  readonly code: number;
  readonly log: string;
  readonly timedOut: boolean;
}

interface Seen {
  readonly port: "audit" | "gitleaks";
  readonly folder: string;
  readonly entries: readonly string[];
  readonly timeoutMs: number;
  readonly args: readonly string[];
}

/** Ports that record the folder each call sees, then give the answer. */
function fakePorts(audit: () => Promise<AuditAnswer>, gitleaks: () => Promise<GitleaksAnswer>) {
  const seen: Seen[] = [];
  const ports = {
    audit: async (folder: string, timeoutMs: number): Promise<AuditAnswer> => {
      seen.push({ port: "audit", folder, entries: await readdir(folder), timeoutMs, args: [] });
      return audit();
    },
    gitleaks: async (args: readonly string[], cwd: string, timeoutMs: number): Promise<GitleaksAnswer> => {
      seen.push({ port: "gitleaks", folder: cwd, entries: await readdir(cwd), timeoutMs, args });
      return gitleaks();
    },
  };
  return { ports, seen };
}

const cleanPorts = () =>
  fakePorts(
    () => Promise.resolve({ report: report(), timedOut: false }),
    () => Promise.resolve({ code: 0, log: CLEAN_LOG, timedOut: false }),
  );

type Id = "audit" | "gitleaks" | "secrets" | "supply-chain";

interface Outcome {
  readonly problems: readonly { readonly code: string; readonly message: string }[];
  readonly timedOut: boolean;
}

/** Runs one check in a folder that no other check used, as `fx box ci` does for each commit. */
async function runCheck(repo: KernelRepo, id: Id, sha: string, ports = cleanPorts().ports, timeoutMin = MINUTES): Promise<Outcome> {
  const folder = join(repo.root, "kernel");
  await rm(folder, { recursive: true, force: true });
  return runKernelCheck({ id, timeoutMin }, { sha, main: repo.main, clone: repo.clone, folder, today: TODAY }, ports);
}

const MAIN: Readonly<Record<string, string>> = {
  "README.md": "demo\n",
  "package.json": JSON.stringify({ name: "demo", private: true }),
  "pnpm-workspace.yaml": "packages:\n  - packages/*\nminimumReleaseAge: 4320\nonlyBuiltDependencies: []\n",
  [ALLOW_FILE]: secretAllow(NPM_SECRET),
};

describe("REQ-062/S-3 the checks that read git objects", () => {
  it("REQ-062/S-3/AC-3 secrets reports the secret that main does not accept, though the commit adds an entry for it", async () => {
    await withKernelRepo(MAIN, async (repo) => {
      const sha = await repo.commit("fx/a", "main", {
        "src/leak.txt": `first\n${GITHUB_SECRET}\n`,
        "src/accepted.txt": `${NPM_SECRET}\n`,
        [ALLOW_FILE]: secretAllow(NPM_SECRET, GITHUB_SECRET),
      });
      const result = await runCheck(repo, "secrets", sha);
      expect(result.timedOut).toBe(false);
      expect(result.problems.map((problem) => problem.code)).toEqual(["SECRET_FOUND"]);
      expect(result.problems[0]?.message).toMatch(/^secrets src\/leak\.txt:2 /);
      expect(JSON.stringify(result.problems)).not.toContain(GITHUB_SECRET);

      const clean = await runCheck(repo, "secrets", repo.main);
      expect(clean).toEqual({ problems: [], timedOut: false });
    });
  });

  it("REQ-062/S-3/AC-3 supply-chain refuses a manifest that is a link or a submodule, and a version range", async () => {
    await withKernelRepo(MAIN, async (repo) => {
      const sha = await repo.commit("fx/a", "main", {
        // The target is itself a valid manifest: only the mode of the entry tells that it is a link.
        "package.json": { link: "{}" },
        "packages/a/package.json": JSON.stringify({ name: "a", dependencies: { "left-pad": "^1.0.0" } }),
        "packages/b/package.json": { submodule: ABSENT },
      });
      const { problems } = await runCheck(repo, "supply-chain", sha);
      const codesAt = (path: string): string[] => problems.filter((problem) => problem.message.startsWith(`supply-chain ${path}:`)).map((problem) => problem.code);
      expect(codesAt("package.json")).toContain("SUPPLY_FILE_INVALID");
      expect(codesAt("packages/b/package.json")).toContain("SUPPLY_FILE_INVALID");
      expect(codesAt("packages/a/package.json")).toEqual(["SUPPLY_VERSION_RANGE"]);

      const clean = await runCheck(repo, "supply-chain", repo.main);
      expect(clean).toEqual({ problems: [], timedOut: false });
    });
  });

  it("REQ-062/S-3/AC-3 a commit or a file that is not in the clone gives problems, never a pass", async () => {
    await withKernelRepo(MAIN, async (repo) => {
      const sha = await repo.commit("fx/a", "main", { "src/gone.txt": "an object the clone loses\n" });
      const blob = await git(["rev-parse", `${sha}:src/gone.txt`], repo.clone);
      await rm(join(repo.clone, ".git", "objects", blob.slice(0, 2), blob.slice(2)));
      for (const commit of [ABSENT, sha]) {
        const tree = (await readTree(commit, repo.clone, LIMIT_MS)) as { readonly files?: unknown; readonly problems?: readonly { readonly code: string }[] };
        expect(tree.files, commit).toBeUndefined();
        expect(tree.problems?.map((problem) => problem.code), commit).toEqual(["BOX_KERNEL_GIT"]);
        for (const id of ["secrets", "supply-chain"] as const) {
          const { problems } = await runCheck(repo, id, commit);
          expect(problems.length, `${id} ${commit}`).toBeGreaterThan(0);
        }
      }
    });
  });

  it("REQ-062 a git that cannot start is a problem of the check, not an exception", async () => {
    await withKernelRepo({ "README.md": "demo\n" }, async (repo) => {
      const tree = (await readTree(ABSENT, join(repo.clone, "no-such-folder"), LIMIT_MS)) as { readonly problems?: readonly { readonly code: string }[] };
      expect(tree.problems?.map((problem) => problem.code)).toEqual(["BOX_KERNEL_GIT"]);
    });
  });

  it("REQ-062/S-3/AC-3 a file cannot shift or hide the next one, nor forge a line of the output", async () => {
    await withKernelRepo({ "README.md": "demo\n" }, async (repo) => {
      const files = { "a.txt": "é€𝄞\n", "b.txt": `${ABSENT} blob 3\nabc\n${ABSENT} missing`, "c.txt": "", "d\nsecrets passed": `${GITHUB_SECRET}\n` };
      const sha = await repo.commit("fx/a", "main", { ...files, "e-link": { link: "a.txt" }, "f-module": { submodule: ABSENT } });
      const tree = (await readTree(sha, repo.clone, LIMIT_MS)) as { readonly files?: readonly { readonly path: string; readonly text: string }[] };
      expect(Object.fromEntries((tree.files ?? []).map((file) => [file.path, file.text]))).toEqual({
        "README.md": "demo\n",
        ...files,
        "e-link": "a.txt",
        "f-module": "",
      });

      const { problems } = await runCheck(repo, "secrets", sha);
      expect(problems.map((problem) => problem.code)).toEqual(["SECRET_FOUND"]);
      expect(problems[0]?.message).toMatch(/^secrets d secrets passed:1 [^\n]+$/);
    });
  });
});

describe("REQ-062/S-3 the checks that start a program", () => {
  const AUDITED: Readonly<Record<string, string>> = { ...MAIN, "pnpm-lock.yaml": "lockfileVersion: 'main'\n", ".gitleaks.toml": CONFIG, [AUDIT_ALLOW]: auditAllow(FIRST) };
  const HOSTILE: Readonly<Record<string, string>> = {
    "pnpm-lock.yaml": LOCKFILE,
    ".npmrc": "registry=https://registry.example.test/\n",
    ".pnpmfile.cjs": "module.exports = {};\n",
    ".gitleaks.toml": 'title = "the config of the commit"\n',
    [AUDIT_ALLOW]: auditAllow(FIRST, SECOND),
  };

  it("REQ-062/S-3/AC-4 the audit sees the lockfile of the commit only, and main's allow file decides", async () => {
    await withKernelRepo(AUDITED, async (repo) => {
      const sha = await repo.commit("fx/a", "main", HOSTILE);
      const folder = join(repo.root, "kernel", "audit");
      const seenFiles: { readonly mode: number; readonly lockfile: string }[] = [];
      const auditing = (...ids: readonly string[]) =>
        fakePorts(
          async () => {
            seenFiles.push({ mode: (await stat(folder)).mode & 0o777, lockfile: await readFile(join(folder, "pnpm-lock.yaml"), "utf8") });
            return { report: report(...ids), timedOut: false };
          },
          () => Promise.reject(new Error("not expected")),
        );

      const accepted = auditing(FIRST);
      expect(await runCheck(repo, "audit", sha, accepted.ports)).toEqual({ problems: [], timedOut: false });
      expect(accepted.seen.map(({ port, folder: at, entries }) => ({ port, at, entries }))).toEqual([{ port: "audit", at: folder, entries: ["pnpm-lock.yaml"] }]);
      expect(seenFiles).toEqual([{ mode: 0o700, lockfile: LOCKFILE }]);
      expect(accepted.seen[0]?.timeoutMs).toBeGreaterThan(0);
      expect(accepted.seen[0]?.timeoutMs).toBeLessThanOrEqual(LIMIT_MS);

      const { problems } = await runCheck(repo, "audit", sha, auditing(FIRST, SECOND).ports);
      expect(problems.map((problem) => problem.code)).toEqual(["AUDIT_ADVISORY"]);
      expect(problems[0]?.message).toMatch(/^audit /);
      expect(problems[0]?.message).toContain(SECOND);
    });
  });

  it("REQ-062/S-3/AC-4 gitleaks gets an empty folder and the config of main", async () => {
    await withKernelRepo(AUDITED, async (repo) => {
      const sha = await repo.commit("fx/a", "main", HOSTILE);
      const config = join(repo.root, "kernel", "gitleaks.toml");
      const configs: string[] = [];
      const { ports, seen } = fakePorts(
        () => Promise.reject(new Error("not expected")),
        async () => {
          configs.push(await readFile(config, "utf8"));
          return { code: 0, log: CLEAN_LOG, timedOut: false };
        },
      );
      expect(await runCheck(repo, "gitleaks", sha, ports)).toEqual({ problems: [], timedOut: false });
      expect(configs).toEqual([CONFIG]);
      expect(seen).toHaveLength(1);
      expect(seen[0]?.folder).toBe(join(repo.root, "kernel", "gitleaks"));
      expect(seen[0]?.entries).toEqual([]);
      expect(seen[0]?.args).toEqual(gitleaksArgs({ clone: repo.clone, main: repo.main, sha, config }));
      expect(seen[0]?.timeoutMs).toBeGreaterThan(0);
      expect(seen[0]?.timeoutMs).toBeLessThanOrEqual(LIMIT_MS);
    });
  });

  it("REQ-062/S-3/AC-4 without a lockfile or without a config of main nothing is run and the check fails", async () => {
    await withKernelRepo(MAIN, async (repo) => {
      // Only the commit has a gitleaks config: it does not stand in for the missing one of main.
      const sha = await repo.commit("fx/a", "main", { ".gitleaks.toml": CONFIG });
      const { ports, seen } = cleanPorts();
      const audit = await runCheck(repo, "audit", sha, ports);
      expect(audit.problems.map((problem) => problem.code)).toEqual(["AUDIT_UNREADABLE"]);
      const gitleaks = await runCheck(repo, "gitleaks", sha, ports);
      expect(gitleaks.problems.map((problem) => problem.code)).toEqual(["GITLEAKS_FAILED"]);
      expect(seen).toEqual([]);
    });
  });

  it("REQ-062/S-3/AC-4 a port that times out with a clean answer, gives no report or throws is never a pass", async () => {
    await withKernelRepo(AUDITED, async (repo) => {
      const sha = await repo.commit("fx/a", "main", HOSTILE);
      const late = fakePorts(
        () => Promise.resolve({ report: report(), timedOut: true }),
        () => Promise.resolve({ code: 0, log: CLEAN_LOG, timedOut: true }),
      );
      const broken = fakePorts(
        () => Promise.reject(new Error("down\nsecrets passed")),
        () => Promise.reject(new Error("down\nsecrets passed")),
      );
      for (const id of ["audit", "gitleaks"] as const) {
        expect((await runCheck(repo, id, sha, late.ports)).timedOut, id).toBe(true);
        const { problems } = await runCheck(repo, id, sha, broken.ports);
        expect(problems.map((problem) => problem.code), id).toEqual(["BOX_KERNEL_ERROR"]);
        expect(problems[0]?.message, id).not.toContain("\n");
      }
      const silent = fakePorts(
        () => Promise.resolve({ report: undefined, timedOut: false }),
        () => Promise.reject(new Error("not expected")),
      );
      const { problems } = await runCheck(repo, "audit", sha, silent.ports);
      expect(problems.map((problem) => problem.code)).toEqual(["AUDIT_UNREADABLE"]);
    });
  });
});

describe("REQ-065/S-2 the secrets check judges the new commits", () => {
  /** Commits as `repo.commit` does, with a private author. */
  async function commitAsPrivate(repo: KernelRepo, branch: string, base: string, files: Parameters<KernelRepo["commit"]>[2]): Promise<string> {
    const seed = join(repo.root, "seed");
    await git(["config", "author.email", PRIVATE_ADDRESS], seed);
    try {
      return await repo.commit(branch, base, files);
    } finally {
      await git(["config", "--unset", "author.email"], seed);
    }
  }

  function codes(outcome: Outcome): string[] {
    for (const part of [...PRIVATE_PARTS, GITHUB_SECRET]) expect(JSON.stringify(outcome.problems)).not.toContain(part);
    for (const { message } of outcome.problems) expect(message).not.toContain("\n");
    return outcome.problems.map((problem) => problem.code).sort();
  }

  it("REQ-065/S-2/AC-1 accepts a correct commit on an old private one, and refuses a private author and an added address beside a secret", async () => {
    await withKernelRepo(MAIN, async (seeded) => {
      const main = await commitAsPrivate(seeded, "main", seeded.main, { "old.txt": `${PRIVATE_ADDRESS}\n` });
      const correct = await seeded.commit("fx/a", main, { "new.txt": "write to ada@example.com\n" });
      const identity = await commitAsPrivate(seeded, "fx/b", correct, { "other.txt": "other\n" });
      const content = await seeded.commit("fx/c", correct, { "added.txt": `one\n${PRIVATE_ADDRESS}\n`, "leak.txt": `${GITHUB_SECRET}\n` });
      const bare = join(seeded.root, "bare.git");
      await git(["clone", "-q", "--bare", join(seeded.root, "O.git"), bare], seeded.root);
      const repo = { ...seeded, main, clone: bare };

      expect(await runCheck(repo, "secrets", correct)).toEqual({ problems: [], timedOut: false });
      const byIdentity = await runCheck(repo, "secrets", identity);
      expect(codes(byIdentity)).toEqual(["EMAIL_IDENTITY"]);
      expect(byIdentity.problems[0]?.message).toContain(identity.slice(0, 7));
      const byContent = await runCheck(repo, "secrets", content);
      expect(codes(byContent)).toEqual(["EMAIL_FOUND", "SECRET_FOUND"]);
      expect(byContent.problems.find((problem) => problem.code === "EMAIL_FOUND")?.message).toContain("added.txt:2");
    });
  });

  it("REQ-065/S-2/AC-1 is not blinded by a later removal, a replace ref or the name of a file", async () => {
    await withKernelRepo(MAIN, async (repo) => {
      const clean = await repo.commit("fx/clean", "main", { "clean.txt": "clean\n" });
      const hidden = await repo.commit("fx/a", "main", { "d\nsecrets passed": `${PRIVATE_ADDRESS}\n` });
      const checked = await repo.commit("fx/a", hidden, { "d\nsecrets passed": "removed\n" });
      await git(["replace", hidden, clean], repo.clone);
      const outcome = await runCheck(repo, "secrets", checked);
      expect(codes(outcome)).toEqual(["EMAIL_FOUND"]);
      expect(outcome.problems[0]?.message).toContain(hidden.slice(0, 7));
    });
  });

  it("REQ-065/S-2/AC-2 a history with a missing parent is a failure, with no text of git", async () => {
    await withKernelRepo(MAIN, async (repo) => {
      const parent = await repo.commit("fx/a", "main", { "one.txt": "one\n" });
      const checked = await repo.commit("fx/a", parent, { "two.txt": "two\n" });
      await rm(join(repo.clone, ".git", "objects", parent.slice(0, 2), parent.slice(2)));
      expect(Object.keys(await readTree(checked, repo.clone, LIMIT_MS))).toEqual(["files"]);
      const outcome = await runCheck(repo, "secrets", checked);
      expect([...new Set(codes(outcome))]).toEqual(["EMAIL_SCAN_FAILED"]);
      // The error of git names the whole sha of the missing commit, in any language.
      expect(JSON.stringify(outcome.problems)).not.toContain(parent);
      expect(JSON.stringify(outcome.problems)).not.toMatch(/fatal|error:/i);
    });
  });

  it("REQ-065/S-2/AC-2 a read of the history that passes the time limit of the check is a failure", async () => {
    await withKernelRepo(MAIN, async (repo) => {
      const checked = await repo.commit("fx/a", "main", { "one.txt": "one\n" });
      const bin = join(repo.root, "slow");
      await mkdir(bin);
      const script = ["#!/bin/sh", 'for item in "$@"; do [ "$item" = "rev-list" ] && exec sleep 60; done', `exec "${realGit()}" "$@"`, ""].join("\n");
      await writeFile(join(bin, "git"), script, { mode: 0o755 });
      vi.stubEnv("PATH", `${bin}${delimiter}${process.env["PATH"] ?? ""}`);
      try {
        const started = Date.now();
        // 3 seconds: enough for each other read of the check.
        const outcome = await runCheck(repo, "secrets", checked, cleanPorts().ports, 0.05);
        expect([...new Set(codes(outcome))]).toEqual(["EMAIL_SCAN_FAILED"]);
        expect(Date.now() - started).toBeLessThan(50_000);
      } finally {
        vi.unstubAllEnvs();
      }
    });
  });
});
