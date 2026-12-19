import { constants } from "node:fs";
import { access, chmod, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
import { step } from "../../support/status-facts.ts";
import { line, LOCAL, MAIN_STEPS, requestOf, statusDocument, T_LANDED, T_STARTED, withStatusRepo } from "../../support/status-repo.ts";
import { fx } from "../../support/story-repo.ts";

const URL = "https://github.com/o/r/pull/1";

/** The local integration branch of REQ-911 with a `started` record and a `pr_opened` record carrying `URL`. */
const localSteps = MAIN_STEPS + line(step(T_LANDED, `${LOCAL}/S-1`, "started")) + line(step(T_STARTED, LOCAL, "pr_opened", { url: URL }));

const ROLLUP = JSON.stringify({
  state: "OPEN",
  statusCheckRollup: [
    { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "SUCCESS" },
    { __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "SUCCESS" },
  ],
});

/** Writes a fake `gh` into a new folder of `parent` that appends its arguments to `marker`, then runs `body`; returns the folder. */
async function fakeGh(parent: string, name: string, marker: string, body: string): Promise<string> {
  const dir = join(parent, name);
  await mkdir(dir);
  await writeFile(join(dir, "gh"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${marker}'\n${body}\n`);
  await chmod(join(dir, "gh"), 0o755);
  return dir;
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

/** The `git` this test finds on its own `PATH`. */
async function gitOnPath(): Promise<string> {
  for (const folder of (process.env["PATH"] ?? "").split(delimiter)) {
    if (folder === "") continue;
    const candidate = join(folder, "git");
    if (await access(candidate, constants.X_OK).then(() => true, () => false)) return candidate;
  }
  throw new Error("git is not on PATH");
}

function pathWith(dir: string): Record<string, string> {
  return { PATH: `${dir}${delimiter}${process.env["PATH"] ?? ""}` };
}

describe("fx status --ci", () => {
  it("REQ-044/S-4/AC-4 without --ci gh never runs; with --ci two SUCCESS checks give success", async () => {
    await withStatusRepo(
      async ({ root, parent }) => {
        const marker = join(parent, "gh-ran");
        const gh = await fakeGh(parent, "gh-success", marker, `printf '%s\\n' '${ROLLUP}'`);

        const plain = await fx(["status", "--json"], root, pathWith(gh));

        expect(plain.code).toBe(0);
        const before = requestOf(statusDocument(plain.stdout), LOCAL);
        expect(before["state"]).toBe("pr_open");
        expect("ci" in before).toBe(false);
        expect(await exists(marker)).toBe(false);

        const checked = await fx(["status", "--json", "--ci"], root, pathWith(gh));

        expect(checked.code).toBe(0);
        const after = requestOf(statusDocument(checked.stdout), LOCAL);
        expect(after["state"]).toBe("pr_open");
        expect(after["ci"]).toEqual({ state: "success", pr: "OPEN" });
        expect(await readFile(marker, "utf8")).toContain(`pr view ${URL}`);
      },
      { localSteps },
    );
  });

  it("REQ-044/S-4/AC-4 a gh that fails gives an unknown with its error, and the command still exits 0", async () => {
    await withStatusRepo(
      async ({ root, parent }) => {
        const gh = await fakeGh(parent, "gh-fails", join(parent, "gh-ran"), "echo boom >&2\nexit 1");

        const result = await fx(["status", "--json", "--ci"], root, pathWith(gh));

        expect(result.code).toBe(0);
        const request = requestOf(statusDocument(result.stdout), LOCAL);
        expect(request["state"]).toBe("pr_open");
        expect(request["ci"]).toEqual({ state: "unknown", error: "boom" });
      },
      { localSteps },
    );
  });

  it("REQ-044/S-4/AC-4 with no gh on PATH the toolchain check passes and ci is unknown, gh not found", async () => {
    await withStatusRepo(
      async ({ root, parent }) => {
        const bin = join(parent, "only-git");
        await mkdir(bin);
        await symlink(await gitOnPath(), join(bin, "git"));

        const result = await fx(["status", "--json", "--ci"], root, { PATH: bin });

        expect(result.code).toBe(0);
        const request = requestOf(statusDocument(result.stdout), LOCAL);
        expect(request["state"]).toBe("pr_open");
        expect(request["ci"]).toEqual({ state: "unknown", error: "gh not found" });
      },
      { localSteps },
    );
  });
});
