import { describe, expect, it } from "vitest";
import * as sandbox from "../../../src/story/sandbox.ts";

const { installFailure } = sandbox as unknown as {
  readonly installFailure: (output: string, worktree: string, store: string, boxEntry?: string) => string | null;
};

const OUTPUT =
  " ERR_PNPM_NO_OFFLINE_TARBALL  A package is missing from the store but cannot download it in offline mode. The missing package may be downloaded from https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz.";

const TODAY =
  `INSTALL_NEEDS_NETWORK: the install needs left-pad@1.3.0 from the registry, which agents and checks never reach; ` +
  `the orchestrator installs it outside the sandbox: review the diff in "/r/wt" (a change there to an npm or pnpm config file is a question to the user, and no install runs), ` +
  `then run 'env -i HOME="$HOME" PATH="$(dirname "$(command -v pnpm)"):/usr/bin:/bin" pnpm install --frozen-lockfile --ignore-scripts --store-dir="/s/store" --registry=https://registry.npmjs.org/ --config.manage-package-manager-versions=false' there, ` +
  `then run the check again`;

describe("in a box the offline install's line names the registry window", () => {
  it("REQ-051/S-5/AC-1 with a box entry the line names the window entry, and without one it is REQ-045 S-4's, unchanged", () => {
    expect(installFailure(OUTPUT, "/r/wt", "/s/store")).toBe(TODAY);
    const line = installFailure(OUTPUT, "/r/wt", "/s/store", "/k/box-install-main.ts") ?? "";
    expect(line).toContain("left-pad@1.3.0");
    expect(line).toContain(`review the diff in "/r/wt" (a change there to an npm or pnpm config file is a question to the user, and no install runs)`);
    expect(line).toContain("installs it in the box's registry window");
    expect(line).toContain(`node "/k/box-install-main.ts" "/r/wt" "/s/store"`);
    expect(line).not.toContain("installs it outside the sandbox");
    expect(line).not.toContain("env -i");
    expect(line).not.toContain("--registry=");
  });

  it("REQ-051/S-5/AC-1 with a box entry a missing meta names its package and the window, never the open registry", () => {
    const line = installFailure(" ERR_PNPM_NO_OFFLINE_META  Failed to resolve left-pad@^1.3.0 in package mirror /s/metadata", "/r/wt", "/s/store", "/k/box-install-main.ts") ?? "";
    expect(line).toContain("left-pad@^1.3.0");
    expect(line).toContain(`node "/k/box-install-main.ts" "/r/wt" "/s/store"`);
    expect(line).not.toContain("env -i");
    expect(line).not.toContain("--registry=");
  });
});
