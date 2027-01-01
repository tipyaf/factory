import { appendFile, chmod, mkdir, readdir, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COPY_EMAIL } from "../../../src/story/steps.ts";
import { copyFolder, goneFrom, linesAbout, LIVE_NAME, liveRunIn, MARK, nameAuthor, pushOn, rawName, registerCommand, withCheckouts, writeRaw, type CheckoutWorld } from "../../support/clean-checkout.ts";
import { hidingFilter, latin1File, processFilter } from "../../support/hiding-filter.ts";
import { lock } from "../../support/locked-folders.ts";
import { onCall, scriptedGit } from "../../support/origin-repo.ts";
import { deadPid, output } from "../../support/schedule-guard.ts";
import { exists, modeOf, snapshot } from "../../support/schedule-lease.ts";
import { commitOnto } from "../../support/state-branch.ts";
import { fx, git } from "../../support/story-repo.ts";

const REFUSED = "CLEAN_CHECKOUT_REFUSED";
const TODAY_TEXT = '{"type":"result"}\n';

/** Makes an empty commit on the current branch, and returns it. */
async function emptyCommit(folder: string): Promise<string> {
  await git(["commit", "-q", "--allow-empty", "-m", "mine"], folder);
  return git(["rev-parse", "HEAD"], folder);
}

/** Work that keeps a checkout: `make` puts it there and returns the text that the reason must hold. */
const WORK: Readonly<Record<string, (folder: string, world: CheckoutWorld) => Promise<string | RegExp>>> = {
  "a modified file": async (folder) => {
    await appendFile(join(folder, "tsconfig.json"), "\n");
    return "tsconfig.json";
  },
  "an ignored .env": async (folder) => {
    await writeFile(join(folder, ".env"), "KEY=value\n");
    return ".env";
  },
  "an edit marked assume-unchanged": async (folder) => {
    await git(["update-index", "--assume-unchanged", "tsconfig.json"], folder);
    await appendFile(join(folder, "tsconfig.json"), "\n");
    return "tsconfig.json";
  },
  "a branch that was not pushed": async (folder) => {
    await git(["switch", "-q", "-c", "my-work"], folder);
    const commit = await emptyCommit(folder);
    await git(["switch", "-q", "main"], folder);
    return new RegExp(`my-work|${commit.slice(0, 7)}`);
  },
  "a commit that only the reflog names": async (folder) => {
    const commit = await emptyCommit(folder);
    await git(["reset", "-q", "--hard", "HEAD~1"], folder);
    return commit.slice(0, 7);
  },
  // Made without a checkout, so that the reflog of `HEAD` does not name it either.
  "a commit of a deleted branch": async (folder) => {
    const commit = await commitOnto(folder, "main", { "gone.txt": "gone\n" }, "gone");
    await git(["branch", "gone", commit], folder);
    await git(["branch", "-q", "-D", "gone"], folder);
    return commit.slice(0, 7);
  },
  // The checkout itself is clean and pushed: only the repository of the submodule holds the commit.
  "a submodule with a commit that was not pushed": async (folder, { repo }) => {
    await git(["-c", "protocol.file.allow=always", "submodule", "--quiet", "add", repo.origin.bare, "vendor/lib"], folder);
    await pushOn(folder, "with-lib");
    const lib = join(folder, "vendor", "lib");
    await nameAuthor(lib);
    await git(["switch", "-q", "-c", "mine"], lib);
    await emptyCommit(lib);
    await git(["switch", "-q", "main"], lib);
    return "vendor/lib";
  },
  "a linked worktree": async (folder, { parent }) => {
    await git(["worktree", "add", "-q", "--detach", join(parent, "side-tree")], folder);
    return "side-tree";
  },
  "a file under .fx/sync/": async (folder) => {
    await mkdir(join(folder, ".fx", "sync"), { recursive: true, mode: 0o700 });
    await writeFile(join(folder, ".fx", "sync", "steps.jsonl"), "{}\n");
    return ".fx/sync";
  },
  "a file that git could not copy, moved to .fx/discarded/": async (folder) => {
    const moved = join(".fx", "discarded", "REQ-010-S-1", "20260101T000000000Z-0123456789ab");
    await mkdir(join(folder, moved), { recursive: true });
    await writeFile(join(folder, moved, "secret.txt"), "mine\n");
    return `${moved}/secret.txt`;
  },
};

/** Runs the removal and checks that the checkout stays as it was, with the reason. */
async function expectKept(world: CheckoutWorld, folder: string, named: string | RegExp, why: string, env: Readonly<Record<string, string>> = {}): Promise<void> {
  const before = await snapshot(folder);
  const result = await fx(["clean", "checkout", folder, "--raw-to", world.rawTo, "--apply"], world.repo.root, env);
  expect.soft(result.code, `${why}: ${output(result)}`).toBe(1);
  const text = output(result);
  expect.soft(typeof named === "string" ? text.includes(named) : named.test(text), `${why}: ${text}`).toBe(true);
  expect.soft(output(result), why).not.toContain(REFUSED);
  const there = await exists(folder);
  expect.soft(there, `${why}: the checkout is still there`).toBe(true);
  if (there) expect(await snapshot(folder), why).toEqual(before);
}

describe("fx clean checkout", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("REQ-080/S-2/AC-1 says what it would copy and remove, changes nothing and runs no monitor of the checkout", async () => {
    await withCheckouts(async ({ repo, parent, rawTo, clone }) => {
      const folder = await clone("spare");
      const [today, old] = [rawName(0), rawName(31)];
      await writeRaw(folder, today, TODAY_TEXT);
      await copyFolder(join(rawTo, "earlier"), { [old]: "old\n" });
      const [ran, script] = [join(parent, "monitor-ran"), join(parent, "monitor")];
      await writeFile(script, `#!/bin/sh\ntouch '${ran}'\nexit 1\n`, { mode: 0o755 });
      await git(["config", "core.fsmonitor", script], folder);
      await git(["status", "--porcelain"], folder);
      expect(await exists(ran), "a plain git status runs it").toBe(true);
      await rm(ran);
      // A new date makes a git that takes its optional locks write the index.
      await utimes(join(folder, "tsconfig.json"), new Date("2026-01-02T00:00:00Z"), new Date("2026-01-02T00:00:00Z"));
      const before = [await snapshot(folder), await snapshot(rawTo)];

      const result = await fx(["clean", "checkout", folder, "--raw-to", rawTo], repo.root);
      expect(result.code, output(result)).toBe(0);
      expect(linesAbout(result, today, /cop(y|ied)/i), output(result)).not.toEqual([]);
      expect(linesAbout(result, folder, /remove/i), output(result)).not.toEqual([]);
      expect(result.stdout, "the old copy that would go").toContain(old);
      const unchecked = result.stdout.split("\n").find((line) => line.includes("not checked")) ?? "";
      for (const named of [folder, "hooks", "info/exclude", "configuration", "borrow"]) expect(unchecked, result.stdout).toContain(named);
      expect([await snapshot(folder), await snapshot(rawTo)]).toEqual(before);
      expect(await exists(ran)).toBe(false);
    });
  });

  it("REQ-080/S-2/AC-3 keeps a checkout with an edit that a filter hides, whatever git stored of it, and runs no filter", async () => {
    // A machine may set the `process` of git-lfs for every repository: these git and `fx` read the test repositories only.
    vi.stubEnv("GIT_CONFIG_SYSTEM", "/dev/null");
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    await withCheckouts(async (world) => {
      const { repo, parent, rawTo, clone } = world;
      for (const [index, [driver, unset]] of ([["hide", false], ["lfs", false], ["hide", true]] as const).entries()) {
        const folder = await clone(`spare-${String(index)}`);
        const hide = await hidingFilter(folder, "package.json", driver);
        const hidden = await hide.edit(folder, "package.json");
        await hide.plainStatus(folder);
        if (unset) await hide.unset();
        await writeFile(join(folder, "notes.txt"), "mine\n");
        await writeFile(join(folder, ".env"), "KEY=value\n");

        const listed = await fx(["clean", "checkout", folder], repo.root);
        expect(listed.code, output(listed)).toBe(0);
        for (const named of ["package.json", "notes.txt", ".env"]) expect(linesAbout(listed, named, /^keep /), output(listed)).not.toEqual([]);
        expect(listed.stdout).toContain("every filter off");
        await expectKept(world, folder, "package.json", `${driver}, unset ${String(unset)}`);
        expect(await hide.ran(), driver).toBe(false);
        expect(await readFile(join(folder, "package.json"), "utf8")).toBe(hidden);
      }

      // A filter that changes no file keeps nothing, and does not run.
      const other = await clone("other");
      const config = join(parent, "gitconfig");
      const seen = await processFilter(config, other, "*.json");
      await utimes(join(other, "tsconfig.json"), new Date("2026-01-01T00:00:00Z"), new Date("2026-01-01T00:00:00Z"));
      const free = await fx(["clean", "checkout", other, "--raw-to", rawTo, "--apply"], repo.root, { GIT_CONFIG_GLOBAL: config });
      expect(free.code, output(free)).toBe(0);
      expect([await exists(other), await seen.ran()]).toEqual([false, false]);
    });
  });

  it("REQ-080/S-2/AC-3 keeps a checkout with a hidden edit of a file whose name is not UTF-8, and runs no filter", async (context) => {
    await withCheckouts(async (world) => {
      const folder = await world.clone("spare");
      const name = await latin1File(folder, "a b\n");
      // APFS refuses the name; the Linux job of CI runs this.
      if (name === undefined) return context.skip();
      await pushOn(folder, "latin1-name");
      const hide = await hidingFilter(folder, name);
      const hidden = await hide.edit(folder, name);
      // Not `expectKept`: its snapshot reads names as text.
      const result = await fx(["clean", "checkout", folder, "--apply"], world.repo.root);
      expect(result.code, output(result)).toBe(1);
      expect(output(result)).toContain("modified");
      expect(await hide.ran()).toBe(false);
      expect(await readFile(Buffer.concat([Buffer.from(`${folder}/`), name]), "utf8")).toBe(hidden);
    });
  });

  it("REQ-080/S-2/AC-1 a missing folder or another argument is wrong usage", async () => {
    await withCheckouts(async ({ repo, clone }) => {
      const folder = await clone("spare");
      for (const args of [[], ["--apply"], [folder, "zzz"], [folder, "--force"], [folder, "--raw-to"]]) {
        const result = await fx(["clean", "checkout", ...args], repo.root);
        expect(result.code, output(result)).toBe(2);
        expect(output(result), args.join(" ")).toContain("clean checkout <folder> [--raw-to <folder>] [--apply]");
      }
      expect(await exists(join(folder, "package.json"))).toBe(true);
    });
  });
});

describe("fx clean checkout --apply", () => {
  it("REQ-080/S-2/AC-2 copies the output of today, compares it, removes the checkout and the old copies of the marked folder", async () => {
    await withCheckouts(async ({ repo, rawTo, clone }) => {
      const folder = await clone("spare");
      const [today, old] = [rawName(0), rawName(31)];
      await writeRaw(folder, today, TODAY_TEXT);
      await writeRaw(folder, old, "old\n");
      await copyFolder(join(rawTo, "earlier"), { [old]: "old\n", [today]: "recent\n" });
      await copyFolder(join(rawTo, "unmarked"), { [old]: "not ours\n" }, false);
      await mkdir(`${folder}.worktrees`);
      // A relative folder is read from the folder the person is in, where `../spare` is another path than the checkout.
      const packages = join(repo.root, "packages");
      const absent = await fx(["clean", "checkout", "../spare", "--raw-to", rawTo, "--apply"], packages);
      expect.soft(absent.code, output(absent)).toBe(1);
      expect(await exists(join(folder, "package.json")), output(absent)).toBe(true);
      const listed = await fx(["clean", "checkout", "../../spare", "--raw-to", rawTo], packages);
      expect(listed.code, output(listed)).toBe(0);
      expect(linesAbout(listed, folder, /remove/i), output(listed)).not.toEqual([]);

      const result = await fx(["clean", "checkout", folder, "--raw-to", rawTo, "--apply"], repo.root);
      expect(result.code, output(result)).toBe(0);
      const copies = join(rawTo, "spare");
      expect((await readdir(copies)).sort()).toEqual([MARK, today].sort());
      expect(await readFile(join(copies, today), "utf8")).toBe(TODAY_TEXT);
      expect([await modeOf(copies), await modeOf(join(copies, today))]).toEqual([0o700, 0o600]);
      expect((await readdir(join(rawTo, "earlier"))).sort()).toEqual([MARK, today].sort());
      expect(await readFile(join(rawTo, "unmarked", old), "utf8")).toBe("not ours\n");
      expect([await exists(folder), await exists(`${folder}.worktrees`)]).toEqual([false, false]);
      expect(await exists(join(repo.root, "package.json"))).toBe(true);
    });
  });

  it("REQ-080/S-2/AC-2 follows no link to an old copy, and leaves what is not the output of a run and a worktrees folder in use", async () => {
    await withCheckouts(async ({ repo, parent, rawTo, clone }) => {
      const folder = await clone("spare");
      const old = rawName(31);
      const outside = join(parent, "outside");
      await copyFolder(outside, { [old]: "outside\n" });
      await symlink(outside, join(rawTo, "linked"));
      await copyFolder(join(rawTo, "earlier"), { "notes.txt": "mine\n", [rawName(32)]: "old\n" });
      await symlink(join(outside, old), join(rawTo, "earlier", old));
      await mkdir(`${folder}.worktrees`);
      await writeFile(join(`${folder}.worktrees`, "notes.txt"), "mine\n");

      const result = await fx(["clean", "checkout", folder, "--raw-to", rawTo, "--apply"], repo.root);
      expect(result.code, output(result)).toBe(0);
      expect(await exists(folder)).toBe(false);
      expect(await readFile(join(outside, old), "utf8")).toBe("outside\n");
      expect((await readdir(join(rawTo, "earlier"))).sort()).toEqual([MARK, "notes.txt", old].sort());
      expect(await exists(join(rawTo, "linked"))).toBe(true);
      expect(await readFile(join(`${folder}.worktrees`, "notes.txt"), "utf8")).toBe("mine\n");

      // An old copy that cannot be removed: the end still says whether the checkout is gone.
      const next = await clone("next");
      await copyFolder(join(rawTo, "locked"), { [old]: "old\n" });
      lock(0o500, join(rawTo, "locked"));
      const ended = await fx(["--json", "clean", "checkout", next, "--raw-to", rawTo, "--apply"], repo.root);
      const gone = !(await exists(next));
      expect.soft(ended.code, output(ended)).toBe(gone ? 0 : 1);
      expect((JSON.parse(ended.stdout) as { readonly removed: boolean }).removed, output(ended)).toBe(gone);
    });
  });

  it("REQ-080/S-2/AC-2 a file written once the output is copied keeps the checkout", async () => {
    await withCheckouts(async ({ repo, parent, rawTo, clone }) => {
      const folder = await clone("spare");
      const today = rawName(0);
      await writeRaw(folder, today, TODAY_TEXT);
      // The first git call after the copy, which is the second judgement, finds a new file.
      const env = await scriptedGit(join(parent, "bin"), { before: `[ -e '${join(rawTo, "spare", today)}' ] && echo mine > '${join(folder, "late.txt")}'` });

      const result = await fx(["clean", "checkout", folder, "--raw-to", rawTo, "--apply"], repo.root, env);
      expect(result.code, output(result)).toBe(1);
      expect(output(result)).toContain("late.txt");
      expect(await readFile(join(folder, "late.txt"), "utf8")).toBe("mine\n");
      expect(await exists(join(folder, ".factory", "state", "raw", today))).toBe(true);

      // At the same moment, a marked folder whose old copy was already listed becomes a link to a folder outside.
      const next = await clone("next");
      await writeRaw(next, today, TODAY_TEXT);
      const old = rawName(31);
      const [marked, outside] = [join(rawTo, "earlier"), join(parent, "outside")];
      await copyFolder(marked, { [old]: "old\n" });
      await copyFolder(outside, { [old]: "outside\n" });
      const swap = `[ -e '${join(rawTo, "next", today)}' ] && [ ! -L '${marked}' ] && mv '${marked}' '${join(parent, "moved")}' && ln -s '${outside}' '${marked}'`;
      const swapped = await fx(["clean", "checkout", next, "--raw-to", rawTo, "--apply"], repo.root, await scriptedGit(join(parent, "swap-bin"), { before: swap }));
      expect(await exists(join(parent, "moved", old)), `the folder was replaced: ${output(swapped)}`).toBe(true);
      expect((await readdir(outside)).sort(), output(swapped)).toEqual([MARK, old].sort());
    });
  });

  it("REQ-080/S-2/AC-3 each kind of work keeps its checkout and is named", async () => {
    await withCheckouts(async (world) => {
      for (const [index, [why, make]] of Object.entries(WORK).entries()) {
        const folder = await world.clone(`spare-${String(index)}`);
        await expectKept(world, folder, await make(folder, world), why);
      }
      // Every tip of the remote is fetched: only the copy can keep the checkout.
      await git(["fetch", "-q", "origin"], world.repo.root);
      const copies = await world.clone("spare-copies");
      const ref = "refs/fx/discarded/REQ-010-S-1/20260101T000000000Z";
      const made = await commitOnto(copies, "main", { "mine.txt": "mine\n" }, "discarded");
      await git(["update-ref", ref, made], copies);
      await expectKept(world, copies, new RegExp(`git update-ref -d <ref>.*${ref}`), "a copy of discarded files");
      await git(["update-ref", "-d", ref], copies);
      await expectKept(world, copies, new RegExp(made.slice(0, 7)), "a commit that no ref names and that is no copy");
      await git(["prune", "--expire=now"], copies);
      // What the reason says to do is enough, also for a copy that git has packed.
      const copy = await git(["-c", "user.name=fx", "-c", `user.email=${COPY_EMAIL}`, "commit-tree", "main^{tree}", "-p", "main", "-m", "discarded"], copies);
      await git(["update-ref", ref, copy], copies);
      await git(["gc", "-q"], copies);
      await git(["update-ref", "-d", ref], copies);
      const removed = await fx(["clean", "checkout", copies, "--raw-to", world.rawTo, "--apply"], world.repo.root);
      expect(removed.code, output(removed)).toBe(0);
      expect(await exists(copies)).toBe(false);
      // The grafts of the current checkout make the commit look like a parent of the main branch of the remote.
      const { repo } = world;
      const folder = await world.clone("spare-grafts");
      const commit = await emptyCommit(folder);
      // Every tip of the remote is fetched: only the commit can keep the checkout.
      await git(["fetch", "-q", "origin"], repo.root);
      await git(["fetch", "-q", folder, "main"], repo.root);
      await mkdir(join(repo.root, ".git", "info"), { recursive: true });
      await writeFile(join(repo.root, ".git", "info", "grafts"), `${await git(["rev-parse", "main"], repo.root)} ${commit}\n`);
      await expectKept(world, folder, new RegExp(`graft|${commit.slice(0, 7)}`, "i"), "a commit that a graft hides");
    });
  });

  it("REQ-080/S-2/AC-3 the checkout that is the origin of the current one proves nothing by its own answer", async () => {
    await withCheckouts(async (world) => {
      const { repo } = world;
      const folder = await world.clone("spare");
      await emptyCommit(folder);
      for (const url of [folder, join(folder, ".git"), `file://${folder}`]) {
        await git(["remote", "set-url", "origin", url], repo.root);
        await expectKept(world, folder, "origin", url);
      }
      // Two other ways to write the address, each on a checkout whose commit the current one has fetched.
      const accented = await world.clone("café");
      const home = await world.clone("home-spare");
      const addresses = [
        [accented, pathToFileURL(accented).href],
        [home, "~/home-spare"],
      ] as const;
      for (const [checkout, url] of addresses) {
        await emptyCommit(checkout);
        await git(["remote", "set-url", "origin", checkout], repo.root);
        await git(["fetch", "-q", "origin"], repo.root);
        await git(["remote", "set-url", "origin", url], repo.root);
        await expectKept(world, checkout, "origin", url, { HOME: world.parent });
      }
      // A git that fails without a word still gives a reason.
      await git(["remote", "set-url", "origin", repo.origin.bare], repo.root);
      const wordless = await scriptedGit(join(world.parent, "wordless"), { before: onCall('*" ls-remote "*', "exit 3") });
      await expectKept(world, home, "origin gives no answer: git ended with code 3", "a wordless ls-remote", wordless);
    });
  });

  it("REQ-080/S-2/AC-3 a checkout from which the current one, or its origin, borrows objects stays", async () => {
    await withCheckouts(async (world) => {
      const { repo } = world;
      const folder = await world.clone("spare");
      for (const objects of [join(repo.root, ".git", "objects"), join(repo.origin.bare, "objects")]) {
        const alternates = join(objects, "info", "alternates");
        await mkdir(join(objects, "info"), { recursive: true });
        await writeFile(alternates, `${join(folder, ".git", "objects")}\n`);
        await expectKept(world, folder, /alternates|borrow|objects/i, objects);
        await rm(alternates);
      }
      // A git that refuses to look into a bare repository: the check of the origin still counts.
      await writeFile(join(repo.origin.bare, "objects", "info", "alternates"), `${join(folder, ".git", "objects")}\n`);
      const explicit = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "safe.bareRepository", GIT_CONFIG_VALUE_0: "explicit" };
      await expectKept(world, folder, /alternates|borrow|objects|origin/i, "safe.bareRepository=explicit", explicit);
    });
  });

  it("REQ-080/S-2/AC-4 a raw output with no destination, then with other bytes there, keeps the checkout", async () => {
    await withCheckouts(async ({ repo, rawTo, clone }) => {
      const folder = await clone("spare");
      const today = rawName(0);
      await writeRaw(folder, today, TODAY_TEXT);
      await copyFolder(join(rawTo, "spare"), { [today]: "other bytes\n" });
      const before = [await snapshot(folder), await snapshot(rawTo)];
      for (const destination of [[], ["--raw-to", rawTo]]) {
        const result = await fx(["clean", "checkout", folder, ...destination, "--apply"], repo.root);
        expect(result.code, output(result)).toBe(1);
        expect(output(result)).toContain(today);
        expect(output(result)).not.toContain(REFUSED);
        expect([await snapshot(folder), await snapshot(rawTo)]).toEqual(before);
      }
    });
  });

  it("REQ-080/S-2/AC-4 a copy that fails removes nothing of the checkout", async () => {
    await withCheckouts(async ({ repo, rawTo, clone }) => {
      const folder = await clone("spare");
      const today = rawName(0);
      await writeRaw(folder, today, TODAY_TEXT);
      const before = await snapshot(folder);
      lock(0o500, rawTo);
      const result = await fx(["clean", "checkout", folder, "--raw-to", rawTo, "--apply"], repo.root);
      expect(result.code, output(result)).toBe(1);
      expect(await snapshot(folder)).toEqual(before);
    });
  });

  it("REQ-080/S-2/AC-5 refuses what is not another checkout of this project, an agent run and a live run", async () => {
    await withCheckouts(async ({ repo, parent, rawTo, clone }) => {
      const folder = await clone("spare");
      const other = await clone("other");
      const project = join(other, ".factory", "project.yaml");
      await writeFile(project, (await readFile(project, "utf8")).replace("id: demo", "id: another"));
      await pushOn(other, "another-id");
      const worktree = join(parent, "side");
      await git(["worktree", "add", "-q", "--detach", worktree], repo.root);
      const inside = join(folder, "copies");
      await mkdir(inside);
      const link = join(parent, "link");
      await symlink(folder, link);
      const unmarked = join(parent, "unmarked");
      await mkdir(unmarked);
      await copyFolder(join(unmarked, "spare"), {}, false);
      const live = await clone("live");
      await liveRunIn(live, process.pid);
      // The file of a command that has ended stays: reading the commands removes nothing.
      await registerCommand(live, await deadPid());

      const cases: readonly (readonly [string, string, string, string, Readonly<Record<string, string>>?])[] = [
        ["the current checkout", repo.root, rawTo, REFUSED],
        ["a linked worktree", worktree, rawTo, REFUSED],
        ["another project", other, rawTo, REFUSED],
        ["a destination inside", folder, inside, REFUSED],
        ["a link", link, rawTo, REFUSED],
        ["a destination with no mark", folder, unmarked, REFUSED],
        ["an agent run", folder, rawTo, "ACTOR_AGENT_RUN", { FX_AGENT_RUN: "1" }],
        ["a live run", live, rawTo, LIVE_NAME],
      ];
      for (const [why, target, destination, named, env] of cases) {
        const real = target === link ? folder : target;
        const before = await snapshot(real);
        const result = await fx(["clean", "checkout", target, "--raw-to", destination, "--apply"], repo.root, env);
        expect.soft(result.code, `${why}: ${output(result)}`).toBe(1);
        const text = output(result);
        // The reason names the run by its name, its target or its process.
        const names = named === LIVE_NAME ? [LIVE_NAME, "REQ-010/S-1", String(process.pid)] : [named];
        expect.soft(names.some((name) => text.includes(name)), `${why}: ${text}`).toBe(true);
        if (named !== REFUSED) expect.soft(text, why).not.toContain(REFUSED);
        expect(await goneFrom(real, before), why).toEqual([]);
      }
      expect(await exists(link)).toBe(true);
    });
  });

  it("REQ-080/S-2/AC-5 refuses a folder or a destination that leads elsewhere, without --apply too", async () => {
    await withCheckouts(async ({ repo, parent, rawTo, clone }) => {
      const folder = await clone("spare");
      const elsewhere = join(parent, "elsewhere");
      await copyFolder(elsewhere, {});
      const linkedTo = join(parent, "linked-to");
      await symlink(rawTo, linkedTo);
      const linkedName = join(parent, "linked-name");
      await mkdir(linkedName);
      await symlink(elsewhere, join(linkedName, "spare"));
      const open = join(parent, "open");
      await mkdir(open);
      await copyFolder(join(open, "spare"), {});
      await chmod(join(open, "spare"), 0o755);

      const cases: readonly (readonly [string, string, string])[] = [
        ["it holds the current checkout", parent, rawTo],
        ["it lies inside the current checkout", join(repo.root, "packages"), rawTo],
        ["it is not a repository", elsewhere, rawTo],
        ["the destination is a link", folder, linkedTo],
        ["the folder of the copies is a link", folder, linkedName],
        ["the folder of the copies is open to others", folder, open],
      ];
      const before = await snapshot(parent);
      for (const [why, target, destination] of cases) {
        for (const apply of [[], ["--apply"]]) {
          const result = await fx(["clean", "checkout", target, "--raw-to", destination, ...apply], repo.root);
          expect.soft(result.code, `${why}: ${output(result)}`).toBe(1);
          expect.soft(output(result), why).toContain(REFUSED);
          expect(await goneFrom(parent, before), why).toEqual([]);
        }
      }
    });
  });
});
