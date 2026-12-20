import { describe, expect, it } from "vitest";
import * as sandbox from "../../../src/story/sandbox.ts";

const { installFailure } = sandbox as unknown as {
  readonly installFailure: (output: string, worktree: string, store: string) => string | null;
};

const TARBALL = " ERR_PNPM_NO_OFFLINE_TARBALL  A package is missing from the store but cannot download it in offline mode. The missing package may be downloaded from ";

function line(pkg: string): string {
  return (
    `INSTALL_NEEDS_NETWORK: the install needs ${pkg} from the registry, which agents and checks never reach; ` +
    `the orchestrator installs it outside the sandbox: review the diff in "/r/wt" (a change there to an npm or pnpm config file is a question to the user, and no install runs), ` +
    `then run 'env -i HOME="$HOME" PATH="$(dirname "$(command -v pnpm)"):/usr/bin:/bin" pnpm install --frozen-lockfile --ignore-scripts --store-dir="/s/store" --registry=https://registry.npmjs.org/ --config.manage-package-manager-versions=false' there, ` +
    `then run the check again`
  );
}

describe("an offline install that lacks a package names the approved path", () => {
  it("REQ-045/S-4/AC-2 names the package of a registry tarball, plain or scoped", () => {
    expect(installFailure(`${TARBALL}https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz.`, "/r/wt", "/s/store")).toBe(line("left-pad@1.3.0"));
    expect(installFailure(`${TARBALL}https://registry.npmjs.org/@types/node/-/node-22.1.0.tgz.`, "/r/wt", "/s/store")).toBe(line("@types/node@22.1.0"));
    expect(installFailure(`${TARBALL}https://artifactory.example/api/npm/npm-remote/left-pad/-/left-pad-1.3.0.tgz.`, "/r/wt", "/s/store")).toBe(line("left-pad@1.3.0"));
    expect(installFailure(`${TARBALL}https://artifactory.example/api/npm/npm-remote/@types/node/-/node-22.1.0.tgz.`, "/r/wt", "/s/store")).toBe(line("@types/node@22.1.0"));
  });

  it("REQ-045/S-4/AC-2 names the package of a missing meta, and an unknown package for a tarball of another shape", () => {
    expect(installFailure(" ERR_PNPM_NO_OFFLINE_META  Failed to resolve left-pad@^1.3.0 in package mirror /s/metadata", "/r/wt", "/s/store")).toBe(line("left-pad@^1.3.0"));
    expect(installFailure(`${TARBALL}https://codeload.github.com/a/b/tar.gz/0123abc.`, "/r/wt", "/s/store")).toBe(line("an unknown package"));
  });

  it("REQ-045/S-4/AC-2 gives null for a test failure output", () => {
    const output = " FAIL  test/unit/a.test.ts > adds\nAssertionError: expected 2 to be 3\n Test Files  1 failed (1)";
    expect(installFailure(output, "/r/wt", "/s/store")).toBeNull();
  });
});
