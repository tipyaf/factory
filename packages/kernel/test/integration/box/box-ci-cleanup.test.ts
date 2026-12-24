import { execFileSync } from "node:child_process";
import { chmod, lstat, mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTree, runBoxCi } from "../../../src/loop/box-ci.ts";
import { git } from "../../support/story-repo.ts";
import { run } from "../../support/temp-workspace.ts";

const AT = "2026-12-20T10:00:00.000Z";
const BOOT = "0f8fad5b-d9cb-469f-a165-70867728950e";
const TOKEN = `github_pat_${"T".repeat(82)}`;
const REPO = { owner: "tipyaf", repo: "factory" };
const CHECKS = ["version: 1", "branches: [fx/]", "checks:", "  - id: a", "    command: node a.js", "    timeout_min: 5", ""].join("\n");

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await run("chmod", ["-R", "u+rwx", root], tmpdir());
    await rm(root, { recursive: true, force: true });
  }
});

async function tempRoot(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "fx-box-clean-")));
  roots.push(root);
  return root;
}

const exists = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    () => false,
  );

/** A bare origin whose `main` holds `CHECKS`, a runner clone of it and `fx/` commits made on top of main; returns the run's folders. */
async function makeWorld(): Promise<{ root: string; clone: string; workParent: string; results: string; commit: (name: string) => Promise<string> }> {
  const root = await tempRoot();
  const origin = join(root, "O.git");
  const seed = join(root, "seed");
  const clone = join(root, "C");
  await git(["init", "-q", "--bare", "-b", "main", origin], root);
  await git(["init", "-q", "-b", "main", seed], root);
  for (const [key, value] of [
    ["user.name", "Ada"],
    ["user.email", "ada@example.com"],
    ["commit.gpgsign", "false"],
  ] as const) {
    await git(["config", key, value], seed);
  }
  await git(["remote", "add", "origin", origin], seed);
  await mkdir(join(seed, "box"));
  await writeFile(join(seed, "box", "checks.yaml"), CHECKS);
  await writeFile(join(seed, "package.json"), `${JSON.stringify({ name: "t", private: true, scripts: { lint: "eslint ." } }, null, 2)}\n`);
  await git(["add", "-A"], seed);
  await git(["commit", "-q", "-m", "main"], seed);
  await git(["push", "-q", "origin", "HEAD:refs/heads/main"], seed);
  await git(["clone", "-q", origin, clone], root);
  const results = join(root, "results");
  await mkdir(results);
  await chmod(results, 0o750);
  const commit = async (name: string): Promise<string> => {
    await git(["checkout", "-q", "-f", "-B", `fx/${name}`, "main"], seed);
    await writeFile(join(seed, `${name}.txt`), `${name}\n`);
    await git(["add", "-A"], seed);
    await git(["commit", "-q", "-m", name], seed);
    await git(["push", "-q", "-f", "origin", `HEAD:refs/heads/fx/${name}`], seed);
    return git(["rev-parse", "HEAD"], seed);
  };
  return { root, clone, workParent: join(root, "work"), results, commit };
}

/** Nests 40 folders of 200 characters from `cwd` with relative calls, so the path passes PATH_MAX; the deepest folder is mode 000. */
function nestPastPathMax(cwd: string): void {
  const script = `const fs = require("node:fs"); const name = "a".repeat(200); for (let i = 0; i < 40; i += 1) { fs.mkdirSync(name); process.chdir(name); } fs.mkdirSync("closed"); fs.writeFileSync("closed/f", "f"); fs.chmodSync("closed", 0);`;
  execFileSync(process.execPath, ["-e", script], { cwd });
}

function ports(onCheck: (work: string) => void) {
  return {
    readToken: () => Promise.resolve({ token: TOKEN }),
    post: () => Promise.resolve({ ok: true as const }),
    install: () => Promise.resolve({ code: 0, timedOut: false, tunnels: 0, refused: 0 }),
    runCheck: (_check: unknown, work: string) => {
      onCheck(work);
      return Promise.resolve({ code: 0, timedOut: false, output: "" });
    },
    now: () => AT,
    bootId: () => BOOT,
    pidAlive: () => false,
  };
}

describe("REQ-048/S-5 removeTree and the work folders a check leaves", () => {
  async function removesNestedWorkFolder(): Promise<void> {
    const world = await makeWorld();
    const first = await world.commit("one");
    const second = await world.commit("two");
    await git(["fetch", "-q", "origin"], world.clone);
    const input = { repo: REPO, clone: world.clone, workParent: world.workParent, results: world.results };

    const a = await runBoxCi({ ...input, sha: first }, ports((work) => {
      nestPastPathMax(work);
    }));
    expect({ exit: a.exit, problems: a.problems.map((item) => item.code) }).toEqual({ exit: 0, problems: [] });
    expect(await exists(join(world.workParent, first))).toBe(false);

    const b = await runBoxCi({ ...input, sha: second }, ports(() => undefined));
    expect({ exit: b.exit, problems: b.problems.map((item) => item.message) }).toEqual({ exit: 0, problems: [] });
  }

  async function neverFollowsALink(): Promise<void> {
    const root = await tempRoot();
    const outside = join(root, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "keep"), "keep\n");
    await chmod(outside, 0o500);

    const tree = join(root, "tree");
    await mkdir(join(tree, "deep"), { recursive: true });
    await symlink(outside, join(tree, "link"));
    await symlink(outside, join(tree, "deep", "link"));
    await removeTree(tree);
    expect(await exists(tree)).toBe(false);

    const top = join(root, "top");
    await symlink(outside, top);
    await removeTree(top);
    expect(await exists(top)).toBe(false);

    expect((await stat(outside)).mode & 0o777).toBe(0o500);
    expect(await exists(join(outside, "keep"))).toBe(true);
  }

  async function refusesARelativePath(): Promise<void> {
    await expect(removeTree("work/x")).rejects.toThrow("absolute");
  }

  async function leftoverOfAnotherShaIsReportedAndOwnLeftoverStops(): Promise<void> {
    const world = await makeWorld();
    const sha = await world.commit("one");
    await git(["fetch", "-q", "origin"], world.clone);
    const input = { repo: REPO, clone: world.clone, workParent: world.workParent, sha, results: world.results };
    const other = join(world.workParent, "b".repeat(40));
    await mkdir(other, { recursive: true, mode: 0o700 });
    await chmod(world.workParent, 0o700);
    const failing = (target: string) => ({
      ...ports(() => undefined),
      remove: (path: string) => (path === target ? Promise.reject(new Error("/bin/rm exit 1: rm: cannot remove 'x': Permission denied")) : removeTree(path)),
    });

    // Another sha's folder that cannot be removed is a problem with its reason, and the run goes on to its check and a pass.
    const kept = await runBoxCi(input, failing(other));
    expect(kept.exit).toBe(0);
    expect(kept.problems.map((item) => item.code)).toEqual(["BOX_CI_CLEANUP"]);
    expect(kept.problems[0]?.message).toContain(`${other} could not be removed: /bin/rm exit 1: rm: cannot remove 'x': Permission denied`);

    // This sha's own leftover that cannot be removed ends the run before any check.
    const own = join(world.workParent, sha);
    await mkdir(own, { recursive: true, mode: 0o700 });
    let checked = false;
    const stopped = await runBoxCi(input, { ...failing(own), runCheck: () => { checked = true; return Promise.resolve({ code: 0, timedOut: false, output: "" }); } });
    expect(stopped.exit).toBe(2);
    expect(checked).toBe(false);
  }

  it("REQ-048/S-5/AC-11 removes a work folder nested past PATH_MAX with a mode-000 folder so a later run still runs, follows no link, refuses a relative path, and keeps another sha's leftover as a problem with its reason while its own stops the run", async () => {
    await removesNestedWorkFolder();
    await neverFollowsALink();
    await refusesARelativePath();
    await leftoverOfAnotherShaIsReportedAndOwnLeftoverStops();
  });
});
