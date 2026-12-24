import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { mainCheckoutFolder, nextIdentityProblems, signature, type Who } from "../check/emails.ts";
import { git } from "../git/git.ts";
import type { Problem } from "../spec/read.ts";
import { readCommitAddresses } from "../story/config.ts";

/** The checkout where `git var` reads the identities: the main one when `root` is in a linked worktree. */
export async function mainCheckout(root: string): Promise<string> {
  try {
    const found = await git(["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], root);
    const [gitDir = "", commonDir = ""] = found.stdout.trim().split("\n");
    return mainCheckoutFolder(root, gitDir, commonDir);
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
  const text = await readFile(join(root, ".factory", "project.yaml"), "utf8").catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  });
  const setting = readCommitAddresses(text);
  if (!setting.noReply) return setting.problems;
  const main = await mainCheckout(root);
  return nextIdentityProblems({ author: await emailOf("author", main), committer: await emailOf("committer", main) });
}
