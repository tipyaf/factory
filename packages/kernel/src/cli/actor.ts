import { declaredActor } from "../gate/override.ts";
import { identityRefusal } from "../loop/identity.ts";
import type { Actor } from "../state/records.ts";
import type { CommandContext } from "./registry.ts";

/** The actor the environment declares; prints the refusal and returns `undefined` without one. */
export function commandActor(context: Pick<CommandContext, "json" | "stdout">): Actor | undefined {
  const declared = declaredActor(process.env);
  if (!("problem" in declared)) return declared.actor;
  const { code, message, line } = declared.problem;
  context.stdout(context.json ? JSON.stringify({ problems: [{ code, message, line }] }) + "\n" : `${code} ${message}\n`);
  return undefined;
}

/** Whether git's identity allows a command that can commit; prints the refusal when it does not. */
export async function identityAllowed(context: Pick<CommandContext, "json" | "stdout">, root: string): Promise<boolean> {
  const problems = await identityRefusal(root);
  if (problems.length === 0) return true;
  const listed = problems.map(({ code, message, line }) => ({ code, message, line }));
  context.stdout(context.json ? JSON.stringify({ problems: listed }) + "\n" : listed.map((item) => `${item.code} ${item.message}\n`).join(""));
  return false;
}
