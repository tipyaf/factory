const PS_LINE = /^(\d+) +(.+)$/;

/**
 * Reads the text of `ps -o pgid=,command= -p <pid>`: `alive` when the process group is the pid (a child the scheduler
 * detached leads its own group) and the command holds the script of this `fx`; `dead` otherwise. Pure.
 */
export function parsePsLine(text: string, pid: number, script: string): "alive" | "dead" {
  const line = text.split("\n").find((item) => item.trim() !== "");
  if (line === undefined) return "dead";
  const match = PS_LINE.exec(line.trimStart());
  if (match === null) return "dead";
  const [, group, command] = match;
  return group === String(pid) && command !== undefined && command.includes(script) ? "alive" : "dead";
}
