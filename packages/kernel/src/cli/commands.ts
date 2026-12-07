import { createRegistry, type Registry } from "./registry.ts";

/** The registry of every `fx` command. Later stories register their commands here. */
export function defaultRegistry(): Registry {
  return createRegistry();
}
