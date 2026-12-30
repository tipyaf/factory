import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { commitOnto, mergeOnto, setBranch } from "../../support/state-branch.ts";
import { step } from "../../support/status-facts.ts";
import { CLONED, CLONED_BRANCH, line, LOCAL, LOCAL_BRANCH, MAIN_STEPS, requestOf, statusDocument, T_LANDED, T_STARTED, withStatusRepo } from "../../support/status-repo.ts";
import { fx, git, STEPS } from "../../support/story-repo.ts";

/** Request A (two stories) and request B (one story), whose stories have all landed. */
const A = LOCAL;
const B = CLONED;
const ORIGIN_MAIN = "refs/remotes/origin/main";

/** The records of the checkout, which the state commit of each request carries whole. */
const ALL_STEPS = MAIN_STEPS + [`${A}/S-1`, `${A}/S-2`, `${B}/S-1`].map((target) => line(step(T_LANDED, target, "landed"))).join("");

/** A branch of `request` made of a code commit on top of `main`, then a state commit with the records of both requests. */
async function landedBranch(root: string, request: string, branch: string): Promise<string> {
  const main = await git(["rev-parse", "refs/heads/main"], root);
  const code = await commitOnto(root, main, { [`packages/kernel/src/${request}.ts`]: `export const name = "${request}";\n` }, `land: ${request}`);
  const tip = await commitOnto(root, code, { [STEPS]: ALL_STEPS }, `state(${request}): records`);
  await setBranch(root, branch, tip);
  return tip;
}

/** Merges `tip` into `origin/main` by a merge commit; the local `main` does not move. */
async function mergeIntoOrigin(root: string, onto: string, tip: string): Promise<void> {
  await git(["update-ref", ORIGIN_MAIN, await mergeOnto(root, onto, tip, "Merge pull request")], root);
}

/** A clone of `root` without the blobs that no checkout needed: those of the tips of A's branch and of `main` are there. */
async function bloblessClone(root: string, parent: string): Promise<string> {
  await git(["config", "uploadpack.allowFilter", "true"], root);
  await git(["config", "uploadpack.allowAnySHA1InWant", "true"], root);
  const work = join(parent, "work");
  await git(["clone", "-q", "--filter=blob:none", `file://${root}`, work], parent);
  await git(["checkout", "-q", LOCAL_BRANCH], work);
  await git(["checkout", "-q", "main"], work);
  return work;
}

/** The states of A and B as `fx status` gives them, read from `origin/main`. */
async function statesOf(root: string): Promise<{ readonly a: unknown; readonly b: unknown }> {
  const result = await fx(["status", "--json"], root);
  expect(result.code, result.stdout + result.stderr).toBe(0);
  const doc = statusDocument(result.stdout);
  expect(doc.main.sha).toBe(await git(["rev-parse", ORIGIN_MAIN], root));
  return { a: requestOf(doc, A)["state"], b: requestOf(doc, B)["state"] };
}

describe("fx status of a request whose records are on main before its code", () => {
  it("REQ-083/S-4/AC-2 the merge of A does not merge B, whose records it carried; the merge of B does", async () => {
    await withStatusRepo(async ({ root }) => {
      const tipA = await landedBranch(root, A, LOCAL_BRANCH);
      const tipB = await landedBranch(root, B, CLONED_BRANCH);
      await mergeIntoOrigin(root, "refs/heads/main", tipA);
      // A state commit made after the merge holds no code: it does not put A ahead.
      const late = ALL_STEPS + line(step(T_STARTED, A, "request_checked", { result: "pass" }));
      await setBranch(root, LOCAL_BRANCH, await commitOnto(root, tipA, { [STEPS]: late }, `state(${A}): request check pass`));

      const first = await statesOf(root);

      expect(first.a).toBe("merged");
      expect(first.b).not.toBe("merged");

      await mergeIntoOrigin(root, ORIGIN_MAIN, tipB);

      expect(await statesOf(root)).toEqual({ a: "merged", b: "merged" });
    });
  });

  it("REQ-083/S-4/AC-3 B is not merged when its integration branch exists only on origin", async () => {
    await withStatusRepo(async ({ root }) => {
      const tipA = await landedBranch(root, A, LOCAL_BRANCH);
      const tipB = await landedBranch(root, B, CLONED_BRANCH);
      await git(["update-ref", `refs/remotes/origin/${CLONED_BRANCH}`, tipB], root);
      await git(["update-ref", "-d", `refs/heads/${CLONED_BRANCH}`], root);
      await mergeIntoOrigin(root, "refs/heads/main", tipA);

      const states = await statesOf(root);

      expect(states.a).toBe("merged");
      expect(states.b).not.toBe("merged");
    });
  });

  it("REQ-083/S-4/AC-2 a blobless clone, whose older records are absent, never gives a merged request as unmerged", async () => {
    await withStatusRepo(async ({ root, parent }) => {
      const tipA = await landedBranch(root, A, LOCAL_BRANCH);
      await git(["update-ref", "refs/heads/main", await mergeOnto(root, "refs/heads/main", tipA, "Merge pull request")], root);
      // Two state commits after the merge: the records of the first one are in no checkout, so the clone lacks them.
      const one = ALL_STEPS + line(step(T_STARTED, A, "request_checked", { result: "pass" }));
      const two = one + line(step(T_STARTED, `${B}/S-1`, "started"));
      const middle = await commitOnto(root, tipA, { [STEPS]: one }, `state(${A}): request check pass`);
      await setBranch(root, LOCAL_BRANCH, await commitOnto(root, middle, { [STEPS]: two }, `state(${B}): started`));
      const work = await bloblessClone(root, parent);
      expect(await git(["rev-list", "--objects", "--missing=print", "--all"], work)).toContain(`?${await git(["rev-parse", `${middle}:${STEPS}`], root)}`);

      const result = await fx(["status", "--json"], work);

      // Refusing to answer is honest too; a wrong state with exit 0 is not.
      const state = result.code === 0 ? requestOf(statusDocument(result.stdout), A)["state"] : "refused";
      expect(["merged", "refused"], result.stdout + result.stderr).toContain(state);
    });
  });
});
