/** Output channels of a command. In JSON mode, stdout carries only the JSON document (CODE-003). */
export interface CommandIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

export interface CommandContext extends CommandIo {
  /** Arguments after the command name. */
  readonly args: readonly string[];
  /** True when the global `--json` flag was given. */
  readonly json: boolean;
}

/** Exit codes shared by every command (CODE-002). */
export const EXIT = { ok: 0, problems: 1, usage: 2 } as const;

export interface Command {
  readonly name: string;
  readonly summary: string;
  run(context: CommandContext): number | Promise<number>;
}

export interface Registry {
  register(command: Command): void;
  get(name: string): Command | undefined;
  list(): readonly Command[];
}

export function createRegistry(): Registry {
  const commands = new Map<string, Command>();
  return {
    register(command) {
      if (commands.has(command.name)) throw new Error(`command already registered: ${command.name}`);
      commands.set(command.name, command);
    },
    get: (name) => commands.get(name),
    list: () => [...commands.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}
