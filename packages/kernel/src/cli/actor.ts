import { declaredActor } from "../gate/override.ts";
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
