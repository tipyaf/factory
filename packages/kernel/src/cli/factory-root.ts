import { findFactoryRoot } from "../spec/project.ts";
import { nodeFs } from "./node-fs.ts";
import type { CommandContext } from "./registry.ts";

/** The root of the current project; undefined, and said, outside one. */
export async function factoryRoot(context: CommandContext): Promise<string | undefined> {
  const root = await findFactoryRoot(process.cwd(), nodeFs);
  if (root === undefined) context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
  return root;
}
