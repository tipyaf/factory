/** The reliance of a preflight on a request check, on real repositories (scripts/request-reuse.ts). */
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { findReliance } from "../../request-reuse.ts";

const SCRIPTS = fileURLToPath(new URL("../..", import.meta.url));
const temporary: string[] = [];
afterAll(() => {
  for (const folder of temporary) rmSync(folder, { recursive: true, force: true });
});

function folder(): string {
  const made = mkdtempSync(join(tmpdir(), "preflight-reuse-"));
  temporary.push(made);
  return made;
}

function git(root: string, ...args: string[]): string {
  const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function commit(root: string, message: string): string {
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", message);
  return git(root, "rev-parse", "HEAD");
}

const STEPS = ".factory/state/steps.jsonl";

function record(head: string, change: Record<string, unknown> = {}): string {
  const checks = [{ name: "unit tests", ok: true }, { name: "integration tests", ok: true }];
  return `${JSON.stringify({ target: "REQ-9", step: "request_checked", head, platform: "darwin", result: "pass", checks, ...change })}\n`;
}

/** A repository whose origin/main is its first commit, with the code of a request check on top. */
function repository(files: Readonly<Record<string, string>> = {}): { root: string; base: string; checked: string } {
  const root = folder();
  git(root, "init", "-q", "-b", "main");
  write(root, STEPS, "");
  for (const [path, text] of Object.entries(files)) write(root, path, text);
  const base = commit(root, "base");
  git(root, "update-ref", "refs/remotes/origin/main", base);
  write(root, "code.ts", "export const a = 1;\n");
  return { root, base, checked: commit(root, "code") };
}

/** Appends a line to the records and commits it, as the state commit of a request check does. */
function recorded(root: string, line: string): string {
  appendFileSync(join(root, STEPS), line);
  return commit(root, "state");
}

describe("findReliance", () => {
  it("finds the passing check of the code under the state commits", () => {
    const { root, base, checked } = repository();
    recorded(root, record(checked));
    const head = recorded(root, `${JSON.stringify({ step: "pr_opened", target: "REQ-9" })}\n`);
    expect(findReliance(root, head, base, 1)).toEqual({ ok: true, request: "REQ-9", head: checked });
  });

  const refusal = (root: string, head: string, base: string): string => {
    const answer = findReliance(root, head, base, 1);
    return answer.ok ? "relied" : answer.reason;
  };

  it("refuses code changed after the check", () => {
    const { root, base, checked } = repository();
    recorded(root, record(checked));
    write(root, "code.ts", "export const a = 2;\n");
    expect(refusal(root, commit(root, "change"), base)).toBe("no request check of this code");
  });

  it("refuses a failed check, also after a pass of the same code", () => {
    const { root, base, checked } = repository();
    recorded(root, record(checked));
    const head = recorded(root, record(checked, { result: "fail" }));
    expect(refusal(root, head, base)).toContain("did not pass");
  });

  it("refuses a check made before main was joined", () => {
    const { root, checked } = repository();
    const head = recorded(root, record(checked));
    git(root, "checkout", "-q", "-b", "later", "main~1");
    write(root, "other.ts", "export const b = 1;\n");
    const main = commit(root, "main moved");
    git(root, "checkout", "-q", "main");
    expect(refusal(root, head, main)).toContain("not merged before it");
  });

  it("refuses without a record, and with records that are not readable", () => {
    const { root, base } = repository();
    expect(refusal(root, git(root, "rev-parse", "HEAD"), base)).toBe("no request check of this code");
    expect(refusal(root, recorded(root, "not json\n"), base)).toContain("is not JSON");
  });

  it("refuses a record that names a commit which is not below the head", () => {
    const { root, base, checked } = repository();
    git(root, "checkout", "-q", "-b", "side", base);
    write(root, "code.ts", "export const a = 1;\n");
    const side = commit(root, "same tree, other history");
    git(root, "checkout", "-q", "main");
    expect(side).not.toBe(checked);
    expect(refusal(root, recorded(root, record(side)), base)).toBe("no request check of this code");
  });
});

describe("preflight.sh", () => {
  // The reliance is for macOS only, so this file is in scripts/macos-integration-tests.txt: a proof of the macOS tests runs it.
  const full = ["typecheck", "lint", "unused", "test:linux", "test:macos"];
  const FILES: Readonly<Record<string, string>> = {
    // No security scan: it is not what these tests look at.
    ".factory/check-scope.yaml": 'format: 1\ndocuments: []\nchecks:\n  - { ids: [sast], starts: [src/] }\n  - { ids: [others], starts: [.factory/, "**/*.ts"] }\n',
    ".factory/project.yaml": "components:\n  kernel: { path: packages/kernel, stack_profile: profiles/node-ts.yaml }\n",
    "scripts/check-tests.ts": "",
    "scripts/check-toolchain-pins.ts": "",
    "scripts/check-platform-tests.ts": "",
    "scripts/gate-canaries.ts": "",
    "scripts/macos-integration-tests.txt": "packages/kernel/test/integration/story/mac.test.ts\n",
    // The list and the folders are those of the config: the preflight keeps no copy of them, and its commands do not get what the
    // config sets in the environment.
    "vitest.integration.macos.config.ts":
      'process.env["LEAK"] = " leaked";\nexport default { test: { include: ["packages/kernel/test/integration/story/mac.test.ts", "packages/*/test/integration/host/*.test.ts", "scripts/test/integration/host/*.test.ts"] } };\n',
    "packages/kernel/test/integration/story/mac.test.ts": "",
    "packages/kernel/test/integration/host/sandbox.test.ts": "",
    "packages/kernel/test/integration/host/sub/nested.test.ts": "",
    "scripts/test/integration/host/watch.test.ts": "",
    "scripts/test/unit/pure.test.ts": "",
  };

  /** Runs the preflight of this repository on `root`, with a `pnpm` that only writes down its arguments. */
  function preflight(root: string): { block: string; calls: string[] } {
    const bin = folder();
    const calls = join(bin, "calls");
    writeFileSync(join(bin, "pnpm"), `#!/bin/sh\necho "$*$LEAK" >> "${calls}"\necho " Test Files  1 passed (1)"\necho "      Tests  1 passed (1)"\n`);
    chmodSync(join(bin, "pnpm"), 0o755);
    writeFileSync(calls, "");
    const result = spawnSync(process.execPath, [join(SCRIPTS, "preflight.ts")], { cwd: root, encoding: "utf8", env: { ...process.env, PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}` } });
    return { block: result.stdout, calls: readFileSync(calls, "utf8").split("\n").filter((line) => line !== "") };
  }

  it("runs only the host tests and scripts/test, and names the request check it relies on", () => {
    const { root, checked } = repository(FILES);
    recorded(root, record(checked));
    const { block, calls } = preflight(root);
    expect(block.includes(`relies request-check REQ-9 ${checked}`)).toBe(true);
    const reduced = [
      "typecheck",
      "lint",
      "unused",
      "exec vitest run scripts/test/unit/pure.test.ts",
      "exec vitest run -c vitest.integration.config.ts packages/kernel/test/integration/host/sub/nested.test.ts",
      "exec vitest run -c vitest.integration.config.ts packages/kernel/test/integration/host/sandbox.test.ts scripts/test/integration/host/watch.test.ts",
    ];
    expect(calls).toEqual(reduced);
  });

  it("runs everything when the macOS config gives no files", () => {
    const { root, checked } = repository({ ...FILES, "vitest.integration.macos.config.ts": "export default {};\n" });
    recorded(root, record(checked));
    const { block, calls } = preflight(root);
    expect(block).not.toContain("relies");
    expect(calls).toEqual(full);
  });

  it("repeats the changed component tests 3 times also when it relies on a request check", () => {
    const { root } = repository(FILES);
    const unit = "packages/kernel/test/unit/changed.test.ts";
    const integration = "packages/kernel/test/integration/story/changed.test.ts";
    write(root, unit, "");
    write(root, integration, "");
    const checked = commit(root, "tests");
    recorded(root, record(checked));
    const { block, calls } = preflight(root);
    expect(block.includes(`relies request-check REQ-9 ${checked}`)).toBe(true);
    expect(block).toContain("step flaky pass 2 files, 3 runs each");
    const runs = (call: string): number => calls.filter((line) => line === call).length;
    expect(runs(`exec vitest run ${unit}`)).toBe(3);
    expect(runs(`exec vitest run -c vitest.integration.config.ts ${integration}`)).toBe(3);
  });

  it.each(["unit", "integration"])("runs everything when a package that origin/main declares in no component has a %s test", (kind) => {
    const file = `packages/other/test/${kind}/other.test.ts`;
    const { root, checked } = repository({ ...FILES, [file]: "" });
    recorded(root, record(checked));
    const { block, calls } = preflight(root);
    expect(block).not.toContain("relies");
    expect(calls).toEqual(full);
  });

  it("runs everything when a component of origin/main has no check of a kind of tests", () => {
    const two = `${FILES[".factory/project.yaml"] ?? ""}  core: { path: packages/core, stack_profile: profiles/node-ts.yaml }\n`;
    const { root, checked } = repository({ ...FILES, ".factory/project.yaml": two });
    recorded(root, record(checked));
    const { block, calls } = preflight(root);
    expect(block).not.toContain("relies");
    expect(calls).toEqual(full);
  });

  it("runs everything without a request check of this code", () => {
    const { root } = repository(FILES);
    const { block, calls } = preflight(root);
    expect(block).not.toContain("relies");
    expect(calls).toEqual(full);
  });
});
