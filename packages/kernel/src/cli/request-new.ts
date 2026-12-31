import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { git, gitFailure, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import { findFactoryRoot, readProjectComponents } from "../spec/project.ts";
import type { Problem } from "../spec/read.ts";
import { checkRequestSource } from "../spec/request.ts";
import { askScreenQuestion } from "../state/screen-question.ts";
import { newRequestText, nextRequestId, readNewRequest, REQUEST_NEW_USAGE } from "../story/request-new.ts";
import { nodeFs } from "./node-fs.ts";
import { EXIT, type CommandContext } from "./registry.ts";

const REQUESTS = ".factory/requests";
const NO_FETCH = { GIT_NO_LAZY_FETCH: "1" };

function errorCode(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : undefined;
}

/** The names in the requests folder of the commit of every local and remote-tracking ref. */
async function foldersOfRefs(root: string): Promise<string[]> {
  const refs = await gitOk(["for-each-ref", "--format=%(objectname)", "refs/heads", "refs/remotes"], root);
  const names: string[] = [];
  for (const commit of new Set(refs.split("\n").filter((line) => line !== ""))) {
    const listed = await git(["ls-tree", "-z", "--name-only", commit, "--", `${REQUESTS}/`], root, NO_FETCH);
    if (listed.code !== 0) throw new Error(`git ls-tree ${commit} failed: ${gitFailure(listed)}`);
    names.push(...listed.stdout.split("\0").map((path) => basename(path)));
  }
  return names;
}

function report(context: CommandContext, problems: readonly Problem[], code: number): number {
  const listed = problems.map(({ code: name, message, line }) => ({ code: name, message, line }));
  if (context.json) context.stdout(JSON.stringify({ ok: false, problems: listed }) + "\n");
  else context.stderr(listed.map((item) => `${item.code} ${item.message}\n`).join(""));
  return code;
}

/** `fx request new`: writes the `request.md` of the next unused id; starts no agent, commits nothing and asks about a bug in doubt. */
export async function requestNewRun(context: CommandContext, args: readonly string[]): Promise<number> {
  const root = await findFactoryRoot(process.cwd(), nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
    return EXIT.usage;
  }
  const project = readProjectComponents((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "");
  if (project.problems.length > 0) return report(context, project.problems, EXIT.problems);
  const read = readNewRequest(args, project.ids);
  if (!read.ok) {
    if (!context.json) context.stderr(REQUEST_NEW_USAGE);
    return report(context, read.problems, EXIT.usage);
  }
  // Only an absent plan counts as empty: an unreadable one could hide a used number.
  const plan = await readFile(join(root, ".factory", "plan.yaml"), "utf8").catch((error: unknown) => {
    if (errorCode(error) === "ENOENT") return "";
    throw error;
  });
  const id = nextRequestId([...(await nodeFs.list(join(root, REQUESTS))), ...(await foldersOfRefs(root))], plan);
  const text = newRequestText(id, read.input);
  const faults = checkRequestSource({ folder: id, text, storyFiles: [] }).problems;
  if (faults.length > 0) return report(context, faults, EXIT.usage);

  const path = `${REQUESTS}/${id}/request.md`;
  await mkdir(join(root, REQUESTS), { recursive: true });
  const made = await mkdir(join(root, REQUESTS, id)).then(
    () => true,
    (error: unknown) => {
      if (errorCode(error) === "EEXIST") return false;
      throw error;
    },
  );
  if (!made) return report(context, [problem("REQUEST_EXISTS", `${REQUESTS}/${id} already exists`, 1)], EXIT.problems);
  await writeFile(join(root, path), text, { flag: "wx" });
  if (read.input.type === "bug") {
    // An error must leave nothing written, so that a second try does not make a second request.
    await askScreenQuestion(root, id).catch(async (error: unknown) => {
      await rm(join(root, REQUESTS, id), { recursive: true, force: true });
      throw error;
    });
  }
  context.stdout(context.json ? JSON.stringify({ ok: true, request: id, path }) + "\n" : `${id} ${path}\n`);
  return EXIT.ok;
}
