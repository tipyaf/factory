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
});
