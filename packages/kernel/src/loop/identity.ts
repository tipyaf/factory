import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { nextIdentityProblems, signature, type Who } from "../check/emails.ts";
import { git } from "../git/git.ts";
import type { Problem } from "../spec/read.ts";
import { readCommitAddresses } from "../story/config.ts";

/** The main checkout of the repository `root` belongs to: `root` itself unless it is a linked worktree. */
export async function mainCheckout(root: string): Promise<string> {
  try {
    const common = (await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], root)).stdout.trim();
    return common === "" ? root : dirname(common);
  } catch {
    return root;
  }
}

async function emailOf(who: Who, cwd: string): Promise<string | undefined> {
  const found = await git(["var", `GIT_${who.toUpperCase()}_IDENT`], cwd);
  return found.code === 0 ? signature(found.stdout).email : undefined;
}

/** Why a command that can commit must not start: the setting of the project, then the identities of git. */
export async function identityRefusal(root: string): Promise<readonly Problem[]> {
  const main = await mainCheckout(root);
  const text = await readFile(join(main, ".factory", "project.yaml"), "utf8").catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  });
  const setting = readCommitAddresses(text);
  if (!setting.noReply) return setting.problems;
  return nextIdentityProblems({ author: await emailOf("author", main), committer: await emailOf("committer", main) });
}
